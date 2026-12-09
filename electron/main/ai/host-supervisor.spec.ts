import { describe, expect, it } from 'vitest';
import type { FromMain } from '../../ai-host/protocol';
import { MAX_STRIKES, RESTART_DELAYS_MS, RESTART_WINDOW_MS } from './ai-policy';
import {
  createHostSupervisor,
  LOAD_LIMIT_MS,
  loadLimitOf,
  MAX_SILENT_PINGS,
  MAX_STALLED_PINGS,
  MIN_LOAD_LIMIT_MS,
  MIN_PING_EVERY_MS,
  PING_EVERY_MS,
  pingEveryOf,
  START_LIMIT_MS,
  UNLOAD_LIMIT_MS,
  type HostProcess,
  type HostRequest,
  type HostState,
  type HostSupervisor,
} from './host-supervisor';

const TIDES = 'https://tides.example';

/** A host process that the test speaks for. */
interface FakeProcess extends HostProcess {
  readonly posted: FromMain[];
  killed: boolean;
  /** The host says something. */
  say(message: unknown): void;
  /** The host ends. */
  exit(code?: number): void;
}

function fakeProcess(): FakeProcess {
  let onMessage: (message: unknown) => void = () => undefined;
  let onExit: (code: number) => void = () => undefined;
  const process: FakeProcess = {
    posted: [],
    killed: false,
    postMessage: (message) => process.posted.push(message),
    on(
      event: 'message' | 'exit',
      listener: ((message: unknown) => void) & ((code: number) => void),
    ) {
      if (event === 'message') {
        onMessage = listener;
      } else {
        onExit = listener;
      }
      return process;
    },
    kill() {
      process.killed = true;
      return true;
    },
    say: (message) => onMessage(message),
    exit: (code = 1) => onExit(code),
  };
  return process;
}

interface Timer {
  readonly ms: number;
  readonly then: () => void;
  off: boolean;
}

/**
 * `every`: the time between two questions to a host at work, when the supervisor is given one. `load`: the
 * time a load may take, when it is given one.
 */
function setup(
  every?: number,
  load?: number,
): {
  readonly supervisor: HostSupervisor;
  /** Every host that was started, oldest first. */
  readonly hosts: FakeProcess[];
  /** `up` and `down`, as they were called. */
  readonly calls: string[];
  readonly heard: HostRequest[];
  readonly states: HostState[];
  readonly timers: Timer[];
  readonly clock: { now: number };
  /** Starts the next host when its wait is over. */
  readonly wait: () => number | undefined;
  /** The time between two questions to a host at work passes. `false`: no such question was due. */
  readonly tick: () => boolean;
  /** The time of a limit of so many milliseconds is up. `false`: nothing was counted against such a limit. */
  readonly limit: (ms: number) => boolean;
  readonly failFork: { on: boolean };
} {
  const hosts: FakeProcess[] = [];
  const calls: string[] = [];
  const heard: HostRequest[] = [];
  const states: HostState[] = [];
  const timers: Timer[] = [];
  const clock = { now: 1_000_000 };
  const failFork = { on: false };
  const supervisor = createHostSupervisor({
    fork: () => {
      if (failFork.on) {
        throw new Error('no such file');
      }
      const process = fakeProcess();
      hosts.push(process);
      return process;
    },
    now: () => clock.now,
    after: (ms, then) => {
      const timer: Timer = { ms, then, off: false };
      timers.push(timer);
      return () => {
        timer.off = true;
      };
    },
    ...(every === undefined ? {} : { pingEveryMs: every }),
    ...(load === undefined ? {} : { loadLimitMs: load }),
    up: (process) => calls.push(`up ${hosts.findIndex((host) => host === process)}`),
    down: () => calls.push('down'),
    heard: (message) => heard.push(message),
  });
  const pace = every ?? PING_EVERY_MS;
  supervisor.subscribe((state) => states.push(state));
  return {
    supervisor,
    hosts,
    calls,
    heard,
    states,
    timers,
    clock,
    failFork,
    wait: () => {
      const timer = timers.findLast((each) => !each.off && each.ms !== pace);
      if (timer) {
        timer.off = true;
        timer.then();
      }
      return timer?.ms;
    },
    tick: () => {
      const due = timers.filter((each) => !each.off && each.ms === pace);
      // Never two at a time: each question is the only one under way.
      expect(due.length).toBeLessThanOrEqual(1);
      for (const timer of due) {
        timer.off = true;
        timer.then();
      }
      return due.length > 0;
    },
    limit: (ms) => {
      const due = timers.filter((each) => !each.off && each.ms === ms);
      // One thing is counted against a limit at a time.
      expect(due.length).toBeLessThanOrEqual(1);
      for (const timer of due) {
        timer.off = true;
        timer.then();
      }
      return due.length > 0;
    },
  };
}

/** Lets everything run that waits for a promise which has resolved. */
const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** Whether a promise has resolved by now. */
async function isOver(promise: Promise<void>): Promise<boolean> {
  let over = false;
  void promise.then(() => {
    over = true;
  });
  await turn();
  return over;
}

/** A supervisor whose host runs and has said that its engine does. */
function running(every?: number, load?: number): ReturnType<typeof setup> {
  const made = setup(every, load);
  made.supervisor.want(true);
  made.hosts[0]?.say({ type: 'ready' });
  made.hosts[0]?.say({ type: 'engine', state: 'ready', device: 'metal' });
  return made;
}

const caller = {
  webContentsId: 7,
  renderProcessId: 3,
  frameToken: '0'.repeat(32),
  origin: TIDES,
};

describe('pingEveryOf', () => {
  it('is the usual time unless a shorter one is asked for', () => {
    expect(pingEveryOf(undefined)).toBe(PING_EVERY_MS);
    expect(pingEveryOf('150')).toBe(150);
    expect(pingEveryOf('00150')).toBe(150);
    expect(pingEveryOf(String(MIN_PING_EVERY_MS))).toBe(MIN_PING_EVERY_MS);
    expect(pingEveryOf(String(PING_EVERY_MS))).toBe(PING_EVERY_MS);
  });

  it('takes nothing that would let the watch go, or that is no plain number', () => {
    for (const asked of [
      String(MIN_PING_EVERY_MS - 1),
      String(PING_EVERY_MS + 1),
      '0',
      '99999',
      '100000',
      '',
      ' 150',
      '150 ',
      '150ms',
      '1.5e2',
      '150.0',
      '0x96',
      '-150',
      '+150',
      'Infinity',
      'NaN',
    ]) {
      expect(pingEveryOf(asked), JSON.stringify(asked)).toBe(PING_EVERY_MS);
    }
  });
});

describe('the host’s supervisor', () => {
  it('starts no host until one is wanted', () => {
    const { supervisor, hosts } = setup();
    expect(supervisor.get()).toEqual({ kind: 'off' });
    expect(hosts).toHaveLength(0);
    expect(supervisor.send({ type: 'unload' })).toBe(false);
  });

  it('starts the host when it is wanted, and says how it fares', () => {
    const { supervisor, hosts, calls, states } = setup();
    supervisor.want(true);
    supervisor.want(true);
    expect(hosts).toHaveLength(1);
    expect(supervisor.get()).toEqual({ kind: 'starting' });
    // It does not listen yet: nothing is sent to it, and no page.
    expect(supervisor.send({ type: 'unload' })).toBe(false);
    expect(calls).toEqual([]);

    hosts[0]?.say({ type: 'ready' });
    expect(calls).toEqual(['up 0']);
    expect(supervisor.send({ type: 'unload' })).toBe(true);
    expect(hosts[0]?.posted).toEqual([{ type: 'unload' }]);

    hosts[0]?.say({ type: 'engine', state: 'ready', device: 'metal' });
    expect(supervisor.get()).toEqual({ kind: 'ready', device: 'metal' });
    expect(states).toEqual([{ kind: 'starting' }, { kind: 'ready', device: 'metal' }]);
  });

  it('stops the host when it is no longer wanted', () => {
    const { supervisor, hosts, calls } = running();
    supervisor.want(false);
    expect(hosts[0]?.killed).toBe(true);
    expect(calls).toEqual(['up 0', 'down']);
    expect(supervisor.get()).toEqual({ kind: 'off' });
    // Its end is expected: nothing is started for it.
    hosts[0]?.exit(0);
    expect(hosts).toHaveLength(1);
    expect(supervisor.get()).toEqual({ kind: 'off' });
  });

  it('hands on what the host asks, once it listens', () => {
    const { supervisor, hosts, heard } = setup();
    supervisor.want(true);
    const ask = { type: 'ask', id: 1, op: 'create', caller } as const;
    hosts[0]?.say(ask);
    expect(heard).toEqual([]);
    hosts[0]?.say({ type: 'ready' });
    hosts[0]?.say(ask);
    hosts[0]?.say({ type: 'cancel', id: 1 });
    expect(heard).toEqual([ask, { type: 'cancel', id: 1 }]);
  });

  it('hands on the question whether the model’s file may be read, once the host listens', () => {
    const { supervisor, hosts, heard } = setup();
    supervisor.want(true);
    hosts[0]?.say({ type: 'load', id: 2 });
    expect(heard).toEqual([]);
    hosts[0]?.say({ type: 'ready' });
    hosts[0]?.say({ type: 'load', id: 2 });
    expect(heard).toEqual([{ type: 'load', id: 2 }]);
    // The answer is not this module's to give.
    expect(hosts[0]?.posted).toEqual([]);
  });

  it('hands on the host’s word whether it has put the model in memory, once the host listens', () => {
    const { supervisor, hosts, heard } = setup();
    supervisor.want(true);
    hosts[0]?.say({ type: 'warmed', ok: true });
    expect(heard).toEqual([]);
    hosts[0]?.say({ type: 'ready' });
    hosts[0]?.say({ type: 'warmed', ok: true });
    hosts[0]?.say({ type: 'warmed', ok: 'yes' });
    expect(heard).toEqual([{ type: 'warmed', ok: true }]);
    // It says nothing about how the engine fares.
    expect(supervisor.get()).toEqual({ kind: 'starting' });
  });

  it('hands on the host’s answers to checks, once it listens, and nothing that is not one', () => {
    const { supervisor, hosts, heard } = setup();
    supervisor.want(true);
    hosts[0]?.say({ type: 'done', id: 1, ok: true });
    expect(heard).toEqual([]);
    hosts[0]?.say({ type: 'ready' });
    hosts[0]?.say({ type: 'done', id: 1, ok: true });
    hosts[0]?.say({ type: 'done', id: 2, ok: false, better: 'The tide turns at noon.' });
    hosts[0]?.say({ type: 'failed', id: 3, why: 'screened' });
    // Not a verdict: a correction with a line break, a code that is none, a text beside the code.
    hosts[0]?.say({ type: 'done', id: 4, ok: false, better: 'The tide\nturns.' });
    hosts[0]?.say({ type: 'failed', id: 5, why: 'tired' });
    hosts[0]?.say({ type: 'failed', id: 6, why: 'failed', text: 'what the page said' });
    expect(heard).toEqual([
      { type: 'done', id: 1, ok: true },
      { type: 'done', id: 2, ok: false, better: 'The tide turns at noon.' },
      { type: 'failed', id: 3, why: 'screened' },
    ]);
    // The answer is not this module's to give.
    expect(hosts[0]?.posted).toEqual([]);
  });

  it('answers the host that it has heard whose text comes next', () => {
    const { hosts } = running();
    hosts[0]?.say({ type: 'busy', id: 5, origin: TIDES });
    expect(hosts[0]?.posted).toEqual([{ type: 'answer', id: 5, allowed: true }]);
    hosts[0]?.say({ type: 'idle' });
    hosts[0]?.say({ type: 'busy', id: 6, origin: 'https://harbour.example' });
    expect(hosts[0]?.posted.at(-1)).toEqual({ type: 'answer', id: 6, allowed: true });
  });

  it('is none the worse when that answer cannot be sent to a host that just died', () => {
    const made = running();
    const [host] = made.hosts;
    if (host) {
      host.postMessage = () => {
        throw new Error('the pipe is closed');
      };
    }
    expect(() => host?.say({ type: 'busy', id: 5, origin: TIDES })).not.toThrow();
    expect(() => made.tick()).not.toThrow();
    host?.exit();
    expect(made.supervisor.get()).toEqual({ kind: 'starting' });
  });

  it('drops what is no message of a host’s', () => {
    const { supervisor, hosts, heard, calls } = running();
    const wrong: unknown[] = [
      undefined,
      null,
      'ready',
      { type: 'ask', id: 1, op: 'create', caller: { ...caller, frameToken: 'x' } },
      { type: 'ask', id: 1, op: 'delete', caller },
      { type: 'engine', state: 'ready' },
      { type: 'engine', state: 'failed', problem: 'bored' },
      { type: 'busy', id: 1, origin: '' },
      { type: 'busy', origin: TIDES },
      { type: 'load' },
      { type: 'pong' },
      { type: 'pong', progress: -1 },
      { type: 'pong', progress: 1, extra: 1 },
      { type: 'ready', extra: 1 },
      { type: 'answer', id: 1, allowed: true },
    ];
    for (const each of wrong) {
      expect(() => hosts[0]?.say(each), JSON.stringify(each)).not.toThrow();
    }
    expect(heard).toEqual([]);
    expect(calls).toEqual(['up 0']);
    expect(supervisor.get()).toEqual({ kind: 'ready', device: 'metal' });
    // None of it was answered, and none of it made the host one that works for a site.
    expect(hosts[0]?.posted).toEqual([]);
    hosts[0]?.exit();
    expect(supervisor.struck(TIDES)).toBe(false);
  });

  it('starts a host that died again, after a wait that grows', () => {
    const made = running();
    const { supervisor, hosts, calls } = made;
    hosts[0]?.exit();
    expect(calls).toEqual(['up 0', 'down']);
    expect(supervisor.get()).toEqual({ kind: 'starting' });
    expect(supervisor.send({ type: 'unload' })).toBe(false);
    expect(hosts).toHaveLength(1);

    expect(made.wait()).toBe(RESTART_DELAYS_MS[0]);
    expect(hosts).toHaveLength(2);
    hosts[1]?.say({ type: 'ready' });
    expect(calls).toEqual(['up 0', 'down', 'up 1']);

    hosts[1]?.exit();
    expect(made.wait()).toBe(RESTART_DELAYS_MS[1]);
    hosts[2]?.exit();
    expect(made.wait()).toBe(RESTART_DELAYS_MS[2]);
    expect(hosts).toHaveLength(4);
  });

  it('leaves a host alone that died too often, until the person asks', () => {
    const made = running();
    const { supervisor, hosts } = made;
    for (let death = 0; death < RESTART_DELAYS_MS.length; death += 1) {
      hosts.at(-1)?.exit();
      made.wait();
    }
    hosts.at(-1)?.exit();
    expect(supervisor.get()).toEqual({ kind: 'stopped' });
    expect(made.wait()).toBeUndefined();
    const before = hosts.length;

    supervisor.restart();
    expect(hosts).toHaveLength(before + 1);
    expect(supervisor.get()).toEqual({ kind: 'starting' });
    // And it has its full count of tries again.
    hosts.at(-1)?.exit();
    expect(made.wait()).toBe(RESTART_DELAYS_MS[0]);
  });

  it('forgets a death that is long ago', () => {
    const made = running();
    made.hosts[0]?.exit();
    made.wait();
    made.clock.now += RESTART_WINDOW_MS;
    made.hosts[1]?.exit();
    expect(made.wait()).toBe(RESTART_DELAYS_MS[0]);
  });

  it('counts a host that cannot be started as one that died', () => {
    const made = setup();
    made.failFork.on = true;
    made.supervisor.want(true);
    expect(made.supervisor.get()).toEqual({ kind: 'starting' });
    for (let death = 0; death < RESTART_DELAYS_MS.length; death += 1) {
      made.wait();
    }
    expect(made.supervisor.get()).toEqual({ kind: 'stopped' });
    expect(made.hosts).toHaveLength(0);
    expect(made.calls).toEqual([]);
  });

  it('says so when the engine cannot run on this computer, and starts nothing again', () => {
    const made = setup();
    made.supervisor.want(true);
    made.hosts[0]?.say({ type: 'ready' });
    made.hosts[0]?.say({ type: 'engine', state: 'failed', problem: 'native' });
    expect(made.supervisor.get()).toEqual({ kind: 'unusable' });
    expect(made.hosts[0]?.killed).toBe(true);
    expect(made.calls).toEqual(['up 0', 'down']);
    made.hosts[0]?.exit();
    expect(made.wait()).toBeUndefined();
    expect(made.hosts).toHaveLength(1);
  });

  it('stops when the model’s file cannot be loaded, until the person asks', () => {
    const made = running();
    made.hosts[0]?.say({ type: 'engine', state: 'failed', problem: 'model' });
    expect(made.supervisor.get()).toEqual({ kind: 'stopped' });
    expect(made.hosts[0]?.killed).toBe(true);
    made.supervisor.restart();
    expect(made.hosts).toHaveLength(2);
  });

  it('remembers the site the host was working for when it died', () => {
    const made = running();
    const { supervisor, hosts } = made;
    for (let death = 0; death < MAX_STRIKES; death += 1) {
      expect(supervisor.struck(TIDES)).toBe(false);
      const host = hosts.at(-1);
      host?.say({ type: 'ready' });
      host?.say({ type: 'busy', id: death, origin: TIDES });
      host?.exit();
      made.wait();
    }
    expect(supervisor.struck(TIDES)).toBe(true);
    expect(supervisor.struck('https://harbour.example')).toBe(false);
    // Asking for the host again does not clear the site.
    supervisor.restart();
    expect(supervisor.struck(TIDES)).toBe(true);
  });

  it('blames no site for a death while the engine rested', () => {
    const made = running();
    made.hosts[0]?.say({ type: 'busy', id: 1, origin: TIDES });
    made.hosts[0]?.say({ type: 'idle' });
    made.hosts[0]?.exit();
    made.wait();
    made.hosts[1]?.say({ type: 'ready' });
    made.hosts[1]?.exit();
    expect(made.supervisor.struck(TIDES)).toBe(false);
  });

  it('blames no site when the host was stopped on purpose', () => {
    const made = running();
    made.hosts[0]?.say({ type: 'busy', id: 1, origin: TIDES });
    made.supervisor.want(false);
    made.hosts[0]?.exit();
    made.supervisor.want(true);
    made.hosts[1]?.say({ type: 'ready' });
    made.hosts[1]?.say({ type: 'busy', id: 1, origin: TIDES });
    made.supervisor.restart();
    made.hosts[1]?.exit();
    expect(made.supervisor.struck(TIDES)).toBe(false);
  });

  /** The questions the host was put whether it is there. */
  const pings = (host: FakeProcess | undefined): number =>
    host?.posted.filter((message) => message.type === 'ping').length ?? 0;

  it('asks a host whether it is there only while it works for a site', () => {
    const made = running();
    const [host] = made.hosts;
    // It rests: nobody asks.
    expect(made.tick()).toBe(false);
    host?.say({ type: 'busy', id: 1, origin: TIDES });
    expect(pings(host)).toBe(0);
    expect(made.tick()).toBe(true);
    expect(pings(host)).toBe(1);
    host?.say({ type: 'pong', progress: 512 });
    expect(made.tick()).toBe(true);
    expect(pings(host)).toBe(2);
    host?.say({ type: 'pong', progress: 1024 });
    host?.say({ type: 'idle' });
    expect(made.tick()).toBe(false);
    expect(pings(host)).toBe(2);
    expect(host?.killed).toBe(false);
  });

  it('takes a host for hung that works for a site and leaves so many questions unanswered, and stops it', () => {
    const made = running();
    const [host] = made.hosts;
    host?.say({ type: 'busy', id: 1, origin: TIDES });
    // The first question, and then as many rounds as it may stay silent, less one.
    made.tick();
    for (let round = 1; round < MAX_SILENT_PINGS; round += 1) {
      made.tick();
      expect(host?.killed, `after ${round} silent rounds`).toBe(false);
    }
    expect(pings(host)).toBe(MAX_SILENT_PINGS);
    made.tick();
    expect(host?.killed).toBe(true);
    expect(made.calls).toEqual(['up 0', 'down']);
    expect(made.supervisor.get()).toEqual({ kind: 'starting' });
    // Nobody asks a host that is gone.
    expect(made.tick()).toBe(false);

    // It counts as one death, though the process ends only now, and the next host is started as after any.
    host?.exit();
    expect(made.wait()).toBe(RESTART_DELAYS_MS[0]);
    expect(made.hosts).toHaveLength(2);
    made.hosts[1]?.exit();
    expect(made.wait()).toBe(RESTART_DELAYS_MS[1]);
  });

  it('holds the site to account that a host hung for', () => {
    const made = running();
    for (let hung = 0; hung < MAX_STRIKES; hung += 1) {
      expect(made.supervisor.struck(TIDES)).toBe(false);
      const host = made.hosts.at(-1);
      host?.say({ type: 'ready' });
      host?.say({ type: 'busy', id: 1, origin: TIDES });
      for (let round = 0; round <= MAX_SILENT_PINGS; round += 1) {
        made.tick();
      }
      expect(host?.killed).toBe(true);
      made.wait();
    }
    expect(made.supervisor.struck(TIDES)).toBe(true);
    expect(made.supervisor.struck('https://harbour.example')).toBe(false);
  });

  it('counts the silence anew after an answer, and after the host says again whose text it reads', () => {
    const made = running();
    const [host] = made.hosts;
    host?.say({ type: 'busy', id: 1, origin: TIDES });
    // One round short of too many, again and again, with an answer in between.
    for (let time = 0; time < 5; time += 1) {
      for (let round = 0; round < MAX_SILENT_PINGS; round += 1) {
        made.tick();
      }
      host?.say({ type: 'pong', progress: time });
    }
    expect(host?.killed).toBe(false);
    // One round short of too many, and then the next piece of work: a host that says so reads its messages.
    for (let time = 0; time < 5; time += 1) {
      for (let round = 0; round < MAX_SILENT_PINGS; round += 1) {
        made.tick();
      }
      // With a word that it rested in between, and without one.
      if (time % 2 === 0) {
        host?.say({ type: 'idle' });
      }
      host?.say({ type: 'busy', id: 2 + time, origin: TIDES });
    }
    expect(host?.killed).toBe(false);
    for (let round = 0; round <= MAX_SILENT_PINGS; round += 1) {
      made.tick();
    }
    expect(host?.killed).toBe(true);
  });

  /** A question whether the host is there, and its answer with how far the engine has got. */
  const answered = (
    made: ReturnType<typeof setup>,
    host: FakeProcess | undefined,
    at: number,
  ): void => {
    expect(made.tick()).toBe(true);
    host?.say({ type: 'pong', progress: at });
  };

  it('takes a host for stuck whose engine gets no further for so many answers, and stops it', () => {
    const made = running();
    const [host] = made.hosts;
    host?.say({ type: 'busy', id: 1, origin: TIDES });
    // The first answer says where the engine stands. Then as many that say the same as there may be, less one.
    answered(made, host, 512);
    for (let round = 1; round < MAX_STALLED_PINGS; round += 1) {
      answered(made, host, 512);
      expect(host?.killed, `after ${round} answers that say the same`).toBe(false);
    }
    answered(made, host, 512);
    expect(host?.killed).toBe(true);
    expect(made.calls).toEqual(['up 0', 'down']);
    expect(made.supervisor.get()).toEqual({ kind: 'starting' });
    // Nobody asks a host that is gone.
    expect(made.tick()).toBe(false);

    // It counts as one death, though the process ends only now, and the next host is started as after any.
    host?.exit();
    expect(made.wait()).toBe(RESTART_DELAYS_MS[0]);
    expect(made.hosts).toHaveLength(2);
    made.hosts[1]?.exit();
    expect(made.wait()).toBe(RESTART_DELAYS_MS[1]);
  });

  it('holds the site to account that a host’s engine got stuck for', () => {
    const made = running();
    for (let stuck = 0; stuck < MAX_STRIKES; stuck += 1) {
      expect(made.supervisor.struck(TIDES)).toBe(false);
      const host = made.hosts.at(-1);
      host?.say({ type: 'ready' });
      host?.say({ type: 'busy', id: 1, origin: TIDES });
      for (let round = 0; round <= MAX_STALLED_PINGS; round += 1) {
        answered(made, host, 0);
      }
      expect(host?.killed).toBe(true);
      made.wait();
    }
    expect(made.supervisor.struck(TIDES)).toBe(true);
    expect(made.supervisor.struck('https://harbour.example')).toBe(false);
  });

  it('counts anew when the engine gets further, however little, and with each piece of work', () => {
    const made = running();
    const [host] = made.hosts;
    host?.say({ type: 'busy', id: 1, origin: TIDES });
    // One answer short of too many, again and again, each time a token further.
    for (let at = 1; at <= 3; at += 1) {
      for (let round = 0; round < MAX_STALLED_PINGS; round += 1) {
        answered(made, host, at);
      }
    }
    expect(host?.killed).toBe(false);
    // The same, with the engine where it was and the next piece of work begun: with a word that the host rested
    // in between, and without one.
    for (let time = 0; time < 4; time += 1) {
      if (time % 2 === 0) {
        host?.say({ type: 'idle' });
      }
      host?.say({ type: 'busy', id: 2 + time, origin: TIDES });
      for (let round = 0; round < MAX_STALLED_PINGS; round += 1) {
        answered(made, host, 3);
      }
    }
    expect(host?.killed).toBe(false);
    answered(made, host, 3);
    expect(host?.killed).toBe(true);
  });

  it('counts one answer for each question, however many the host gives', () => {
    const made = running();
    const [host] = made.hosts;
    host?.say({ type: 'busy', id: 1, origin: TIDES });
    // An answer nobody asked for is not where the count starts from either.
    host?.say({ type: 'pong', progress: 7 });
    for (let round = 0; round < MAX_STALLED_PINGS; round += 1) {
      answered(made, host, 7);
      host?.say({ type: 'pong', progress: 7 });
      host?.say({ type: 'pong', progress: 7 });
    }
    expect(host?.killed).toBe(false);
    answered(made, host, 7);
    expect(host?.killed).toBe(true);
  });

  it('takes a host that answers late for neither silent nor stuck', () => {
    const made = running();
    const [host] = made.hosts;
    host?.say({ type: 'busy', id: 1, origin: TIDES });
    // Every answer comes one question short of too late, and says that the engine got further.
    for (let at = 1; at <= MAX_STALLED_PINGS + 5; at += 1) {
      for (let round = 0; round < MAX_SILENT_PINGS; round += 1) {
        made.tick();
      }
      host?.say({ type: 'pong', progress: at });
    }
    expect(host?.killed).toBe(false);
  });

  it('asks at the pace it is given, and counts as it does at its own', () => {
    const made = running(150);
    const [host] = made.hosts;
    host?.say({ type: 'busy', id: 1, origin: TIDES });
    for (let round = 0; round <= MAX_SILENT_PINGS; round += 1) {
      expect(host?.killed).toBe(false);
      expect(made.tick()).toBe(true);
    }
    expect(host?.killed).toBe(true);
    // Every wait for an answer was the given one: none took the usual time.
    expect(made.timers.filter((timer) => timer.ms === 150)).toHaveLength(MAX_SILENT_PINGS + 1);
    expect(made.timers.filter((timer) => timer.ms === PING_EVERY_MS)).toEqual([]);
  });

  it('asks no host whether it is there that was stopped on purpose', () => {
    const made = running();
    made.hosts[0]?.say({ type: 'busy', id: 1, origin: TIDES });
    made.supervisor.want(false);
    expect(made.tick()).toBe(false);
    made.supervisor.want(true);
    made.hosts[1]?.say({ type: 'ready' });
    made.hosts[1]?.say({ type: 'busy', id: 1, origin: TIDES });
    made.supervisor.restart();
    expect(made.tick()).toBe(false);
    // And the host that came after it is not asked for the one before.
    expect(pings(made.hosts[2])).toBe(0);
  });

  it('listens to no host that it has let go of', () => {
    const made = running();
    const [old] = made.hosts;
    made.supervisor.restart();
    old?.say({ type: 'ask', id: 9, op: 'create', caller });
    old?.say({ type: 'engine', state: 'failed', problem: 'native' });
    expect(made.heard).toEqual([]);
    expect(made.supervisor.get()).toEqual({ kind: 'starting' });
    expect(made.hosts).toHaveLength(2);
  });

  it('calls off the start it was waiting for when the host is no longer wanted', () => {
    const made = running();
    made.hosts[0]?.exit();
    made.supervisor.want(false);
    expect(made.wait()).toBeUndefined();
    expect(made.hosts).toHaveLength(1);
    expect(made.supervisor.get()).toEqual({ kind: 'off' });
  });

  it('stops the host when the browser quits', () => {
    const made = running();
    made.supervisor.close();
    expect(made.hosts[0]?.killed).toBe(true);
    expect(made.supervisor.get()).toEqual({ kind: 'off' });
    made.supervisor.restart();
    expect(made.hosts).toHaveLength(1);
  });

  it('says `false` when a message cannot be sent to a host that just died', () => {
    const made = running();
    const [host] = made.hosts;
    if (host) {
      host.postMessage = () => {
        throw new Error('the pipe is closed');
      };
    }
    expect(made.supervisor.send({ type: 'unload' })).toBe(false);
  });
});

describe('loadLimitOf', () => {
  it('is the usual time unless a shorter one is asked for', () => {
    expect(loadLimitOf(undefined)).toBe(LOAD_LIMIT_MS);
    expect(loadLimitOf('500')).toBe(500);
    expect(loadLimitOf('000500')).toBe(500);
    expect(loadLimitOf(String(MIN_LOAD_LIMIT_MS))).toBe(MIN_LOAD_LIMIT_MS);
    expect(loadLimitOf(String(LOAD_LIMIT_MS))).toBe(LOAD_LIMIT_MS);
  });

  it('takes nothing that would let a load go on for longer, or that is no plain number', () => {
    for (const asked of [
      String(MIN_LOAD_LIMIT_MS - 1),
      String(LOAD_LIMIT_MS + 1),
      '0',
      '999999',
      '1000000',
      '',
      ' 500',
      '500 ',
      '500ms',
      '5e2',
      '500.0',
      '0x1f4',
      '-500',
      '+500',
      'Infinity',
      'NaN',
    ]) {
      expect(loadLimitOf(asked), JSON.stringify(asked)).toBe(LOAD_LIMIT_MS);
    }
  });
});

describe('the time a host may take for what it does for no site', () => {
  it('ends a host that does not say in time whether its engine runs, and counts it as one that died', () => {
    const made = setup();
    made.supervisor.want(true);
    const [host] = made.hosts;
    host?.say({ type: 'ready' });
    expect(made.limit(START_LIMIT_MS)).toBe(true);
    expect(host?.killed).toBe(true);
    expect(made.calls).toEqual(['up 0', 'down']);
    expect(made.supervisor.get()).toEqual({ kind: 'starting' });
    // One death, for no site: the next host is started as after any.
    host?.exit();
    expect(made.wait()).toBe(RESTART_DELAYS_MS[0]);
    expect(made.hosts).toHaveLength(2);
    expect(made.supervisor.struck(TIDES)).toBe(false);
    // The host that takes its place has its own time.
    expect(made.limit(START_LIMIT_MS)).toBe(true);
    expect(made.hosts[1]?.killed).toBe(true);
  });

  it('ends a host that never says a word, as it ends one that only says that it listens', () => {
    const made = setup();
    made.supervisor.want(true);
    expect(made.limit(START_LIMIT_MS)).toBe(true);
    expect(made.hosts[0]?.killed).toBe(true);
    // Nobody was told that it listened, so nobody is told that it is down.
    expect(made.calls).toEqual([]);
  });

  it('counts the start no longer once the host has said how its engine fares, or is gone', () => {
    const made = running();
    expect(made.limit(START_LIMIT_MS)).toBe(false);
    expect(made.hosts[0]?.killed).toBe(false);

    const failed = setup();
    failed.supervisor.want(true);
    failed.hosts[0]?.say({ type: 'engine', state: 'failed', problem: 'native' });
    expect(failed.limit(START_LIMIT_MS)).toBe(false);

    const died = setup();
    died.supervisor.want(true);
    died.hosts[0]?.exit();
    expect(died.limit(START_LIMIT_MS)).toBe(false);

    const unwanted = setup();
    unwanted.supervisor.want(true);
    unwanted.supervisor.want(false);
    expect(unwanted.limit(START_LIMIT_MS)).toBe(false);
  });

  it('takes a load that does not end in time for a load that failed: the host is stopped until the person asks', () => {
    const made = running();
    const [host] = made.hosts;
    host?.say({ type: 'phase', phase: 'load', done: false });
    expect(host?.killed).toBe(false);
    expect(made.limit(LOAD_LIMIT_MS)).toBe(true);
    expect(host?.killed).toBe(true);
    expect(made.calls).toEqual(['up 0', 'down']);
    expect(made.supervisor.get()).toEqual({ kind: 'stopped' });
    // No host is started for it by itself: it would set about the same file.
    host?.exit();
    expect(made.wait()).toBeUndefined();
    expect(made.hosts).toHaveLength(1);
    expect(made.supervisor.struck(TIDES)).toBe(false);
    made.supervisor.restart();
    expect(made.hosts).toHaveLength(2);
  });

  it('gives a load the time it is told to give', () => {
    const made = running(undefined, 400);
    made.hosts[0]?.say({ type: 'phase', phase: 'load', done: false });
    expect(made.limit(LOAD_LIMIT_MS)).toBe(false);
    expect(made.limit(400)).toBe(true);
    expect(made.supervisor.get()).toEqual({ kind: 'stopped' });
  });

  it('takes a host for hung that does not let go of a model in time, and starts another', () => {
    const made = running();
    const [host] = made.hosts;
    host?.say({ type: 'phase', phase: 'unload', done: false });
    expect(made.limit(UNLOAD_LIMIT_MS)).toBe(true);
    expect(host?.killed).toBe(true);
    expect(made.calls).toEqual(['up 0', 'down']);
    expect(made.supervisor.get()).toEqual({ kind: 'starting' });
    host?.exit();
    expect(made.wait()).toBe(RESTART_DELAYS_MS[0]);
    expect(made.hosts).toHaveLength(2);
    expect(made.supervisor.struck(TIDES)).toBe(false);
  });

  it('counts no longer once the host says that the engine is done', () => {
    const made = running();
    const [host] = made.hosts;
    for (const [phase, limit] of [
      ['load', LOAD_LIMIT_MS],
      ['unload', UNLOAD_LIMIT_MS],
    ] as const) {
      host?.say({ type: 'phase', phase, done: false });
      host?.say({ type: 'phase', phase, done: true });
      expect(made.limit(limit), phase).toBe(false);
    }
    expect(host?.killed).toBe(false);
    expect(made.supervisor.get()).toEqual({ kind: 'ready', device: 'metal' });
  });

  it('counts one thing at a time, whatever the host says meanwhile', () => {
    const made = running();
    const [host] = made.hosts;
    host?.say({ type: 'phase', phase: 'load', done: false });
    // Neither begins a count of its own, and the end of an unload is not the end of the load.
    host?.say({ type: 'phase', phase: 'load', done: false });
    host?.say({ type: 'phase', phase: 'unload', done: false });
    host?.say({ type: 'phase', phase: 'unload', done: true });
    expect(made.limit(UNLOAD_LIMIT_MS)).toBe(false);
    expect(made.limit(LOAD_LIMIT_MS)).toBe(true);
    expect(made.supervisor.get()).toEqual({ kind: 'stopped' });
  });

  it('counts nothing of a host that it has let go of', () => {
    const made = running();
    const [host] = made.hosts;
    host?.say({ type: 'phase', phase: 'load', done: false });
    made.supervisor.want(false);
    expect(made.limit(LOAD_LIMIT_MS)).toBe(false);
    // What it says afterwards begins no count either.
    host?.say({ type: 'phase', phase: 'unload', done: false });
    expect(made.limit(UNLOAD_LIMIT_MS)).toBe(false);
    expect(made.supervisor.get()).toEqual({ kind: 'off' });
  });

  it('hands on what the engine sets about and is done with, once the host listens', () => {
    const made = setup();
    made.supervisor.want(true);
    const [host] = made.hosts;
    host?.say({ type: 'phase', phase: 'unload', done: true });
    expect(made.heard).toEqual([]);
    host?.say({ type: 'ready' });
    host?.say({ type: 'phase', phase: 'unload', done: false });
    host?.say({ type: 'phase', phase: 'unload', done: true });
    expect(made.heard).toEqual([
      { type: 'phase', phase: 'unload', done: false },
      { type: 'phase', phase: 'unload', done: true },
    ]);
  });
});

describe('the hosts that were stopped and have not ended', () => {
  it('are none while no host was stopped, also when one died by itself', async () => {
    const made = running();
    expect(await isOver(made.supervisor.gone())).toBe(true);
    made.hosts[0]?.exit();
    expect(await isOver(made.supervisor.gone())).toBe(true);
  });

  it('are waited for until the last of them has ended', async () => {
    const made = running();
    made.supervisor.restart();
    made.hosts[1]?.say({ type: 'ready' });
    made.supervisor.restart();
    const gone = made.supervisor.gone();
    expect(await isOver(gone)).toBe(false);
    made.hosts[0]?.exit(0);
    expect(await isOver(gone)).toBe(false);
    // The host that runs is nobody's to wait for.
    made.hosts[1]?.exit(0);
    expect(await isOver(gone)).toBe(true);
    expect(made.hosts[2]?.killed).toBe(false);
    expect(await isOver(made.supervisor.gone())).toBe(true);
  });

  it('count a host from before anybody hears that it is down, stopped on purpose or taken for hung', async () => {
    for (const how of ['stopped', 'hung'] as const) {
      const hosts: FakeProcess[] = [];
      const timers: Timer[] = [];
      let atDown: Promise<void> | null = null;
      const supervisor: HostSupervisor = createHostSupervisor({
        fork: () => {
          const process = fakeProcess();
          hosts.push(process);
          return process;
        },
        now: () => 0,
        after: (ms, then) => {
          const timer: Timer = { ms, then, off: false };
          timers.push(timer);
          return () => {
            timer.off = true;
          };
        },
        up: () => undefined,
        down: () => {
          atDown = supervisor.gone();
        },
        heard: () => undefined,
      });
      supervisor.want(true);
      hosts[0]?.say({ type: 'ready' });
      if (how === 'stopped') {
        supervisor.want(false);
      } else {
        timers.find((each) => each.ms === START_LIMIT_MS)?.then();
      }
      expect(hosts[0]?.killed, how).toBe(true);
      const gone: Promise<void> = atDown ?? Promise.reject(new Error('nobody was told'));
      expect(await isOver(gone), how).toBe(false);
      hosts[0]?.exit(0);
      expect(await isOver(gone), how).toBe(true);
    }
  });

  it('do not count a host that could not be told to end: it was gone already', async () => {
    for (const kill of [
      (): boolean => false,
      (): boolean => {
        throw new Error('no such process');
      },
    ]) {
      const made = running();
      const [host] = made.hosts;
      if (host) {
        host.kill = kill;
      }
      made.supervisor.want(false);
      expect(await isOver(made.supervisor.gone())).toBe(true);
    }
  });
});
