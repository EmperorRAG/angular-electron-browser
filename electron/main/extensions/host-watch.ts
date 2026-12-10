/**
 * One extension's hosts across their lives (plan A.2, A.4): its status, a host started at the first event and
 * started again after a death (1, 5 and 30 seconds within ten minutes, `restartDelay`), stopped after the
 * fourth, broken for the run after a breach. Pure.
 *
 * - `off` until `turnOn`; then `idle`, and the first event makes a client (`starting`, `running` at its `ready`).
 * - A client that ends `idle` leaves the watch `idle`. One that is `gone` is a death: `waiting` while the delay
 *   runs (an event then is `busy`; the first after it starts another client), or `stopped` with the deaths of the
 *   window. One that broke the protocol leaves it `broken` for the run: nothing but the person's "Start again"
 *   (`restart`) brings it back, and turning the extension off and on again does not, nor cuts a delay short.
 * - A grant that changes (`regrant`) ends the client without a death; the next event starts one with the new grant.
 * - A hold outlives its client: each new client is held while it lasts. A hold starts no client by itself.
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

export function createHostWatch(deps: HostWatchDeps): HostWatch {
  const { timers } = deps;
  const status = createStore<ExtensionStatus>({ kind: 'off' });
  let life: Life | null = null;
  let closed = false;
  /** When the host died, within the window, oldest first. */
  let deaths: number[] = [];
  /** While `waiting`: when the next event may start a client. */
  let waitUntil = 0;
  /** Broken for the run, kept while the extension is off, until `restart`. */
  let broken: ExtensionBreach | null = null;
  /** Stopped after too many deaths, kept while the extension is off, until `restart`. */
  let stopped = false;
  const holds = new Set<Hold>();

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
    if (delay === null) {
      stopped = true;
      status.set({ kind: 'stopped', deaths: deaths.length });
      return;
    }
    waitUntil = now + delay;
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
        return;
      case 'off':
        status.set({ kind: 'off' });
        return;
      case 'broken':
        broken = end.why;
        status.set({ kind: 'broken', why: end.why });
        return;
      case 'gone':
        died();
        return;
    }
  }

  /** A new client, `starting`; null when it ended as it was made. */
  function start(): HostClient | null {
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
        // Off and on again does not cut a death's delay short.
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
      letGo();
    },
  };
}
