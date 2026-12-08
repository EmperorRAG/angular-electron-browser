/**
 * What a request to quit meets. The first one is held back while the session is recorded and whatever is still
 * to be written is written; the browser is then asked once more, and that time it may leave. A request that
 * arrives in between is held back as well, and starts no second save: a key that is held down asks many times,
 * and a quit that got through while the files are being written would end the browser in the middle of them.
 * Free of Electron.
 */
export interface QuitHoldDeps {
  /**
   * Records what the next run is to find and writes what is still to be written. Called once, at the first
   * request and before it is answered: every window is still open then.
   */
  readonly save: () => Promise<void>;
  /** Asks the browser to quit. That comes back as a request, which is let through. */
  readonly quit: () => void;
  /** The save failed. The browser leaves all the same: staying would write nothing more. */
  readonly failed: (error: unknown) => void;
}

/** Answers each request to quit: `true` holds it back. */
export function createQuitHold(deps: QuitHoldDeps): () => boolean {
  let state: 'open' | 'saving' | 'saved' = 'open';
  return () => {
    if (state === 'saved') {
      return false;
    }
    if (state === 'open') {
      state = 'saving';
      // Inside the promise, so that a save which throws at once is a save that failed, and not a browser that
      // can never leave.
      void new Promise<void>((resolve) => {
        resolve(deps.save());
      })
        .catch(deps.failed)
        .finally(() => {
          state = 'saved';
          deps.quit();
        });
    }
    return true;
  };
}
