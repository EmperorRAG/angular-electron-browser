/**
 * One extension's hosts across their lives (plan A.2, A.4): its status, a host started at the first event and
 * started again after a death (1, 5 and 30 seconds within ten minutes, `restartDelay`), stopped after the
 * fourth, broken for the run after a breach. The extensions service (`extensions.ts`) keeps one for each
 * extension, and holds no rule of this kind itself. Pure.
 *
 * - `off` until `turnOn`; then `idle`, and the first event makes a client (`starting`, `running` at its `ready`).
 * - A client that ends `idle` leaves the watch `idle`. One that is `gone` is a death: `waiting` while the delay
 *   runs (an event then is `busy`), `idle` again once it has passed (a timer, so that the status says so; an
 *   event that comes before the timer, at or after the delay's end, starts another client all the same), or
 *   `stopped` with the deaths of the window. One that broke the protocol leaves it `broken` for the run: nothing
 *   but the person's "Start again" (`restart`) brings it back, and turning the extension off and on again does
 *   not, nor cuts a delay short.
 * - A grant that changes (`regrant`) ends the client without a death; the next event starts one with the new grant.
 * - A hold outlives its client: each new client is held while it lasts. A hold starts no client by itself.
 * - `close` (quit) ends the client and the delay's timer: what was starting, running or waiting is `idle`, and
 *   nothing changes after it.
 */
import type { ExtensionBreach, ExtensionStatus } from '@oriel/contract';
import { RESTART_WINDOW_MS, restartDelay } from '../ai/ai-policy';
import type { Timers } from '../ipc/throttle';
import { createStore, type Store } from '../store';
import type { EventName, HostClient, HostEnd, JsonValue } from './types';

export interface HostWatchDeps {
  readonly timers: Timers;
  /** Makes a client for a new host, which calls `ready` once and `ended` once. */
  client(hooks: { ready(): void; ended(end: HostEnd): void }): HostClient;
  /**
   * A client ended by itself (idle, gone, broken), after the status has changed. Never called for a client the
   * watch let go of (`turnOff`, `regrant`, `close`): whoever asked for that end knows of it already.
   */
  ended?(end: HostEnd): void;
}

export interface HostWatch extends Store<ExtensionStatus> {
  deliver(name: EventName, data: JsonValue): 'sent' | 'busy' | 'off';
  hold(): () => void;
  turnOn(): void;
  turnOff(): void;
  /** A grant changed: the host ends, and the next event starts one with the new grant. Not a death. */
  regrant(): void;
  /** The person's "Start again", from `stopped` or `broken` alone. */
  restart(): void;
  close(): void;
}

/** One client's life, from the moment it is asked for until it ends or the watch lets go of it. */
interface Life {
  /** Null until `deps.client` returns it. */
  client: HostClient | null;
}

/** A hold of the watch's, and the hold it has on the client of now, if any. */
interface Hold {
  release: (() => void) | null;
}

/** The timer that ends a death's delay; compared by identity, so that an older one never ends a newer delay. */
interface Wait {
  readonly handle: unknown;
}

export function createHostWatch(deps: HostWatchDeps): HostWatch {
  const { timers } = deps;
  const status = createStore<ExtensionStatus>({ kind: 'off' });
  let life: Life | null = null;
  let closed = false;
  /** When the host died, within the window, oldest first. */
  let deaths: number[] = [];
  /** While `waiting`: when the next event may start a client. */
  let waitUntil = 0;
  /** The timer that turns `waiting` into `idle` at `waitUntil`; kept while the extension is off. */
  let wait: Wait | null = null;
  /** Broken for the run, kept while the extension is off, until `restart`. */
  let broken: ExtensionBreach | null = null;
  /** Stopped after too many deaths, kept while the extension is off, until `restart`. */
  let stopped = false;
  const holds = new Set<Hold>();

  function clearWait(): void {
    if (wait !== null) {
      timers.clearTimeout(wait.handle);
    }
    wait = null;
  }

  /** Lets go of the client of now: it is ended, and what it says as it ends is no longer heard. */
  function letGo(): void {
    const current = life;
    life = null;
    for (const hold of holds) {
      hold.release = null;
    }
    if (current?.client) {
      try {
        current.client.end();
      } catch {
        // Its own fault; it is let go all the same.
      }
    }
  }

  function died(): void {
    const now = timers.now();
    deaths = [...deaths.filter((at) => now - at < RESTART_WINDOW_MS), now];
    const delay = restartDelay(deaths, now);
    clearWait();
    if (delay === null) {
      stopped = true;
      status.set({ kind: 'stopped', deaths: deaths.length });
      return;
    }
    waitUntil = now + delay;
    const timer: Wait = {
      handle: timers.setTimeout(() => {
        if (wait !== timer) {
          return;
        }
        wait = null;
        // Off meanwhile: `turnOn` reads `waitUntil` for itself.
        if (status.get().kind === 'waiting') {
          status.set({ kind: 'idle' });
        }
      }, delay),
    };
    wait = timer;
    status.set({ kind: 'waiting' });
  }

  function ended(of: Life, end: HostEnd): void {
    if (life !== of) {
      return;
    }
    life = null;
    for (const hold of holds) {
      hold.release = null;
    }
    switch (end.kind) {
      case 'idle':
        status.set({ kind: 'idle' });
        break;
      case 'off':
        status.set({ kind: 'off' });
        break;
      case 'broken':
        broken = end.why;
        status.set({ kind: 'broken', why: end.why });
        break;
      case 'gone':
        died();
        break;
    }
    deps.ended?.(end);
  }

  /** A new client, `starting`; null when it ended as it was made. */
  function start(): HostClient | null {
    clearWait();
    const current: Life = { client: null };
    life = current;
    status.set({ kind: 'starting' });
    let client: HostClient;
    try {
      client = deps.client({
        ready: () => {
          if (life === current) {
            status.set({ kind: 'running' });
          }
        },
        ended: (end) => {
          ended(current, end);
        },
      });
    } catch {
      ended(current, { kind: 'gone' });
      return null;
    }
    current.client = client;
    if (life !== current) {
      return null;
    }
    for (const hold of holds) {
      hold.release = client.hold();
    }
    return client;
  }

  return {
    get: status.get,
    subscribe: status.subscribe,
    deliver(name, data) {
      if (closed) {
        return 'off';
      }
      let client: HostClient | null;
      switch (status.get().kind) {
        case 'off':
        case 'stopped':
        case 'broken':
        // Part C's: the service's own word for a copy not as pinned. The watch never says it, and starts nothing.
        case 'damaged':
          return 'off';
        case 'waiting':
          if (timers.now() < waitUntil) {
            return 'busy';
          }
          client = start();
          break;
        case 'idle':
          client = start();
          break;
        case 'starting':
        case 'running':
          client = life?.client ?? null;
          break;
      }
      return client === null ? 'busy' : client.event(name, data);
    },
    hold() {
      if (closed) {
        return () => undefined;
      }
      const hold: Hold = { release: life?.client ? life.client.hold() : null };
      holds.add(hold);
      let released = false;
      return () => {
        if (released) {
          return;
        }
        released = true;
        holds.delete(hold);
        hold.release?.();
        hold.release = null;
      };
    },
    turnOn() {
      if (closed || status.get().kind !== 'off') {
        return;
      }
      if (broken !== null) {
        status.set({ kind: 'broken', why: broken });
      } else if (stopped) {
        status.set({ kind: 'stopped', deaths: deaths.length });
      } else if (timers.now() < waitUntil) {
        // Off and on again does not cut a death's delay short; its timer still ends it.
        status.set({ kind: 'waiting' });
      } else {
        status.set({ kind: 'idle' });
      }
    },
    turnOff() {
      if (closed) {
        return;
      }
      letGo();
      status.set({ kind: 'off' });
    },
    regrant() {
      if (closed || life === null) {
        return;
      }
      letGo();
      status.set({ kind: 'idle' });
    },
    restart() {
      const kind = status.get().kind;
      if (closed || (kind !== 'stopped' && kind !== 'broken')) {
        return;
      }
      clearWait();
      deaths = [];
      waitUntil = 0;
      broken = null;
      stopped = false;
      status.set({ kind: 'idle' });
    },
    close() {
      if (closed) {
        return;
      }
      closed = true;
      clearWait();
      letGo();
      const kind = status.get().kind;
      if (kind === 'starting' || kind === 'running' || kind === 'waiting') {
        status.set({ kind: 'idle' });
      }
    },
  };
}
