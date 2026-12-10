/**
 * One extension's hosts across their lives (plan A.2, A.4): its status, a host started at the first event and
 * started again after a death (1, 5 and 30 seconds within ten minutes, `restartDelay`), stopped after the
 * fourth, broken for the run after a breach. Pure.
 *
 * Lead commit: the signature, and a watch that is always off. P3 writes it.
 */
import type { ExtensionStatus } from '@oriel/contract';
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

export function createHostWatch(deps: HostWatchDeps): HostWatch {
  void deps;
  const status = createStore<ExtensionStatus>({ kind: 'off' });
  return {
    get: status.get,
    subscribe: status.subscribe,
    deliver: () => 'off',
    hold: () => () => undefined,
    turnOn: () => undefined,
    turnOff: () => undefined,
    regrant: () => undefined,
    restart: () => undefined,
    close: () => undefined,
  };
}
