import { describe, expect, it, vi } from 'vitest';
import { failureOf } from '../../../extensions/claude/errors';
import { HOST_LIMITS, isToHost } from '../../extension-host/ext-protocol';
import { createHostClient } from './host-client';
import type {
  Answer,
  CheckedCall,
  HostEnd,
  HostLimits,
  HostLink,
  Permission,
  ToHost,
} from './types';

// The runtime's own wiring runs when its module loads, on the worker's `self`: it gets a stand-in that hears
// nothing, for the spec of the whole chain below.
vi.hoisted(() => {
  (globalThis as Record<string, unknown>)['self'] = {
    location: { href: 'oriel://ext-host/runtime.js' },
    postMessage: () => undefined,
    addEventListener: () => undefined,
  };
});
const { createRuntime } = await import('../../extension-host/runtime');

const flush = (): Promise<void> =>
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
    waiting: () => waiting.size,
  };
}

function fakeLink() {
  const posted: ToHost[] = [];
  let heard: ((data: unknown, ports: number) => void) | null = null;
  let die: () => void = () => undefined;
  let ends = 0;
  const link: HostLink = {
    post: (message) => {
      posted.push(message);
    },
    listen: (listener) => {
      heard = listener;
    },
    gone: new Promise<void>((resolve) => {
      die = resolve;
    }),
    end: () => {
      ends += 1;
    },
  };
  return {
    link,
    posted,
    say(data: unknown, ports = 0): void {
      if (heard === null) {
        throw new Error('nobody listens');
      }
      heard(data, ports);
    },
    die: () => {
      die();
    },
    ends: () => ends,
  };
}

const START = {
  id: 'sample',
  name: 'Sample',
  version: '1.0.0',
  granted: [] as Permission[],
  background: 'background.js',
  commands: ['go'],
};

const VIEW = { lines: [{ text: 'Hello', tone: 'normal' }], buttons: [], badge: null };

interface Options {
  readonly granted?: readonly Permission[];
  readonly limits?: Partial<HostLimits>;
  readonly call?: (call: CheckedCall, signal: AbortSignal) => Promise<Answer>;
  readonly open?: () => Promise<HostLink>;
}

async function setup(options: Options = {}) {
  const clock = fakeClock();
  const fake = fakeLink();
  const ends: HostEnd[] = [];
  const calls: { readonly call: CheckedCall; readonly signal: AbortSignal }[] = [];
  let readies = 0;
  const client = createHostClient({
    start: START,
    open: options.open ?? (() => Promise.resolve(fake.link)),
    call: (call, signal) => {
      calls.push({ call, signal });
      return options.call ? options.call(call, signal) : Promise.resolve({ ok: true, value: null });
    },
    granted: new Set(options.granted ?? []),
    timers: clock.timers,
    limits: { ...HOST_LIMITS, ...options.limits },
    ended: (end) => {
      ends.push(end);
    },
    ready: () => {
      readies += 1;
    },
  });
  await flush();
  const results = (): ToHost[] => fake.posted.filter((message) => message.type === 'result');
  const events = (): ToHost[] => fake.posted.filter((message) => message.type === 'event');
  let n = 0;
  /** A call under the next `n`. */
  const call = (api: string, op: string, args: unknown): number => {
    n += 1;
    fake.say({ type: 'call', n, api, op, args });
    return n;
  };
  return {
    client,
    clock,
    fake,
    ends,
    calls,
    results,
    events,
    call,
    readies: () => readies,
    ready: () => {
      fake.say({ type: 'ready' });
    },
  };
}

/** A promise that never settles, and a way to settle it later. */
function later<T>() {
  let settle: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, settle };
}

describe('createHostClient', () => {
  describe('start', () => {
    it('posts start on the link and calls ready at the host’s ready', async () => {
      const host = await setup();
      expect(host.fake.posted).toEqual([{ type: 'start', extension: START }]);
      host.ready();
      expect(host.readies()).toBe(1);
      host.clock.advance(HOST_LIMITS.startMs * 2);
      expect(host.ends).toEqual([]);
    });

    it('ends broken start when ready is late', async () => {
      const host = await setup();
      host.clock.advance(HOST_LIMITS.startMs - 1);
      expect(host.ends).toEqual([]);
      host.clock.advance(1);
      expect(host.ends).toEqual([{ kind: 'broken', why: 'start' }]);
      expect(host.fake.ends()).toBe(1);
      expect(host.readies()).toBe(0);
    });

    it('ends gone when the link is late, and ends the late link as it comes', async () => {
      const fake = fakeLink();
      const opened = later<HostLink>();
      const host = await setup({ open: () => opened.promise });
      host.clock.advance(HOST_LIMITS.startMs);
      expect(host.ends).toEqual([{ kind: 'gone' }]);
      opened.settle(fake.link);
      await flush();
      expect(fake.ends()).toBe(1);
      expect(fake.posted).toEqual([]);
    });

    it('posts start and sets ready’s time before a link that hands over a ready inside listen', async () => {
      const fake = fakeLink();
      const link: HostLink = {
        ...fake.link,
        listen: (listener) => {
          fake.link.listen(listener);
          listener({ type: 'ready' }, 0);
        },
      };
      const host = await setup({ open: () => Promise.resolve(link) });
      expect(fake.posted).toEqual([{ type: 'start', extension: START }]);
      expect(host.readies()).toBe(1);
      host.clock.advance(HOST_LIMITS.startMs * 2);
      expect(host.ends).toEqual([]);
    });

    it('ends gone when the link is refused', async () => {
      const host = await setup({ open: () => Promise.reject(new Error('no view')) });
      expect(host.ends).toEqual([{ kind: 'gone' }]);
    });
  });

  describe('a message that breaks the protocol', () => {
    it('a bad shape is broken message', async () => {
      const host = await setup();
      host.fake.say({ type: 'ready', extra: 1 });
      expect(host.ends).toEqual([{ kind: 'broken', why: 'message' }]);
      expect(host.fake.ends()).toBe(1);
    });

    it('a message with a port is broken message', async () => {
      const host = await setup();
      host.fake.say({ type: 'ready' }, 1);
      expect(host.ends).toEqual([{ kind: 'broken', why: 'message' }]);
    });

    it('a second ready is broken message', async () => {
      const host = await setup();
      host.ready();
      host.ready();
      expect(host.ends).toEqual([{ kind: 'broken', why: 'message' }]);
    });

    it('401 messages in a burst are broken flood', async () => {
      const host = await setup();
      for (let index = 0; index < 400; index += 1) {
        host.call('nope', 'nope', null);
      }
      expect(host.ends).toEqual([]);
      expect(host.results()).toHaveLength(400);
      host.call('nope', 'nope', null);
      expect(host.ends).toEqual([{ kind: 'broken', why: 'flood' }]);
    });

    it('200 a second sustained passes, after a whole burst too', async () => {
      const host = await setup();
      for (let index = 0; index < 400; index += 1) {
        host.call('nope', 'nope', null);
      }
      for (let index = 0; index < 2_000; index += 1) {
        host.clock.advance(5);
        host.call('nope', 'nope', null);
      }
      expect(host.ends).toEqual([]);
    });

    it('more than 200 a second sustained is broken flood', async () => {
      const host = await setup();
      for (let index = 0; index < 2_000 && host.ends.length === 0; index += 1) {
        host.clock.advance(4);
        host.call('nope', 'nope', null);
      }
      expect(host.ends).toEqual([{ kind: 'broken', why: 'flood' }]);
    });

    it('a 33rd open call is broken flood', async () => {
      const never = later<Answer>();
      const host = await setup({ call: () => never.promise });
      for (let index = 0; index < 32; index += 1) {
        host.call('action', 'setView', VIEW);
      }
      await flush();
      expect(host.ends).toEqual([]);
      expect(host.calls).toHaveLength(32);
      host.call('action', 'setView', VIEW);
      expect(host.ends).toEqual([{ kind: 'broken', why: 'flood' }]);
      expect(host.calls.every(({ signal }) => signal.aborted)).toBe(true);
    });

    it('n twice is broken message', async () => {
      const host = await setup();
      host.fake.say({ type: 'call', n: 1, api: 'nope', op: 'nope', args: null });
      host.fake.say({ type: 'call', n: 1, api: 'nope', op: 'nope', args: null });
      expect(host.ends).toEqual([{ kind: 'broken', why: 'message' }]);
    });

    it('n skipped is broken message', async () => {
      const host = await setup();
      host.fake.say({ type: 'call', n: 2, api: 'nope', op: 'nope', args: null });
      expect(host.ends).toEqual([{ kind: 'broken', why: 'message' }]);
    });

    it('done for no event is broken message', async () => {
      const host = await setup();
      host.ready();
      host.fake.say({ type: 'done', e: 1 });
      expect(host.ends).toEqual([{ kind: 'broken', why: 'message' }]);
    });

    it('done twice is broken message', async () => {
      const host = await setup();
      host.ready();
      expect(host.client.event('commands.command', { id: 'go' })).toBe('sent');
      host.fake.say({ type: 'done', e: 1 });
      expect(host.ends).toEqual([]);
      host.fake.say({ type: 'done', e: 1 });
      expect(host.ends).toEqual([{ kind: 'broken', why: 'message' }]);
    });

    it.each([
      ['script', 'script'],
      ['rate', 'flood'],
      ['shape', 'message'],
      ['size', 'message'],
      ['ports', 'message'],
    ] as const)('the page’s failed %s is broken %s', async (what, why) => {
      const host = await setup();
      host.fake.say({ type: 'failed', what });
      expect(host.ends).toEqual([{ kind: 'broken', why }]);
    });
  });

  describe('calls', () => {
    it('answers a call made before ready', async () => {
      const host = await setup({ call: () => Promise.resolve({ ok: true, value: 'made' }) });
      host.call('action', 'setView', VIEW);
      await flush();
      expect(host.results()).toEqual([{ type: 'result', n: 1, ok: true, value: 'made' }]);
      expect(host.calls[0]?.call).toEqual({ api: 'action', op: 'setView', args: VIEW });
    });

    it('answers an unknown operation unknown, and the host lives', async () => {
      const host = await setup();
      host.call('nope', 'setView', null);
      host.call('action', 'nope', null);
      host.call('action', 'toString', null);
      host.call('constructor', 'name', null);
      expect(host.results()).toEqual([
        { type: 'result', n: 1, ok: false, error: 'unknown' },
        { type: 'result', n: 2, ok: false, error: 'unknown' },
        { type: 'result', n: 3, ok: false, error: 'unknown' },
        { type: 'result', n: 4, ok: false, error: 'unknown' },
      ]);
      expect(host.ends).toEqual([]);
      expect(host.calls).toEqual([]);
    });

    it('answers an operation not granted permission, before its arguments, and the host lives', async () => {
      const host = await setup();
      host.call('endpoint', 'send', { client: 'c1', data: null });
      host.call('endpoint', 'send', 'not even arguments');
      expect(host.results()).toEqual([
        { type: 'result', n: 1, ok: false, error: 'permission' },
        { type: 'result', n: 2, ok: false, error: 'permission' },
      ]);
      expect(host.ends).toEqual([]);
      expect(host.calls).toEqual([]);
    });

    it('answers bad arguments arguments, and the host lives', async () => {
      const host = await setup();
      host.call('action', 'setView', { lines: [] });
      expect(host.results()).toEqual([{ type: 'result', n: 1, ok: false, error: 'arguments' }]);
      expect(host.ends).toEqual([]);
      expect(host.calls).toEqual([]);
    });

    it('answers timeout at the time limit, aborts the handler’s signal and drops its late answer', async () => {
      const slow = later<Answer>();
      const host = await setup({ call: () => slow.promise });
      host.ready();
      host.call('action', 'setView', VIEW);
      await flush();
      host.clock.advance(999);
      expect(host.results()).toEqual([]);
      expect(host.calls[0]?.signal.aborted).toBe(false);
      host.clock.advance(1);
      expect(host.results()).toEqual([{ type: 'result', n: 1, ok: false, error: 'timeout' }]);
      expect(host.calls[0]?.signal.aborted).toBe(true);
      slow.settle({ ok: true, value: 'late' });
      await flush();
      expect(host.results()).toHaveLength(1);
      expect(host.ends).toEqual([]);
    });

    it('posts the handler’s answer under its own n, in the order they come', async () => {
      const first = later<Answer>();
      const second = later<Answer>();
      const answers = [first, second];
      let index = 0;
      const host = await setup({ call: () => (answers[index++] ?? first).promise });
      host.call('action', 'setView', VIEW);
      host.call('action', 'setView', VIEW);
      await flush();
      second.settle({ ok: false, error: 'quota' });
      await flush();
      first.settle({ ok: true, value: { a: 1 } });
      await flush();
      expect(host.results()).toEqual([
        { type: 'result', n: 2, ok: false, error: 'quota' },
        { type: 'result', n: 1, ok: true, value: { a: 1 } },
      ]);
    });

    it('answers failed for a handler that rejects, or answers what a host may not be sent', async () => {
      const replies: (() => Promise<Answer>)[] = [
        () => Promise.reject(new Error('secret text')),
        () => Promise.resolve({ ok: true, value: undefined as unknown as null }),
        () => Promise.resolve({ ok: false, error: 'nope' as 'failed' }),
      ];
      let index = 0;
      const host = await setup({ call: () => (replies[index++] ?? replies[0]!)() });
      host.call('action', 'setView', VIEW);
      host.call('action', 'setView', VIEW);
      host.call('action', 'setView', VIEW);
      await flush();
      expect(host.results()).toEqual([
        { type: 'result', n: 1, ok: false, error: 'failed' },
        { type: 'result', n: 2, ok: false, error: 'failed' },
        { type: 'result', n: 3, ok: false, error: 'failed' },
      ]);
      expect(JSON.stringify(host.fake.posted)).not.toContain('secret');
    });

    it('posts a failed answer’s detail with it', async () => {
      const replies: Answer[] = [
        { ok: false, error: 'permission', detail: 'site-asked' },
        { ok: false, error: 'failed', detail: { code: 'gone', left: [0, null] } },
        { ok: false, error: 'busy' },
      ];
      let index = 0;
      const host = await setup({ call: () => Promise.resolve(replies[index++]!) });
      host.call('action', 'setView', VIEW);
      host.call('action', 'setView', VIEW);
      host.call('action', 'setView', VIEW);
      await flush();
      expect(host.results()).toEqual([
        { type: 'result', n: 1, ok: false, error: 'permission', detail: 'site-asked' },
        {
          type: 'result',
          n: 2,
          ok: false,
          error: 'failed',
          detail: { code: 'gone', left: [0, null] },
        },
        { type: 'result', n: 3, ok: false, error: 'busy' },
      ]);
      expect(Object.hasOwn(host.results()[2]!, 'detail')).toBe(false);
      expect(host.ends).toEqual([]);
    });

    it('answers failed, without it, for a detail that is not plain JSON or passes the limits', async () => {
      const replies: (() => Promise<Answer>)[] = [
        () =>
          Promise.resolve({
            ok: false,
            error: 'permission',
            detail: (() => 'site-asked') as unknown as string,
          }),
        () => Promise.resolve({ ok: false, error: 'permission', detail: undefined }),
        () => Promise.resolve({ ok: false, error: 'permission', detail: 'abcdefghijklmnopqrst' }),
      ];
      let index = 0;
      const host = await setup({
        limits: { message: { units: 19, depth: 16, entries: 10 } },
        call: () => replies[index++]!(),
      });
      host.call('action', 'setView', VIEW);
      host.call('action', 'setView', VIEW);
      host.call('action', 'setView', VIEW);
      await flush();
      expect(host.results()).toEqual([
        { type: 'result', n: 1, ok: false, error: 'failed' },
        { type: 'result', n: 2, ok: false, error: 'failed' },
        { type: 'result', n: 3, ok: false, error: 'failed' },
      ]);
      expect(host.ends).toEqual([]);
    });

    it('measures a detail with the rest of its message, by the client’s own limits', async () => {
      // `type`, `n`, `ok`, `error` and `detail`, keys and values, and the message itself: 58 units beside the detail.
      const replies: Answer[] = [
        { ok: false, error: 'permission', detail: 'x'.repeat(22) },
        { ok: false, error: 'permission', detail: 'x'.repeat(23) },
      ];
      let index = 0;
      const host = await setup({
        limits: { message: { units: 80, depth: 16, entries: 10 } },
        call: () => Promise.resolve(replies[index++]!),
      });
      host.call('action', 'setView', VIEW);
      host.call('action', 'setView', VIEW);
      await flush();
      expect(host.results()).toEqual([
        { type: 'result', n: 1, ok: false, error: 'permission', detail: 'x'.repeat(22) },
        { type: 'result', n: 2, ok: false, error: 'failed' },
      ]);
    });

    it('answers failed for a value past the client’s own limits, smaller than the protocol’s', async () => {
      const host = await setup({
        limits: { message: { units: 19, depth: 16, entries: 10 } },
        call: () => Promise.resolve({ ok: true, value: 'abcdefghijklmnopqrst' }),
      });
      host.call('action', 'setView', VIEW);
      await flush();
      expect(host.results()).toEqual([{ type: 'result', n: 1, ok: false, error: 'failed' }]);
      expect(host.ends).toEqual([]);
    });
  });

  describe('events', () => {
    it('queues events before ready and sends them in order after', async () => {
      const host = await setup();
      expect(host.client.event('commands.command', { id: 'a' })).toBe('sent');
      expect(host.client.event('commands.command', { id: 'b' })).toBe('sent');
      expect(host.events()).toEqual([]);
      host.ready();
      expect(host.events()).toEqual([
        { type: 'event', e: 1, name: 'commands.command', data: { id: 'a' } },
        { type: 'event', e: 2, name: 'commands.command', data: { id: 'b' } },
      ]);
      host.client.event('commands.command', { id: 'c' });
      expect(host.events()[2]).toEqual({
        type: 'event',
        e: 3,
        name: 'commands.command',
        data: { id: 'c' },
      });
    });

    it('answers busy to the 65th event out or queued', async () => {
      const host = await setup();
      for (let index = 0; index < 64; index += 1) {
        expect(host.client.event('commands.command', { id: 'a' })).toBe('sent');
      }
      expect(host.client.event('commands.command', { id: 'a' })).toBe('busy');
      host.ready();
      expect(host.events()).toHaveLength(64);
      expect(host.client.event('commands.command', { id: 'a' })).toBe('busy');
      host.fake.say({ type: 'done', e: 1 });
      expect(host.client.event('commands.command', { id: 'a' })).toBe('sent');
    });

    it('answers busy to an event not granted, and sends nothing', async () => {
      const host = await setup();
      host.ready();
      expect(
        host.client.event('endpoint.connected', {
          client: 'c1',
          name: 'Bridge',
          version: '1.0.0',
          session: 's',
        }),
      ).toBe('busy');
      expect(host.events()).toEqual([]);
    });

    it('answers busy to an event that is not in the table or whose data its guard refuses', async () => {
      const host = await setup();
      host.ready();
      expect(host.client.event('commands.nope' as 'commands.command', { id: 'a' })).toBe('busy');
      expect(host.client.event('toString' as 'commands.command', { id: 'a' })).toBe('busy');
      expect(host.client.event('commands.command', { id: 'Bad' })).toBe('busy');
      expect(host.client.event('commands.command', { id: 'a', more: 1 })).toBe('busy');
      expect(host.events()).toEqual([]);
    });

    it('answers busy to an event whose data passes the limits', async () => {
      const host = await setup({ limits: { message: { units: 19, depth: 16, entries: 10 } } });
      host.ready();
      expect(host.client.event('commands.command', { id: 'abcdefghij' })).toBe('busy');
      expect(host.client.event('commands.command', { id: 'a' })).toBe('sent');
    });
  });

  describe('idle', () => {
    it('ends idle after idleMs with nothing open', async () => {
      const host = await setup();
      host.ready();
      host.clock.advance(HOST_LIMITS.idleMs - 1);
      expect(host.ends).toEqual([]);
      host.clock.advance(1);
      expect(host.ends).toEqual([{ kind: 'idle' }]);
      expect(host.fake.ends()).toBe(1);
    });

    it('does not end idle before ready', async () => {
      const host = await setup({ limits: { startMs: HOST_LIMITS.idleMs * 2 } });
      host.clock.advance(HOST_LIMITS.idleMs + 1);
      expect(host.ends).toEqual([]);
    });

    it('does not end idle while a call is open', async () => {
      const slow = later<Answer>();
      const host = await setup({
        call: () => slow.promise,
        limits: { idleMs: 500 },
      });
      host.ready();
      host.call('action', 'setView', VIEW);
      await flush();
      host.clock.advance(600);
      expect(host.ends).toEqual([]);
      slow.settle({ ok: true, value: null });
      await flush();
      host.clock.advance(499);
      expect(host.ends).toEqual([]);
      host.clock.advance(1);
      expect(host.ends).toEqual([{ kind: 'idle' }]);
    });

    it('does not end idle while an event is out', async () => {
      const host = await setup();
      host.ready();
      host.client.event('commands.command', { id: 'a' });
      host.clock.advance(HOST_LIMITS.idleMs * 2);
      expect(host.ends).toEqual([]);
      host.fake.say({ type: 'done', e: 1 });
      host.clock.advance(HOST_LIMITS.idleMs);
      expect(host.ends).toEqual([{ kind: 'idle' }]);
    });

    it('does not end idle while a hold is taken, and a release twice counts once', async () => {
      const host = await setup();
      host.ready();
      const first = host.client.hold();
      const second = host.client.hold();
      first();
      first();
      host.clock.advance(HOST_LIMITS.idleMs * 2);
      expect(host.ends).toEqual([]);
      second();
      host.clock.advance(HOST_LIMITS.idleMs);
      expect(host.ends).toEqual([{ kind: 'idle' }]);
    });

    it('starts the idle time anew at each message', async () => {
      const host = await setup();
      host.ready();
      host.clock.advance(HOST_LIMITS.idleMs - 1);
      host.call('nope', 'nope', null);
      host.clock.advance(HOST_LIMITS.idleMs - 1);
      expect(host.ends).toEqual([]);
      host.clock.advance(1);
      expect(host.ends).toEqual([{ kind: 'idle' }]);
    });
  });

  describe('the end', () => {
    it('end() aborts open calls, drops their answers, posts nothing more and clears every timer', async () => {
      const slow = later<Answer>();
      const host = await setup({ call: () => slow.promise });
      host.ready();
      host.call('action', 'setView', VIEW);
      await flush();
      const posted = host.fake.posted.length;
      host.client.end();
      expect(host.ends).toEqual([{ kind: 'off' }]);
      expect(host.calls[0]?.signal.aborted).toBe(true);
      expect(host.fake.ends()).toBe(1);
      expect(host.clock.waiting()).toBe(0);
      slow.settle({ ok: true, value: null });
      await flush();
      expect(host.client.event('commands.command', { id: 'a' })).toBe('busy');
      host.fake.say({ type: 'call', n: 2, api: 'nope', op: 'nope', args: null });
      expect(host.fake.posted).toHaveLength(posted);
    });

    it('drops queued events at the end', async () => {
      const host = await setup();
      host.client.event('commands.command', { id: 'a' });
      host.client.end();
      expect(host.events()).toEqual([]);
    });

    it('ends gone when the link goes', async () => {
      const host = await setup();
      host.ready();
      host.fake.die();
      await flush();
      expect(host.ends).toEqual([{ kind: 'gone' }]);
      expect(host.clock.waiting()).toBe(0);
    });

    it('calls ended exactly once whatever ends it', async () => {
      const host = await setup();
      host.fake.say({ type: 'nonsense' });
      host.client.end();
      host.fake.die();
      await flush();
      host.clock.advance(HOST_LIMITS.idleMs * 2);
      host.fake.say({ type: 'ready' });
      expect(host.ends).toEqual([{ kind: 'broken', why: 'message' }]);
      expect(host.fake.ends()).toBe(1);
    });

    it('a hold taken after the end does nothing', async () => {
      const host = await setup();
      host.client.end();
      const release = host.client.hold();
      release();
      expect(host.ends).toEqual([{ kind: 'off' }]);
    });
  });
});

describe('a failed answer’s detail, from main’s handler to the extension', () => {
  it('a site-asked becomes an OrielFailure that carries it, and the Claude extension’s words for it', async () => {
    const clock = fakeClock();
    const toWorker: ToHost[] = [];
    let toMain: ((data: unknown, ports: number) => void) | null = null;
    const self: { location: { href: string }; oriel?: unknown } = {
      location: { href: 'oriel://ext-host/runtime.js' },
    };
    const runtime = createRuntime({
      // What the worker posts crosses to main as a copy, as a port's message does.
      post: (message) => toMain?.(structuredClone(message), 0),
      importModule: () => Promise.resolve(),
      self,
    });
    const link: HostLink = {
      // The host's page relays to the worker only what `isToHost` takes, as a copy.
      post: (message) => {
        if (isToHost(message)) {
          toWorker.push(message);
          runtime.heard(structuredClone(message));
        }
      },
      listen: (heard) => {
        toMain = heard;
      },
      gone: new Promise<void>(() => undefined),
      end: () => undefined,
    };
    const ends: HostEnd[] = [];
    createHostClient({
      start: { ...START, granted: ['automation'] },
      open: () => Promise.resolve(link),
      call: () => Promise.resolve({ ok: false, error: 'permission', detail: 'site-asked' }),
      granted: new Set<Permission>(['automation']),
      timers: clock.timers,
      limits: HOST_LIMITS,
      ended: (end) => {
        ends.push(end);
      },
      ready: () => undefined,
    });
    await flush();
    const oriel = self.oriel as {
      readonly action: { readonly setView: (args: unknown) => Promise<unknown> };
    };
    const thrown: unknown = await oriel.action.setView(VIEW).then(
      () => null,
      (error: unknown) => error,
    );
    expect(toWorker.at(-1)).toEqual({
      type: 'result',
      n: 1,
      ok: false,
      error: 'permission',
      detail: 'site-asked',
    });
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).toMatchObject({
      message: 'permission',
      error: 'permission',
      detail: 'site-asked',
    });
    expect(
      failureOf(thrown, {
        op: 'tree',
        where: { kind: 'tab', n: 12 },
        site: 'example.com',
        ref: null,
      }),
    ).toEqual({
      code: 'site-asked',
      message:
        'Claude may not use example.com in tab 12 yet. Oriel asked the person in that window; ask them to answer, then call again.',
    });
    expect(ends).toEqual([]);
  });
});
