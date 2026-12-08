import type { SliceName, Slices, Snapshot, StateEvent } from '@oriel/contract';

export interface Publisher {
  /** Every slice with its revision: the answer to `state:get`. */
  snapshot(): Snapshot;
  /** Replaces a slice and tells the window UI. */
  set<K extends SliceName>(slice: K, value: Slices[K]): void;
  get<K extends SliceName>(slice: K): Slices[K];
}

/**
 * One window's state, as its UI sees it. Each slice has a revision that only grows, so the UI can drop a
 * snapshot that arrives after a newer event.
 */
export function createPublisher(initial: Slices, send: (event: StateEvent) => void): Publisher {
  const names = Object.keys(initial) as SliceName[];
  const revisions = Object.fromEntries(names.map((name) => [name, 1])) as Record<SliceName, number>;
  let slices = initial;
  return {
    snapshot: () =>
      Object.fromEntries(
        names.map((name) => [name, { rev: revisions[name], value: slices[name] }]),
      ) as unknown as Snapshot,
    get: (slice) => slices[slice],
    set(slice, value) {
      slices = { ...slices, [slice]: value };
      revisions[slice] += 1;
      send({ slice, rev: revisions[slice], value } as StateEvent);
    },
  };
}
