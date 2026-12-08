/** A value that changes over time and tells whoever listens. The main process keeps each piece of state in one. */
export interface Store<T> {
  get(): T;
  /** Calls `listener` after every change. Returns a function that stops it. */
  subscribe(listener: (value: T) => void): () => void;
}

export interface WritableStore<T> extends Store<T> {
  /** Replaces the value. Setting the very same value tells nobody. */
  set(value: T): void;
}

export function createStore<T>(initial: T): WritableStore<T> {
  let value = initial;
  const listeners = new Set<(value: T) => void>();
  return {
    get: () => value,
    set(next) {
      if (next === value) {
        return;
      }
      value = next;
      // A listener may unsubscribe, or subscribe another, while it is being told.
      for (const listener of [...listeners]) {
        listener(value);
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
