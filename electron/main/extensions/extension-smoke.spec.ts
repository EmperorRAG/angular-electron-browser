import { describe, expect, it, vi } from 'vitest';
import type { ToHost } from '../../extension-host/ext-protocol';
import {
  type ExtensionSmokeDeps,
  smokeExtension,
  SMOKE_EXTENSION_FAILED,
  SMOKE_EXTENSION_OK,
} from './extension-smoke';
import type { HostLink, HostStart, ServedFiles } from './types';

// P3 writes the host's guard; until its branch is merged the lead commit's stand-in refuses everything. This
// stands in for it with the one rule the smoke start reads: `{ type: 'ready' }` alone is `ready`.
vi.mock('../../extension-host/ext-protocol', async (actual) => ({
  ...(await actual<typeof import('../../extension-host/ext-protocol')>()),
  isFromHost: (value: unknown): boolean =>
    typeof value === 'object' &&
    value !== null &&
    Object.keys(value).length === 1 &&
    (value as { type?: unknown }).type === 'ready',
}));

const START: HostStart = {
  id: 'claude',
  name: 'Claude',
  version: '1.0.0',
  granted: [],
  background: 'background.js',
  commands: ['open-panel'],
};

const FILES: ServedFiles = {
  background: 'background.js',
  files: new Map([['background.js', new Uint8Array([1, 2, 3])]]),
};

/** What the host's page says to someone who should never read it. */
const SECRET = 'host-said-this-secret-text';

/** Lets every promise and every reply of a fake link run. */
const settle = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

/** Timers on a clock that moves only when told to. */
function fakeClock() {
  let now = 0;
  let handles = 0;
  const waiting = new Map<number, { readonly at: number; readonly run: () => void }>();
  return {
    timers: {
      now: () => now,
      setTimeout: (run: () => void, ms: number): unknown => {
        handles += 1;
        waiting.set(handles, { at: now + ms, run });
        return handles;
      },
      clearTimeout: (handle: unknown): void => {
        waiting.delete(handle as number);
      },
    },
    /** Moves the clock on by `ms`, running each timer whose time comes. */
    advance(ms: number): void {
      const until = now + ms;
      for (;;) {
        const next = [...waiting]
          .filter(([, timer]) => timer.at <= until)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (next === undefined) {
          break;
        }
        waiting.delete(next[0]);
        now = next[1].at;
        next[1].run();
      }
      now = until;
    },
    /** Moves the clock without running a timer: a step takes this long. */
    pass(ms: number): void {
      now += ms;
    },
    waiting: () => waiting.size,
  };
}

/** What the host says to `start`. */
type Answer = { readonly say: unknown; readonly ports?: number } | 'silent' | 'dies' | 'throws';

function fakeLink(answer: Answer, onPost: () => void = () => undefined) {
  const posted: ToHost[] = [];
  let heard: ((data: unknown, ports: number) => void) | null = null;
  let ended = 0;
  let die = (): void => undefined;
  const gone = new Promise<void>((resolve) => {
    die = resolve;
  });
  const link: HostLink = {
    post(message) {
      if (answer === 'throws') {
        throw new Error(SECRET);
      }
      posted.push(message);
      onPost();
      if (answer === 'dies') {
        queueMicrotask(die);
      } else if (answer !== 'silent') {
        queueMicrotask(() => heard?.(answer.say, answer.ports ?? 0));
      }
    },
    listen(listener) {
      heard = listener;
    },
    gone,
    end() {
      ended += 1;
      die();
    },
  };
  return { link, posted, ended: () => ended };
}

function setUp(parts: Partial<ExtensionSmokeDeps> & { readonly answer?: Answer } = {}) {
  const clock = fakeClock();
  const host = fakeLink(parts.answer ?? { say: { type: 'ready' } }, () => clock.pass(310));
  const open = vi.fn((files: ServedFiles) => {
    void files;
    clock.pass(640);
    return Promise.resolve(host.link);
  });
  const deps: ExtensionSmokeDeps = {
    start: START,
    files: () => {
      clock.pass(3);
      return Promise.resolve(FILES);
    },
    open,
    now: clock.timers.now,
    timers: clock.timers,
    ...parts,
  };
  return { clock, host, open, run: () => smokeExtension(deps) };
}

/** Everything a part of the smoke start printed, lines and notes. */
const printed = ({ lines, notes }: { lines: readonly string[]; notes: readonly string[] }) =>
  [...lines, ...notes].join('\n');

describe('the extension’s part of the smoke start', () => {
  it('says ok when the host says ready to start, with the times of each step, and ends the view', async () => {
    const { host, open, run } = setUp();
    const said = await run();
    expect(said.lines).toEqual([SMOKE_EXTENSION_OK]);
    expect(said.notes).toEqual(['oriel:smoke:extension-times files 3 view 640 ready 310']);
    expect(open).toHaveBeenCalledExactlyOnceWith(FILES);
    expect(host.posted).toEqual([{ type: 'start', extension: START }]);
    expect(host.ended()).toBe(1);
  });

  it('fails at files when there is no such built-in, and opens nothing', async () => {
    const { open, run } = setUp({ start: null });
    const said = await run();
    expect(said.lines).toEqual([`${SMOKE_EXTENSION_FAILED} files`]);
    expect(said.notes).toEqual(['oriel:smoke:extension-times']);
    expect(open).not.toHaveBeenCalled();
  });

  it('fails at files when the files are not as the index pins them, or cannot be read', async () => {
    for (const files of [() => Promise.resolve(null), () => Promise.reject(new Error(SECRET))]) {
      const { open, run } = setUp({ files });
      const said = await run();
      expect(said.lines).toEqual([`${SMOKE_EXTENSION_FAILED} files files 0`]);
      expect(printed(said)).not.toContain(SECRET);
      expect(open).not.toHaveBeenCalled();
    }
  });

  it('fails at files when they are not read within the limit', async () => {
    const { clock, open, run } = setUp({ files: () => new Promise(() => undefined) });
    const said = run();
    await settle();
    clock.advance(30_000);
    expect((await said).lines).toEqual([`${SMOKE_EXTENSION_FAILED} files`]);
    expect(open).not.toHaveBeenCalled();
  });

  it('fails at view when the view does not open, and repeats only the error’s number and name', async () => {
    const error = Object.assign(new Error(SECRET), { errno: -6, code: 'ERR_FILE_NOT_FOUND' });
    const { run } = setUp({ open: () => Promise.reject(error) });
    const said = await run();
    expect(said.lines).toEqual([`${SMOKE_EXTENSION_FAILED} view files 3 view 0`]);
    expect(said.notes).toEqual([
      'oriel:smoke:extension view -6 ERR_FILE_NOT_FOUND',
      'oriel:smoke:extension-times files 3 view 0',
    ]);
    expect(printed(said)).not.toContain(SECRET);
  });

  it('fails as slow when the view is still opening at the limit, and ends it when it opens late', async () => {
    let opened: (link: HostLink) => void = () => undefined;
    const late = fakeLink({ say: { type: 'ready' } });
    const { clock, run } = setUp({
      open: () =>
        new Promise((resolve) => {
          opened = resolve;
        }),
    });
    const said = run();
    await settle();
    clock.advance(30_000);
    expect((await said).lines).toEqual([`${SMOKE_EXTENSION_FAILED} slow files 3`]);
    opened(late.link);
    await settle();
    expect(late.ended()).toBe(1);
    expect(late.posted).toEqual([]);
  });

  it('fails at start when start cannot be posted', async () => {
    const { host, run } = setUp({ answer: 'throws' });
    const said = await run();
    expect(said.lines).toEqual([`${SMOKE_EXTENSION_FAILED} start files 3 view 640`]);
    expect(printed(said)).not.toContain(SECRET);
    expect(host.ended()).toBe(1);
  });

  it.each([
    ['a failure', { say: { type: 'failed', what: 'script' } }],
    ['what the guard drops', { say: { type: 'ready', note: SECRET } }],
    ['a ready with a port', { say: { type: 'ready' }, ports: 1 }],
    ['a text', { say: SECRET }],
  ] as const)('refuses %s, and repeats nothing of it', async (_what, answer) => {
    const { host, run } = setUp({ answer });
    const said = await run();
    expect(said.lines).toEqual([`${SMOKE_EXTENSION_FAILED} refused files 3 view 640 ready 310`]);
    expect(printed(said)).not.toContain(SECRET);
    expect(printed(said)).not.toContain('script');
    expect(host.ended()).toBe(1);
  });

  it('fails as gone when the host’s process ends before it answers', async () => {
    const { run } = setUp({ answer: 'dies' });
    const said = await run();
    expect(said.lines).toEqual([`${SMOKE_EXTENSION_FAILED} gone files 3 view 640`]);
  });

  it('fails as timeout when the host does not answer within the limit, counted from the first step', async () => {
    const { clock, host, run } = setUp({ answer: 'silent' });
    const said = run();
    await settle();
    clock.advance(30_000 - 953);
    expect((await said).lines).toEqual([`${SMOKE_EXTENSION_FAILED} timeout files 3 view 640`]);
    expect(host.ended()).toBe(1);
    expect(clock.waiting()).toBe(0);
  });

  it('takes the limit a test names', async () => {
    const { clock, run } = setUp({ answer: 'silent', limitMs: 1_000 });
    const said = run();
    await settle();
    clock.advance(1_000);
    expect((await said).lines).toEqual([`${SMOKE_EXTENSION_FAILED} timeout files 3 view 640`]);
  });
});
