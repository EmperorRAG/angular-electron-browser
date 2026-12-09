/**
 * Keeps the AI host running while it is wanted, and knows how it fares.
 *
 * The host is the one process that runs native code over text that pages send, outside Chromium's sandbox. So
 * the main process believes nothing it says until it has looked (`isFromHost`), expects it to die, and keeps
 * count when it does: it is started again after a wait that grows, left alone once it has died too often, and
 * the site it was working for is remembered, so that a page that kills the host cannot do so for ever.
 *
 * The host says whose text its engine is about to read and waits for this module's word before it reads any:
 * when it then dies of the text, the site is known. While it works for a site it is asked every few seconds
 * whether it is there, and how far its engine has got. A host that stops answering no longer reads its
 * messages. One that answers, and whose engine gets no further for minutes, is stuck in the engine's native
 * code, which runs beside the thread that answers. Either is stopped, and counted as a host that died for that
 * site: it would otherwise keep every other site waiting for good.
 *
 * Three things the host does for no site, and nobody asks it meanwhile whether it is there: it starts its
 * engine, the engine reads a model's file into memory, and it lets go of one. Each has a time to be done in. A
 * host that takes longer to start, or to let go of a model, is stopped and counted as one that died, for no
 * site. A load that takes longer is a load that failed: the host is stopped and left alone until the person
 * asks, since one started anew would only set about the same file again.
 *
 * A host that is stopped may take a moment to end, and until it has it may have a model's file open: `gone`
 * says when the last of them has ended.
 *
 * Pure: the process is a plain shape that Electron's `UtilityProcess` fits, and the clock is handed in.
 */
import { isFromHost, type EnginePhase, type FromHost, type FromMain } from '../../ai-host/protocol';
import { createStore, type Store } from '../store';
import { MAX_STRIKES, RESTART_WINDOW_MS, restartDelay } from './ai-policy';

/** How often a host that works for a site is asked whether it is there. */
export const PING_EVERY_MS = 10_000;
/** The shortest time between two such questions that a test may ask for. */
export const MIN_PING_EVERY_MS = 50;
/**
 * How many times in a row it may leave that unanswered before it is taken for hung. More than one, so that a
 * computer that slept through a question, or was slow for a moment, loses no host for it.
 */
export const MAX_SILENT_PINGS = 3;
/**
 * How many times in a row it may answer that its engine has got no further before the engine is taken for
 * stuck: ten minutes. An engine reads a conversation a few hundred tokens at a time and writes it one by one,
 * so a slow computer still gets further in far less; one that does not is answering nobody.
 */
export const MAX_STALLED_PINGS = 60;

/**
 * How long a host may take from its start until it has said whether its engine runs. Only the engine's own
 * code is loaded then, and no model: that takes a second or two.
 */
export const START_LIMIT_MS = 3 * 60_000;
/**
 * How long the engine may take to read a model's file into memory. The largest file Oriel offers is read in
 * seconds from a disk of today, and in a few minutes from the slowest that could hold it.
 */
export const LOAD_LIMIT_MS = 10 * 60_000;
/** How long the engine may take to let go of a model. */
export const UNLOAD_LIMIT_MS = 60_000;
/** The shortest time for a load that a test may ask for. */
export const MIN_LOAD_LIMIT_MS = 250;

/**
 * The time a load may take that the end-to-end tests ask for, so that they need not wait ten minutes for a
 * load that never ends. Only an unpackaged Oriel reads it (`app/services.ts`). It is a whole number of
 * milliseconds and never more than the usual time: it can make the limit tighter, never slacker. Anything else
 * is the usual time.
 */
export function loadLimitOf(asked: string | undefined): number {
  const ms = asked !== undefined && /^\d{1,6}$/.test(asked) ? Number(asked) : LOAD_LIMIT_MS;
  return ms >= MIN_LOAD_LIMIT_MS && ms <= LOAD_LIMIT_MS ? ms : LOAD_LIMIT_MS;
}

/**
 * The time between two questions to a working host that the end-to-end tests ask for, so that they need not
 * wait minutes for a host to be taken for hung. Only an unpackaged Oriel reads it (`app/services.ts`). It is a
 * whole number of milliseconds and never more than the usual time: it can make the watch quicker, never
 * slacker. Anything else is the usual time.
 */
export function pingEveryOf(asked: string | undefined): number {
  const ms = asked !== undefined && /^\d{1,5}$/.test(asked) ? Number(asked) : PING_EVERY_MS;
  return ms >= MIN_PING_EVERY_MS && ms <= PING_EVERY_MS ? ms : PING_EVERY_MS;
}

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

/**
 * What the host says that is for others than the supervisor. Of `phase` the supervisor counts the time, and
 * whoever keeps a model's file needs to know when the engine has let go of it. `done` and `failed` answer the
 * checks main gave the host (`checks.ts`).
 */
export type HostRequest = Extract<
  FromHost,
  { readonly type: 'ask' | 'cancel' | 'load' | 'warmed' | 'phase' | 'done' | 'failed' }
>;

/** `P`: the process as whoever starts it knows it (Electron's `UtilityProcess`). */
export interface SupervisorDeps<P extends HostProcess = HostProcess> {
  /** Starts the host process. A start that throws counts as a host that died at once. */
  readonly fork: () => P;
  readonly now: () => number;
  /** Calls `then` once, `ms` from now. Returns a function that calls it off. */
  readonly after: (ms: number, then: () => void) => () => void;
  /** The time between two questions to a host that works for a site. Left out: `PING_EVERY_MS`. */
  readonly pingEveryMs?: number;
  /** The time a load may take. Left out: `LOAD_LIMIT_MS`. */
  readonly loadLimitMs?: number;
  /** A host has said that it listens: pages may be sent to it, and it may be told which model to use. */
  readonly up: (process: P) => void;
  /** That host is gone, or about to be stopped: no page may be sent to it, and what it had asked is void. */
  readonly down: () => void;
  /**
   * A question of the host's that is not this module's to answer, the taking back of one, or the host's answer
   * to something this module did not ask.
   */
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
  /**
   * Resolves once every host that was stopped has ended: none of them has a model's file open any more. At
   * once when there is none. It says nothing of the host that runs.
   */
  gone(): Promise<void>;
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
  const pingEvery = deps.pingEveryMs ?? PING_EVERY_MS;
  const loadLimit = deps.loadLimitMs ?? LOAD_LIMIT_MS;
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
  /** The host was asked whether it is there, and has not answered yet. */
  let pinged = false;
  /** How many such questions in a row it has left unanswered. */
  let silent = 0;
  /** How far the host last said its engine had got. `null`: it has not said since it took up this work. */
  let reached: number | null = null;
  /** How many answers in a row have said that the engine got no further. */
  let stalled = 0;
  let callOffPing = (): void => undefined;
  /** Calls off the wait for the host's first word of its engine. */
  let callOffStarting = (): void => undefined;
  /** What the engine has set about and not finished, as the host says. Its time is counted. */
  let phase: EnginePhase | null = null;
  let callOffPhase = (): void => undefined;
  /** The hosts that were stopped and have not ended yet. */
  const leaving = new Set<P>();
  /** Who waits for the last of them to end. */
  let waiting: (() => void)[] = [];

  /** The host has said how its engine fares, or is gone: its start is not timed any more. */
  function untimeStart(): void {
    callOffStarting();
    callOffStarting = (): void => undefined;
  }

  /** The engine is done with what it had set about, or the host is gone: nothing of it is timed any more. */
  function untimePhase(): void {
    callOffPhase();
    callOffPhase = (): void => undefined;
    phase = null;
  }

  /** The host works for nobody, or is gone: nobody asks whether it is there. */
  function unwatch(): void {
    callOffPing();
    callOffPing = (): void => undefined;
    pinged = false;
    silent = 0;
    // The first answer of the next piece of work says where the engine stands, and the count starts from it.
    reached = null;
  }

  /**
   * Lets go of the host that runs, if one does. Nothing it says or does after this is looked at. `alive`: it
   * has not ended and is about to be made to (`end`). It counts as leaving before anybody hears that it is
   * down: whoever asks `gone` at that word is told of this host too.
   */
  function release(alive: boolean): P | null {
    const process = running;
    const wasListening = listening;
    running = null;
    listening = false;
    workingFor = null;
    unwatch();
    untimeStart();
    untimePhase();
    if (process && alive) {
      leaving.add(process);
    }
    if (process && wasListening) {
      deps.down();
    }
    return process;
  }

  /** A host that was stopped has ended, or was gone already: nobody waits for it any more. */
  function ended(process: P): void {
    if (leaving.delete(process) && leaving.size === 0) {
      const all = waiting;
      waiting = [];
      for (const resolve of all) {
        resolve();
      }
    }
  }

  /** Ends a host that was let go of. Until it has ended, it may have a model's file open. */
  function end(process: P): void {
    leaving.add(process);
    let told = false;
    try {
      told = process.kill();
    } catch {
      // It was gone already.
    }
    if (!told) {
      ended(process);
    }
  }

  function stop(): void {
    callOffStart();
    const process = release(true);
    if (process) {
      end(process);
    }
  }

  /** Stops the host and leaves it stopped, whatever is wanted, until `restart` or `want`. */
  function halt(kind: 'stopped' | 'unusable'): void {
    stop();
    store.set(kind === 'stopped' ? STOPPED : UNUSABLE);
  }

  /** The host that ran is no more, or (`alive`) is taken for hung and ended next. */
  function died(alive = false): void {
    const origin = workingFor;
    release(alive);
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

  /** Says a word to a host, whether or not it still takes one. */
  function tell(process: P, message: FromMain): void {
    try {
      process.postMessage(message);
    } catch {
      // It died between its last word and this one.
    }
  }

  /** The host is taken for hung: it is stopped, and counted as one that died for the site it worked for. */
  function hung(process: P): void {
    died(true);
    end(process);
  }

  /**
   * Counts the time of what the engine sets about, until the host says that it is done. The host does one
   * such thing at a time: whatever it says meanwhile, a count that runs is not begun anew.
   */
  function time(process: P, what: EnginePhase, done: boolean): void {
    if (done) {
      if (phase === what) {
        untimePhase();
      }
      return;
    }
    if (phase !== null) {
      return;
    }
    phase = what;
    callOffPhase = deps.after(what === 'load' ? loadLimit : UNLOAD_LIMIT_MS, () => {
      if (running !== process) {
        return;
      }
      if (what === 'load') {
        // A load that does not end is a load that failed: a host started anew would read the same file again.
        halt('stopped');
      } else {
        hung(process);
      }
    });
  }

  /**
   * Asks the host that works for a site whether it is there, again and again until it rests. One that has left
   * too many of these in a row unanswered does not read its messages any more, and is taken for hung.
   */
  function watch(process: P): void {
    unwatch();
    const round = (): void => {
      if (running !== process) {
        return;
      }
      if (pinged) {
        silent += 1;
        if (silent >= MAX_SILENT_PINGS) {
          hung(process);
          return;
        }
      }
      pinged = true;
      tell(process, { type: 'ping' });
      callOffPing = deps.after(pingEvery, round);
    };
    callOffPing = deps.after(pingEvery, round);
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
        untimeStart();
        if (message.state === 'ready') {
          store.set({ kind: 'ready', device: message.device });
        } else {
          // Its own code cannot run here at all, or the model's file cannot be loaded.
          halt(message.problem === 'native' ? 'unusable' : 'stopped');
        }
        break;
      case 'busy':
        workingFor = message.origin;
        watch(process);
        // The host waits for this before its engine reads the site's text.
        tell(process, { type: 'answer', id: message.id, allowed: true });
        break;
      case 'idle':
        workingFor = null;
        unwatch();
        break;
      case 'pong':
        if (!pinged) {
          // Nobody asked: a second answer to one question says nothing new.
          break;
        }
        pinged = false;
        silent = 0;
        if (message.progress !== reached) {
          reached = message.progress;
          stalled = 0;
          break;
        }
        // It reads its messages, and its engine is where it was at the question before.
        stalled += 1;
        if (stalled >= MAX_STALLED_PINGS) {
          hung(process);
        }
        break;
      case 'phase':
        time(process, message.phase, message.done);
        if (listening) {
          deps.heard(message);
        }
        break;
      case 'ask':
      case 'cancel':
      case 'load':
      case 'warmed':
      case 'done':
      case 'failed':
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
      ended(process);
      if (running === process) {
        died();
      }
    });
    callOffStarting = deps.after(START_LIMIT_MS, () => {
      if (running === process) {
        hung(process);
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

    gone: () =>
      leaving.size === 0
        ? Promise.resolve()
        : new Promise<void>((resolve) => {
            waiting.push(resolve);
          }),

    close() {
      wanted = false;
      stop();
      store.set(OFF);
    },
  };
}
