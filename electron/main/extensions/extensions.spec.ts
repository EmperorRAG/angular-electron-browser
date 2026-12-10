import { describe, expect, it, vi } from 'vitest';
import type { ActionView, ExtensionItem } from '@oriel/contract';
import type { BuiltIn } from './built-ins';
import { createExtensions, type ExtensionsDeps, extensionRun } from './extensions';
import type { ExtensionsDocument, InstalledRecord } from './extensions-document';
import type { ExtensionManifest } from './manifest';
import { enableQuestion, switchQuestion } from './questions';
import type { Ask, HostClient, HostClientDeps, HostEnd, HostLink } from './types';

const CLAUDE: ExtensionManifest = {
  oriel: 1,
  id: 'claude',
  name: 'Claude',
  version: '1.2.3',
  author: 'Anthropic',
  description: 'Lets Claude use Oriel.',
  permissions: ['automation', 'interface', 'endpoint'],
  background: 'background.js',
  files: ['background.js'],
  action: { title: 'Claude', icon: 'neurology' },
  commands: [{ id: 'open-panel', title: 'Open the panel' }],
};

const NOTES: ExtensionManifest = {
  oriel: 1,
  id: 'notes',
  name: 'Notes',
  version: '0.1.0',
  author: 'Someone',
  description: 'Shows notes.',
  permissions: [],
  background: 'main.js',
  files: ['main.js'],
  action: { title: 'Notes', icon: 'description' },
  commands: [
    { id: 'add', title: 'Add a note' },
    { id: 'clear', title: 'Clear the notes' },
  ],
};

const PLAIN: ExtensionManifest = {
  ...NOTES,
  id: 'plain',
  name: 'Plain',
  action: null,
  commands: [],
};

const builtIn = (manifest: ExtensionManifest): BuiltIn => ({
  folder: '/oriel/extensions',
  manifest,
  files: [],
});

const VIEW: ActionView = {
  lines: [{ text: 'Working', tone: 'normal' }],
  buttons: [{ command: 'open-panel', label: 'Open the panel' }],
  badge: '2',
};

const EMPTY_VIEW: ActionView = { lines: [], buttons: [], badge: null };

/** Lets every promise run. */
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

/** A host's client that records what it is asked, and lets the test say it is ready or has ended. */
interface FakeClient {
  readonly deps: HostClientDeps;
  readonly events: { readonly name: string; readonly data: unknown }[];
  holds: number;
  releases: number;
  ends: number;
  answer: 'sent' | 'busy';
}

function setUp(
  options: {
    readonly builtIns?: readonly ExtensionManifest[];
    readonly saved?: ExtensionsDocument;
    readonly seeded?: boolean;
  } = {},
) {
  const clock = fakeClock();
  const clients: FakeClient[] = [];
  const saved = options.saved ?? { installed: [] };
  // A seeded run is handed a record too: the service itself must leave it alone.
  const record = {
    load: vi.fn(() => saved),
    save: vi.fn((document: ExtensionsDocument) => void document),
  };
  const ended = vi.fn((id: string) => void id);
  const open = vi.fn((id: string) => {
    void id;
    return new Promise<HostLink>(() => undefined);
  });
  const deps: ExtensionsDeps = {
    builtIns: (options.builtIns ?? [CLAUDE, NOTES]).map(builtIn),
    record,
    seeded: options.seeded ?? false,
    open,
    client(clientDeps) {
      const fake: FakeClient = {
        deps: clientDeps,
        events: [],
        holds: 0,
        releases: 0,
        ends: 0,
        answer: 'sent',
      };
      clients.push(fake);
      let over = false;
      return {
        event(name, data) {
          fake.events.push({ name, data });
          return fake.answer;
        },
        hold() {
          fake.holds += 1;
          let released = false;
          return () => {
            if (!released) {
              released = true;
              fake.releases += 1;
            }
          };
        },
        // As P3's client does: an end from outside is said once, as `off`.
        end() {
          fake.ends += 1;
          if (!over) {
            over = true;
            clientDeps.ended({ kind: 'off' });
          }
        },
      } satisfies HostClient;
    },
    handlers: () => {
      throw new Error('no handler is called here');
    },
    ended,
    timers: clock.timers,
  };
  const service = createExtensions(deps);
  const item = (id: string): ExtensionItem => {
    const found = service.get().find((each) => each.id === id);
    if (found === undefined) {
      throw new Error(`no item ${id}`);
    }
    return found;
  };
  /** The last client made, said ready. */
  const last = (): FakeClient => {
    const client = clients.at(-1);
    if (client === undefined) {
      throw new Error('no client');
    }
    return client;
  };
  return { service, clock, clients, record, ended, open, item, last };
}

const yes: Ask = () => Promise.resolve({ yes: true, checked: false });
const no: Ask = () => Promise.resolve({ yes: false, checked: false });
const nobody: Ask = () => Promise.resolve(null);

/** A service with `claude` on, after the person said yes. */
async function withClaudeOn(options: Parameters<typeof setUp>[0] = {}) {
  const set = setUp(options);
  await expect(set.service.enable('claude', true, yes)).resolves.toBe('done');
  set.record.save.mockClear();
  return set;
}

const end = (client: FakeClient, how: HostEnd): void => client.deps.ended(how);

describe('the extensions service', () => {
  it('lists each built-in in order, off, with the switches its permissions show and its action', () => {
    const { service } = setUp({ builtIns: [CLAUDE, NOTES, PLAIN] });
    expect(service.get()).toEqual([
      {
        id: 'claude',
        name: 'Claude',
        version: '1.2.3',
        author: 'Anthropic',
        description: 'Lets Claude use Oriel.',
        origin: 'built-in',
        permissions: ['automation', 'interface', 'endpoint'],
        enabled: false,
        switches: [
          { name: 'interface', on: false },
          { name: 'every-site', on: false },
        ],
        sites: 0,
        status: { kind: 'off' },
        action: { title: 'Claude', icon: 'neurology', view: EMPTY_VIEW },
      },
      {
        id: 'notes',
        name: 'Notes',
        version: '0.1.0',
        author: 'Someone',
        description: 'Shows notes.',
        origin: 'built-in',
        permissions: [],
        enabled: false,
        switches: [],
        sites: 0,
        status: { kind: 'off' },
        action: { title: 'Notes', icon: 'description', view: EMPTY_VIEW },
      },
      expect.objectContaining({ id: 'plain', switches: [], action: null }),
    ]);
  });

  it('turns an extension on only after a yes to P1’s question, with what its manifest asks and no switch', async () => {
    const { service, record, item } = setUp();
    const ask = vi.fn(no);
    await expect(service.enable('claude', true, ask)).resolves.toBe('cancelled');
    expect(ask).toHaveBeenCalledExactlyOnceWith(enableQuestion('Claude', CLAUDE.permissions));
    await expect(service.enable('claude', true, nobody)).resolves.toBe('cancelled');
    await expect(
      service.enable('claude', true, () => Promise.reject(new Error('the box failed'))),
    ).resolves.toBe('cancelled');
    await expect(service.enable('ghost', true, yes)).rejects.toThrow(Error);
    expect(item('claude').enabled).toBe(false);
    expect(record.save).not.toHaveBeenCalled();

    await expect(service.enable('claude', true, yes)).resolves.toBe('done');
    expect(item('claude')).toMatchObject({
      enabled: true,
      status: { kind: 'idle' },
      switches: [
        { name: 'interface', on: false },
        { name: 'every-site', on: false },
      ],
    });
    expect(service.holds('claude', 'automation')).toBe(true);
    expect(service.holds('claude', 'endpoint')).toBe(true);
    expect(service.holds('claude', 'interface')).toBe(false);
    expect(record.save).toHaveBeenCalledOnce();
    expect(record.save.mock.calls[0]?.[0]).toEqual({
      installed: [
        {
          id: 'claude',
          origin: 'built-in',
          version: '1.2.3',
          enabled: true,
          granted: ['automation', 'interface', 'endpoint'],
          switches: [],
          sites: {},
          files: [],
        },
      ],
    });
    // Already on: nothing is asked.
    const again = vi.fn(yes);
    await expect(service.enable('claude', true, again)).resolves.toBe('done');
    expect(again).not.toHaveBeenCalled();
    expect(record.save).toHaveBeenCalledOnce();
  });

  it('turns an extension off without a question: its host ends, its switches go off, its sites stay', async () => {
    const { service, record, item, last, ended } = await withClaudeOn();
    await service.setSwitch('claude', 'every-site', true, yes);
    service.keepSite('claude', 'https://example.com', 'allow');
    await service.deliver('claude', 'commands.command', { id: 'open-panel' });
    service.setView('claude', VIEW);
    record.save.mockClear();
    ended.mockClear();
    const ask = vi.fn(yes);
    await expect(service.enable('claude', false, ask)).resolves.toBe('done');
    expect(ask).not.toHaveBeenCalled();
    expect(last().ends).toBe(1);
    expect(ended).toHaveBeenCalledExactlyOnceWith('claude');
    expect(item('claude')).toMatchObject({
      enabled: false,
      status: { kind: 'off' },
      switches: [
        { name: 'interface', on: false },
        { name: 'every-site', on: false },
      ],
      sites: 1,
      action: { view: EMPTY_VIEW },
    });
    expect(record.save).toHaveBeenCalledOnce();
    expect(record.save.mock.calls[0]?.[0].installed).toEqual([
      expect.objectContaining({
        id: 'claude',
        enabled: false,
        granted: [],
        switches: [],
        sites: { 'https://example.com': 'allow' },
      }),
    ]);
  });

  it('asks before the window switch goes on, ends the host either way, and asks nothing to turn it off', async () => {
    const { service, clients, last, ended, record } = await withClaudeOn();
    await service.deliver('claude', 'commands.command', { id: 'open-panel' });
    expect(last().deps.start.granted).toEqual(['automation', 'endpoint']);
    ended.mockClear();
    const ask = vi.fn(yes);
    await expect(service.setSwitch('claude', 'interface', true, ask)).resolves.toBe('done');
    expect(ask).toHaveBeenCalledExactlyOnceWith(switchQuestion('Claude', 'interface'));
    expect(service.holds('claude', 'interface')).toBe(true);
    expect(clients[0]?.ends).toBe(1);
    expect(ended).toHaveBeenCalledExactlyOnceWith('claude');
    expect(record.save).toHaveBeenCalledOnce();
    // The next event starts a host with the new grant.
    await service.deliver('claude', 'commands.command', { id: 'open-panel' });
    expect(clients).toHaveLength(2);
    expect(last().deps.start.granted).toEqual(['automation', 'interface', 'endpoint']);
    expect([...last().deps.granted]).toEqual(['automation', 'interface', 'endpoint']);

    const off = vi.fn(yes);
    await expect(service.setSwitch('claude', 'interface', false, off)).resolves.toBe('done');
    expect(off).not.toHaveBeenCalled();
    expect(service.holds('claude', 'interface')).toBe(false);
    expect(clients[1]?.ends).toBe(1);
    expect(ended).toHaveBeenCalledTimes(2);
  });

  it('refuses, without a question, a switch of an extension that is off and one its permissions do not show', async () => {
    const { service } = setUp();
    const ask = vi.fn(yes);
    await expect(service.setSwitch('claude', 'interface', true, ask)).resolves.toBe('cancelled');
    await service.enable('notes', true, yes);
    await expect(service.setSwitch('notes', 'every-site', true, ask)).resolves.toBe('cancelled');
    await expect(service.setSwitch('notes', 'interface', true, ask)).resolves.toBe('cancelled');
    expect(ask).not.toHaveBeenCalled();
    await expect(service.setSwitch('ghost', 'interface', true, ask)).rejects.toThrow(Error);
  });

  it('asks one question at a time for an extension, and cancels a yes that comes after it went off', async () => {
    const { service, item } = setUp();
    let answer: (value: { yes: boolean; checked: boolean }) => void = () => undefined;
    const slow: Ask = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    const first = service.enable('claude', true, slow);
    const second = vi.fn(yes);
    await expect(service.enable('claude', true, second)).resolves.toBe('cancelled');
    expect(second).not.toHaveBeenCalled();
    answer({ yes: true, checked: false });
    await expect(first).resolves.toBe('done');

    const asking = service.setSwitch('claude', 'every-site', true, slow);
    await expect(service.setSwitch('claude', 'interface', true, second)).resolves.toBe('cancelled');
    expect(second).not.toHaveBeenCalled();
    await service.enable('claude', false, yes);
    answer({ yes: true, checked: false });
    await expect(asking).resolves.toBe('cancelled');
    expect(item('claude').switches.every((each) => !each.on)).toBe(true);
  });

  it('allows every site while every-site is on, and goes back to what was kept when it goes off', async () => {
    const { service } = await withClaudeOn();
    service.keepSite('claude', 'https://kept.example', 'block');
    await service.setSwitch('claude', 'every-site', true, yes);
    expect(service.site('claude', 'https://anything.example')).toBe('allow');
    expect(service.site('claude', 'https://kept.example')).toBe('allow');
    await service.setSwitch('claude', 'every-site', false, yes);
    expect(service.site('claude', 'https://kept.example')).toBe('block');
    expect(service.site('claude', 'https://anything.example')).toBe('ask');
  });

  it('keeps sites for each extension alone, 200 at most, and forgets them', async () => {
    const { service, item, record } = await withClaudeOn();
    await service.enable('notes', true, yes);
    record.save.mockClear();
    service.keepSite('claude', 'https://a.example', 'allow');
    expect(service.site('claude', 'https://a.example')).toBe('allow');
    expect(service.site('notes', 'https://a.example')).toBe('ask');
    service.keepSite('claude', 'https://a.example', 'block');
    expect(service.site('claude', 'https://a.example')).toBe('block');
    expect(item('claude').sites).toBe(1);
    expect(record.save).toHaveBeenCalledTimes(2);

    for (let n = 1; n < 200; n += 1) {
      service.keepSite('claude', `https://s${n}.example`, 'allow');
    }
    expect(item('claude').sites).toBe(200);
    record.save.mockClear();
    service.keepSite('claude', 'https://s200.example', 'allow');
    expect(item('claude').sites).toBe(200);
    expect(service.site('claude', 'https://s200.example')).toBe('ask');
    expect(record.save).not.toHaveBeenCalled();
    // One already kept may still change.
    service.keepSite('claude', 'https://s1.example', 'block');
    expect(service.site('claude', 'https://s1.example')).toBe('block');

    record.save.mockClear();
    service.keepSite('notes', '', 'allow');
    service.keepSite('notes', 'x'.repeat(2_049), 'allow');
    expect(item('notes').sites).toBe(0);
    expect(record.save).not.toHaveBeenCalled();

    service.forgetSites('claude');
    expect(item('claude').sites).toBe(0);
    expect(service.site('claude', 'https://a.example')).toBe('ask');
    expect(record.save).toHaveBeenCalledOnce();
  });

  it('says what an extension holds, and which listen at the endpoint', async () => {
    const { service } = setUp({ builtIns: [CLAUDE, NOTES, { ...CLAUDE, id: 'other' }] });
    expect(service.holds('claude', 'endpoint')).toBe(false);
    expect(service.listening()).toEqual([]);
    await service.enable('other', true, yes);
    await service.enable('claude', true, yes);
    await service.enable('notes', true, yes);
    expect(service.listening()).toEqual(['claude', 'other']);
    expect(service.holds('notes', 'endpoint')).toBe(false);
    expect(service.holds('claude', 'interface')).toBe(false);
    await service.setSwitch('claude', 'interface', true, yes);
    expect(service.holds('claude', 'interface')).toBe(true);
    expect(service.holds('ghost', 'automation')).toBe(false);
    await service.enable('claude', false, yes);
    expect(service.holds('claude', 'automation')).toBe(false);
    expect(service.listening()).toEqual(['other']);
    expect(service.name('claude')).toBe('Claude');
    expect(service.name('ghost')).toBe('ghost');
  });

  it('starts one host at the first event of an extension that is on, and passes its client’s answer on', async () => {
    const { service, clients, last, item, open } = await withClaudeOn();
    await expect(service.deliver('ghost', 'commands.command', { id: 'x' })).resolves.toBe('off');
    await expect(service.deliver('notes', 'commands.command', { id: 'add' })).resolves.toBe('off');
    expect(clients).toHaveLength(0);

    await expect(service.deliver('claude', 'commands.command', { id: 'open-panel' })).resolves.toBe(
      'sent',
    );
    expect(clients).toHaveLength(1);
    expect(last().deps.start).toEqual({
      id: 'claude',
      name: 'Claude',
      version: '1.2.3',
      granted: ['automation', 'endpoint'],
      background: 'background.js',
      commands: ['open-panel'],
    });
    expect(last().deps.limits.startMs).toBe(30_000);
    expect(item('claude').status).toEqual({ kind: 'starting' });
    void last().deps.open();
    // A built-in is opened from the bytes its index pins: no copy's bytes come with it.
    expect(open).toHaveBeenCalledExactlyOnceWith('claude', null);
    last().deps.ready();
    expect(item('claude').status).toEqual({ kind: 'running' });

    last().answer = 'busy';
    await expect(service.deliver('claude', 'automation.changed', {})).resolves.toBe('busy');
    expect(clients).toHaveLength(1);
    expect(last().events).toEqual([
      { name: 'commands.command', data: { id: 'open-panel' } },
      { name: 'automation.changed', data: {} },
    ]);

    end(last(), { kind: 'broken', why: 'message' });
    await expect(service.deliver('claude', 'automation.changed', {})).resolves.toBe('off');
    service.close();
    await expect(service.deliver('notes', 'commands.command', { id: 'add' })).resolves.toBe('off');
  });

  it('starts a host again after 1, 5 and 30 seconds, and stops the extension at the fourth death', async () => {
    const { service, clients, last, item, clock, ended } = await withClaudeOn();
    const event = () => service.deliver('claude', 'automation.changed', {});
    for (const [n, delay] of [
      [1, 1_000],
      [2, 5_000],
      [3, 30_000],
    ] as const) {
      await event();
      expect(clients).toHaveLength(n);
      end(last(), { kind: 'gone' });
      expect(item('claude').status).toEqual({ kind: 'waiting' });
      clock.advance(delay - 1);
      await expect(event()).resolves.toBe('busy');
      expect(clients).toHaveLength(n);
      clock.advance(1);
      expect(item('claude').status).toEqual({ kind: 'idle' });
    }
    expect(ended).toHaveBeenCalledTimes(3);
    await event();
    expect(clients).toHaveLength(4);
    end(last(), { kind: 'gone' });
    expect(item('claude').status).toEqual({ kind: 'stopped', deaths: 4 });
    await expect(event()).resolves.toBe('off');
    expect(clients).toHaveLength(4);

    service.restart('claude');
    expect(item('claude').status).toEqual({ kind: 'idle' });
    await event();
    expect(clients).toHaveLength(5);
    end(last(), { kind: 'gone' });
    // Its deaths were forgotten: the first delay again.
    clock.advance(1_000);
    expect(item('claude').status).toEqual({ kind: 'idle' });
  });

  it('counts only the deaths of the last ten minutes', async () => {
    const { service, last, item, clock } = await withClaudeOn();
    for (const wait of [1_000, 5_000, 30_000]) {
      await service.deliver('claude', 'automation.changed', {});
      end(last(), { kind: 'gone' });
      clock.advance(wait);
    }
    clock.advance(10 * 60_000);
    await service.deliver('claude', 'automation.changed', {});
    end(last(), { kind: 'gone' });
    expect(item('claude').status).toEqual({ kind: 'waiting' });
  });

  it('leaves an extension broken after a breach, with its why, until Start again', async () => {
    const { service, last, item, clients } = await withClaudeOn();
    await service.deliver('claude', 'automation.changed', {});
    service.setView('claude', VIEW);
    expect(item('claude').action?.view).toEqual(VIEW);
    end(last(), { kind: 'broken', why: 'flood' });
    expect(item('claude').status).toEqual({ kind: 'broken', why: 'flood' });
    expect(item('claude').action?.view).toEqual(EMPTY_VIEW);
    // A trailing view of the broken host, from the action API's throttle, does not bring it back.
    service.setView('claude', VIEW);
    expect(item('claude').action?.view).toEqual(EMPTY_VIEW);
    await expect(service.deliver('claude', 'automation.changed', {})).resolves.toBe('off');
    expect(clients).toHaveLength(1);
    service.restart('claude');
    expect(item('claude').status).toEqual({ kind: 'idle' });
    await expect(service.deliver('claude', 'automation.changed', {})).resolves.toBe('sent');
    expect(clients).toHaveLength(2);
  });

  it('goes idle at a host’s idle end, and holds every host started while a hold stands', async () => {
    const { service, last, item, clients } = await withClaudeOn();
    const first = service.hold('claude');
    const second = service.hold('claude');
    await service.deliver('claude', 'automation.changed', {});
    expect(last().holds).toBe(2);
    first();
    first();
    expect(last().releases).toBe(1);
    end(last(), { kind: 'idle' });
    expect(item('claude').status).toEqual({ kind: 'idle' });
    await service.deliver('claude', 'automation.changed', {});
    expect(clients).toHaveLength(2);
    expect(last().holds).toBe(1);
    second();
    expect(last().releases).toBe(1);
    // A hold taken while a host runs is that host's at once.
    const third = service.hold('claude');
    expect(last().holds).toBe(2);
    third();
    expect(last().releases).toBe(2);
    // A release of an ended host's hold does not reach it.
    expect(clients[0]?.releases).toBe(1);
  });

  it('runs a command the manifest declares, and nothing else', async () => {
    const { service, clients, last } = await withClaudeOn();
    service.command('claude', 'nothing-declared');
    service.command('notes', 'add');
    service.command('ghost', 'add');
    await settle();
    expect(clients).toHaveLength(0);
    service.command('claude', 'open-panel');
    await settle();
    expect(last().events).toEqual([{ name: 'commands.command', data: { id: 'open-panel' } }]);
  });

  it('shows the view its host set, and clears it when the extension goes off', async () => {
    const { service, item, last } = await withClaudeOn();
    service.setView('notes', VIEW);
    expect(item('notes').action?.view).toEqual(EMPTY_VIEW);
    // Only a live host sets a view.
    service.setView('claude', VIEW);
    expect(item('claude').action?.view).toEqual(EMPTY_VIEW);
    await service.deliver('claude', 'automation.changed', {});
    service.setView('claude', VIEW);
    expect(item('claude').action?.view).toEqual(VIEW);
    // The last view stays after its host's idle end, and a view that comes after that end is not taken.
    end(last(), { kind: 'idle' });
    expect(item('claude').action?.view).toEqual(VIEW);
    service.setView('claude', EMPTY_VIEW);
    expect(item('claude').action?.view).toEqual(VIEW);
    expect(service.manifestOf('claude')).toBe(CLAUDE);
    expect(service.manifestOf('ghost')).toBeNull();
    await service.enable('claude', false, yes);
    expect(item('claude').action?.view).toEqual(EMPTY_VIEW);
  });

  it('keeps broken, stopped and a waiting delay across off and on: only Start again or the delay ends them', async () => {
    const { service, last, item, clients, clock } = await withClaudeOn();
    const event = () => service.deliver('claude', 'automation.changed', {});
    const offAndOn = async () => {
      await service.enable('claude', false, yes);
      expect(item('claude').status).toEqual({ kind: 'off' });
      await expect(service.enable('claude', true, yes)).resolves.toBe('done');
    };

    await event();
    end(last(), { kind: 'broken', why: 'flood' });
    await offAndOn();
    expect(item('claude').status).toEqual({ kind: 'broken', why: 'flood' });
    await expect(event()).resolves.toBe('off');
    expect(clients).toHaveLength(1);
    service.restart('claude');
    expect(item('claude').status).toEqual({ kind: 'idle' });

    // A death, then off and on before its delay has passed: still waiting.
    await event();
    end(last(), { kind: 'gone' });
    await offAndOn();
    expect(item('claude').status).toEqual({ kind: 'waiting' });
    await expect(event()).resolves.toBe('busy');
    expect(clients).toHaveLength(2);
    clock.advance(1_000);
    expect(item('claude').status).toEqual({ kind: 'idle' });

    // Its deaths are kept too: three more within ten minutes stop it, and off and on leaves it stopped.
    for (const wait of [5_000, 30_000]) {
      await event();
      end(last(), { kind: 'gone' });
      clock.advance(wait);
    }
    await event();
    end(last(), { kind: 'gone' });
    expect(item('claude').status).toEqual({ kind: 'stopped', deaths: 4 });
    await offAndOn();
    expect(item('claude').status).toEqual({ kind: 'stopped', deaths: 4 });
    await expect(event()).resolves.toBe('off');
    service.restart('claude');
    expect(item('claude').status).toEqual({ kind: 'idle' });
  });

  it('has claude on with both switches in a seeded run, and reads and writes nothing', async () => {
    const { service, item, record } = setUp({
      seeded: true,
      saved: {
        installed: [
          {
            id: 'notes',
            origin: 'built-in',
            version: '0.1.0',
            enabled: true,
            granted: [],
            switches: [],
            sites: { 'https://a.example': 'allow' },
            files: [],
          },
        ],
      },
    });
    expect(record.load).not.toHaveBeenCalled();
    expect(item('notes')).toMatchObject({ enabled: false, sites: 0 });
    expect(item('claude')).toMatchObject({
      enabled: true,
      status: { kind: 'idle' },
      switches: [
        { name: 'interface', on: true },
        { name: 'every-site', on: true },
      ],
    });
    expect(service.holds('claude', 'interface')).toBe(true);
    expect(service.site('claude', 'https://any.example')).toBe('allow');
    expect(service.listening()).toEqual(['claude']);
    expect(item('notes').enabled).toBe(false);
    // Changes stay in memory; the questions are still asked.
    service.keepSite('claude', 'https://kept.example', 'allow');
    expect(item('claude').sites).toBe(1);
    const ask = vi.fn(yes);
    await expect(service.enable('notes', true, ask)).resolves.toBe('done');
    expect(ask).toHaveBeenCalledOnce();
    await expect(service.setSwitch('claude', 'every-site', false, ask)).resolves.toBe('done');
    await expect(service.setSwitch('claude', 'every-site', true, ask)).resolves.toBe('done');
    expect(ask).toHaveBeenCalledTimes(2);
    service.forgetSites('claude');
    expect(item('claude').sites).toBe(0);
    await service.enable('claude', false, ask);
    expect(record.load).not.toHaveBeenCalled();
    expect(record.save).not.toHaveBeenCalled();
  });

  it('cuts a record from disk to the manifest, and drops a record of no built-in or one given twice', async () => {
    const record = (changes: Partial<InstalledRecord>): InstalledRecord => ({
      id: 'claude',
      origin: 'built-in',
      version: '1.2.3',
      enabled: true,
      granted: [],
      switches: [],
      sites: {},
      files: [],
      ...changes,
    });
    const {
      service,
      item,
      record: kept,
    } = setUp({
      builtIns: [CLAUDE, NOTES, PLAIN],
      saved: {
        installed: [
          record({
            id: 'notes',
            granted: ['automation', 'interface', 'endpoint'],
            switches: ['interface', 'every-site'],
            sites: { 'https://a.example': 'allow' },
          }),
          record({
            id: 'claude',
            enabled: false,
            granted: ['automation'],
            switches: ['every-site'],
          }),
          record({ id: 'ghost', granted: ['automation'] }),
          record({ id: 'plain' }),
          record({ id: 'plain', enabled: false }),
        ],
      },
    });
    expect(kept.load).toHaveBeenCalledOnce();
    expect(item('notes')).toMatchObject({ enabled: true, switches: [], sites: 1 });
    expect(service.holds('notes', 'automation')).toBe(false);
    expect(service.holds('notes', 'endpoint')).toBe(false);
    expect(item('claude')).toMatchObject({ enabled: false, status: { kind: 'off' } });
    expect(item('claude').switches.every((each) => !each.on)).toBe(true);
    expect(service.holds('claude', 'automation')).toBe(false);
    expect(item('plain').enabled).toBe(false);
    expect(kept.save).not.toHaveBeenCalled();

    service.keepSite('notes', 'https://b.example', 'block');
    expect(kept.save.mock.calls[0]?.[0]).toEqual({
      installed: [
        {
          id: 'notes',
          origin: 'built-in',
          version: '0.1.0',
          enabled: true,
          granted: [],
          switches: [],
          sites: { 'https://a.example': 'allow', 'https://b.example': 'block' },
          files: [],
        },
      ],
    });
  });

  it('tells its listeners of a change, and not of a call that changes nothing', async () => {
    const { service } = await withClaudeOn();
    const listener = vi.fn();
    service.subscribe(listener);
    service.keepSite('claude', 'https://a.example', 'allow');
    expect(listener).toHaveBeenCalledOnce();
    service.keepSite('claude', 'https://a.example', 'allow');
    service.forgetSites('notes');
    service.restart('claude');
    service.setSwitch('claude', 'every-site', false, yes);
    await service.enable('claude', true, yes);
    await service.enable('notes', false, yes);
    expect(listener).toHaveBeenCalledOnce();
    await service.setSwitch('claude', 'every-site', true, yes);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('ends every host at close, clears a waiting delay, and answers off from then on', async () => {
    const { service, last, clock, ended, item } = await withClaudeOn({
      builtIns: [CLAUDE, { ...CLAUDE, id: 'other' }],
    });
    await service.enable('other', true, yes);
    await service.deliver('claude', 'automation.changed', {});
    await service.deliver('other', 'automation.changed', {});
    end(last(), { kind: 'gone' });
    expect(clock.waiting()).toBe(1);
    ended.mockClear();
    service.close();
    expect(clock.waiting()).toBe(0);
    expect(ended).toHaveBeenCalledExactlyOnceWith('claude');
    expect(item('claude').status).toEqual({ kind: 'idle' });
    await expect(service.deliver('claude', 'automation.changed', {})).resolves.toBe('off');
  });
});

describe('the variables of an extension run', () => {
  const ALL = {
    ORIEL_AUTOMATION_SEED: '1',
    ORIEL_USER_DATA_DIR: '/tmp/profile',
    ORIEL_START_BEHIND: '1',
    ORIEL_EXTENSION_FIXTURES: '/tmp/fixtures',
  };

  it('takes all three in an unpackaged Oriel', () => {
    expect(extensionRun(false, ALL)).toEqual({
      seeded: true,
      behind: true,
      fixtures: '/tmp/fixtures',
    });
  });

  it('takes none in a packaged Oriel, whatever is set', () => {
    expect(extensionRun(true, ALL)).toEqual({ seeded: false, behind: false, fixtures: null });
  });

  it('seeds only a run with a profile of its own', () => {
    expect(extensionRun(false, { ...ALL, ORIEL_USER_DATA_DIR: undefined }).seeded).toBe(false);
    expect(extensionRun(false, { ...ALL, ORIEL_USER_DATA_DIR: '' }).seeded).toBe(false);
  });

  it('takes 1 alone, never true', () => {
    expect(
      extensionRun(false, { ...ALL, ORIEL_AUTOMATION_SEED: 'true', ORIEL_START_BEHIND: 'true' }),
    ).toMatchObject({ seeded: false, behind: false });
  });

  it('takes an absolute fixtures path alone', () => {
    expect(
      extensionRun(false, { ...ALL, ORIEL_EXTENSION_FIXTURES: 'fixtures' }).fixtures,
    ).toBeNull();
    expect(extensionRun(false, { ...ALL, ORIEL_EXTENSION_FIXTURES: '' }).fixtures).toBeNull();
    expect(extensionRun(false, { ...ALL, ORIEL_EXTENSION_FIXTURES: 'C:\\fixtures' }).fixtures).toBe(
      'C:\\fixtures',
    );
  });
});
