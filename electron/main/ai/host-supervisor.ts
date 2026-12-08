/**
 * Keeps the AI host running while it is wanted, and knows how it fares.
 *
 * The host is the one process that runs native code over text that pages send, outside Chromium's sandbox. So
 * the main process believes nothing it says until it has looked (`isFromHost`), expects it to die, and keeps
 * count when it does: it is started again after a wait that grows, left alone once it has died too often, and
 * the site it was working for is remembered, so that a page that kills the host cannot do so for ever.
 *
 * Pure: the process is a plain shape that Electron's `UtilityProcess` fits, and the clock is handed in.
 */
import { isFromHost, type FromHost, type FromMain } from '../../ai-host/protocol';
import { createStore, type Store } from '../store';
import { MAX_STRIKES, RESTART_WINDOW_MS, restartDelay } from './ai-policy';

/** The host process, as far as the supervisor uses it. */
export interface HostProcess {
  postMessage(message: FromMain): void;
  on(event: 'message', listener: (message: unknown) => void): unknown;
  on(event: 'exit', listener: (code: number) => void): unknown;
  kill(): boolean;
}

/**
 * How the host is doing:
 * - `off`: it is not wanted, and not running.
 * - `starting`: it was started, or will be in a moment, and has not said yet whether its engine runs.
 * - `ready`: its engine runs. `device`: what the engine computes on.
 * - `stopped`: it died too often, or could not load the model. It is left alone until the person asks.
 * - `unusable`: its engine cannot run on this computer.
 */
export type HostState =
  | { readonly kind: 'off' | 'starting' | 'stopped' | 'unusable' }
  | { readonly kind: 'ready'; readonly device: string };

/** What the host says that is for others than the supervisor. */
export type HostRequest = Extract<FromHost, { readonly type: 'ask' | 'cancel' | 'selftest' }>;

/** `P`: the process as whoever starts it knows it (Electron's `UtilityProcess`). */
export interface SupervisorDeps<P extends HostProcess = HostProcess> {
  /** Starts the host process. A start that throws counts as a host that died at once. */
  readonly fork: () => P;
  readonly now: () => number;
  /** Calls `then` once, `ms` from now. Returns a function that calls it off. */
  readonly after: (ms: number, then: () => void) => () => void;
  /** A host has said that it listens: pages may be sent to it, and it may be told which model to use. */
  readonly up: (process: P) => void;
  /** That host is gone, or about to be stopped: no page may be sent to it, and what it had asked is void. */
  readonly down: () => void;
  /** A question of the host's, the taking back of one, or the outcome of a test main asked for. */
  readonly heard: (message: HostRequest) => void;
}

export interface HostSupervisor extends Store<HostState> {
  /** Whether the host should run. Wanting it again after it stopped tries anew. */
  want(running: boolean): void;
  /** Starts the host afresh, when it is wanted: the person asked after it had stopped. */
  restart(): void;
  /** Sends the host a message. `false` when no host listens. */
  send(message: FromMain): boolean;
  /** Whether the host died too often while it worked for this site. */
  struck(origin: string): boolean;
  /** The browser is quitting. */
  close(): void;
}

// One object for each state without parts, so that saying the same state twice tells nobody.
const OFF: HostState = { kind: 'off' };
const STARTING: HostState = { kind: 'starting' };
const STOPPED: HostState = { kind: 'stopped' };
const UNUSABLE: HostState = { kind: 'unusable' };

export function createHostSupervisor<P extends HostProcess = HostProcess>(
  deps: SupervisorDeps<P>,
): HostSupervisor {
  const store = createStore<HostState>(OFF);
  let wanted = false;
  let running: P | null = null;
  /** The running host has said that it listens. */
  let listening = false;
  /** When the host died by itself, lately. */
  let deaths: readonly number[] = [];
  /** The site the host says its engine is working for. */
  let workingFor: string | null = null;
  /** How often the host died while it worked for a site. */
  const strikes = new Map<string, number>();
  let callOffStart = (): void => undefined;

  /** Lets go of the host that runs, if one does. Nothing it says or does after this is looked at. */
  function release(): P | null {
    const process = running;
    const wasListening = listening;
    running = null;
    listening = false;
    workingFor = null;
    if (process && wasListening) {
      deps.down();
    }
    return process;
  }

  function stop(): void {
    callOffStart();
    const process = release();
    try {
      process?.kill();
    } catch {
      // It was gone already.
    }
  }

  /** Stops the host and leaves it stopped, whatever is wanted, until `restart` or `want`. */
  function halt(kind: 'stopped' | 'unusable'): void {
    stop();
    store.set(kind === 'stopped' ? STOPPED : UNUSABLE);
  }

  function died(): void {
    const origin = workingFor;
    release();
    if (origin !== null) {
      strikes.set(origin, (strikes.get(origin) ?? 0) + 1);
    }
    if (!wanted) {
      store.set(OFF);
      return;
    }
    const now = deps.now();
    deaths = [...deaths.filter((at) => now - at < RESTART_WINDOW_MS), now];
    const delay = restartDelay(deaths, now);
    if (delay === null) {
      store.set(STOPPED);
      return;
    }
    store.set(STARTING);
    callOffStart = deps.after(delay, start);
  }

  function heard(process: P, message: unknown): void {
    if (!isFromHost(message)) {
      return;
    }
    switch (message.type) {
      case 'ready':
        if (!listening) {
          listening = true;
          deps.up(process);
        }
        break;
      case 'engine':
        if (message.state === 'ready') {
          store.set({ kind: 'ready', device: message.device });
        } else {
          // Its own code cannot run here at all, or the model's file cannot be loaded.
          halt(message.problem === 'native' ? 'unusable' : 'stopped');
        }
        break;
      case 'busy':
        workingFor = message.origin;
        break;
      case 'idle':
        workingFor = null;
        break;
      case 'ask':
      case 'cancel':
      case 'selftest':
        if (listening) {
          deps.heard(message);
        }
        break;
    }
  }

  function start(): void {
    callOffStart();
    if (running || !wanted) {
      return;
    }
    store.set(STARTING);
    let process: P;
    try {
      process = deps.fork();
    } catch {
      died();
      return;
    }
    running = process;
    // A host that was let go of may still speak and will still exit: neither is this one's business.
    process.on('message', (message) => {
      if (running === process) {
        heard(process, message);
      }
    });
    process.on('exit', () => {
      if (running === process) {
        died();
      }
    });
  }

  return {
    get: store.get,
    subscribe: store.subscribe,

    want(next) {
      if (wanted === next) {
        return;
      }
      wanted = next;
      if (next) {
        deaths = [];
        start();
      } else {
        stop();
        store.set(OFF);
      }
    },

    restart() {
      if (!wanted) {
        return;
      }
      stop();
      deaths = [];
      start();
    },

    send(message) {
      if (!running || !listening) {
        return false;
      }
      try {
        running.postMessage(message);
        return true;
      } catch {
        // It died between its last word and this one.
        return false;
      }
    },

    struck: (origin) => (strikes.get(origin) ?? 0) >= MAX_STRIKES,

    close() {
      wanted = false;
      stop();
      store.set(OFF);
    },
  };
}
