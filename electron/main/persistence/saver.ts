export interface SaverDeps {
  /** Puts a value where it is kept. Rejects, or throws, when it could not. */
  readonly save: (value: unknown) => Promise<void>;
  /** How long a change waits for others before it is saved. */
  readonly delayMs: number;
  /** Called when saving starts to fail: once, not for every failed try. */
  readonly onFailure: (error: unknown) => void;
}

export interface Saver {
  /** Takes `value` as the one to save, soon. Never throws. */
  set(value: unknown): void;
  /** Saves now whatever is waiting, after any save already on its way. Resolves `false` when the newest value could not be saved. */
  flush(): Promise<boolean>;
}

/**
 * Saves the newest of a stream of values: soon after the first change, one save at a time, and never an older
 * value after a newer one. The wait is counted from the first change that is not saved yet, so values that keep
 * changing are still saved at a steady pace.
 *
 * A failed save is told once (`onFailure`) and tried again when the value next changes or on `flush`; it is not
 * retried on a timer, which would only hammer a disk that is full or gone.
 */
export function createSaver(deps: SaverDeps): Saver {
  let latest: unknown;
  /** `latest` is not saved, and no save of it has started. */
  let waiting = false;
  let failing = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The save on its way, or the last one that finished. Each save starts when the one before has ended. */
  let last: Promise<boolean> = Promise.resolve(true);

  async function saveLatest(): Promise<boolean> {
    if (!waiting) {
      // A save asked for twice in a row: the first one took the value.
      return !failing;
    }
    waiting = false;
    try {
      await deps.save(latest);
      failing = false;
      return true;
    } catch (error) {
      waiting = true;
      if (!failing) {
        failing = true;
        deps.onFailure(error);
      }
      return false;
    }
  }

  function start(): Promise<boolean> {
    clearTimeout(timer);
    timer = undefined;
    last = last.then(saveLatest);
    return last;
  }

  return {
    set(value) {
      latest = value;
      waiting = true;
      timer ??= setTimeout(() => void start(), deps.delayMs);
    },
    flush: () => (waiting ? start() : last),
  };
}
