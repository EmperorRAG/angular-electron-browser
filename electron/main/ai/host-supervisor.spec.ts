import { describe, expect, it } from 'vitest';
import type { FromMain } from '../../ai-host/protocol';
import { MAX_STRIKES, RESTART_DELAYS_MS, RESTART_WINDOW_MS } from './ai-policy';
import {
  createHostSupervisor,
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

function setup(): {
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
    up: (process) => calls.push(`up ${hosts.findIndex((host) => host === process)}`),
    down: () => calls.push('down'),
    heard: (message) => heard.push(message),
  });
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
      const timer = timers.findLast((each) => !each.off);
      if (timer) {
        timer.off = true;
        timer.then();
      }
      return timer?.ms;
    },
  };
}

/** A supervisor whose host runs and has said that its engine does. */
function running(): ReturnType<typeof setup> {
  const made = setup();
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
    hosts[0]?.say({ type: 'selftest', ok: true });
    expect(heard).toEqual([ask, { type: 'cancel', id: 1 }, { type: 'selftest', ok: true }]);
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
      { type: 'busy', origin: '' },
      { type: 'ready', extra: 1 },
      { type: 'answer', id: 1, allowed: true },
    ];
    for (const each of wrong) {
      expect(() => hosts[0]?.say(each), JSON.stringify(each)).not.toThrow();
    }
    expect(heard).toEqual([]);
    expect(calls).toEqual(['up 0']);
    expect(supervisor.get()).toEqual({ kind: 'ready', device: 'metal' });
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
      host?.say({ type: 'busy', origin: TIDES });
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
    made.hosts[0]?.say({ type: 'busy', origin: TIDES });
    made.hosts[0]?.say({ type: 'idle' });
    made.hosts[0]?.exit();
    made.wait();
    made.hosts[1]?.say({ type: 'ready' });
    made.hosts[1]?.exit();
    expect(made.supervisor.struck(TIDES)).toBe(false);
  });

  it('blames no site when the host was stopped on purpose', () => {
    const made = running();
    made.hosts[0]?.say({ type: 'busy', origin: TIDES });
    made.supervisor.want(false);
    made.hosts[0]?.exit();
    made.supervisor.want(true);
    made.hosts[1]?.say({ type: 'ready' });
    made.hosts[1]?.say({ type: 'busy', origin: TIDES });
    made.supervisor.restart();
    made.hosts[1]?.exit();
    expect(made.supervisor.struck(TIDES)).toBe(false);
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
