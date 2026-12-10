/**
 * `oriel`, as an extension's background module sees it in its worker: `runtime.js` builds it from the API table,
 * freezes it and sets it on `self`. An extension gets these types through its tsconfig, never by an import.
 *
 * Lead commit: the shape follows the API table (`api-table.ts`); P2 owns this file and may refine it.
 */

/** A call that main answered with an error: `error` is the API's code, `detail` what the operation said. */
interface OrielFailure extends Error {
  readonly error: import('./ext-protocol').ApiError;
  readonly detail?: import('./json-value').JsonValue;
}

type OrielNamespace<N extends import('./api-table').ApiName> = {
  readonly [O in import('./api-table').OpName<N>]: (
    args: import('./api-table').ArgsOf<N, O>,
  ) => Promise<import('./json-value').JsonValue>;
};

interface OrielApi {
  /** The extension as main started it: its id, name, version and what it was granted. */
  readonly extension: import('./ext-protocol').HostStart;
  readonly action: OrielNamespace<'action'>;
  /** The data the extension keeps on this computer, with the permission `storage` (C3). */
  readonly storage: {
    /** The values of `keys` that are kept, or of every key for null. */
    get(
      keys: readonly string[] | null,
    ): Promise<{ readonly [key: string]: import('./json-value').JsonValue }>;
    /**
     * Keeps these values, each 14 containers deep at most; rejects with 'quota' past 1 MiB or 512 keys together, or
     * past what one answer of `get(null)` can carry (4,096 entries with its own), and keeps nothing then.
     */
    set(items: { readonly [key: string]: import('./json-value').JsonValue }): Promise<null>;
    remove(keys: readonly string[]): Promise<null>;
  };
  readonly automation: OrielNamespace<'automation'>;
  readonly endpoint: OrielNamespace<'endpoint'>;
  /**
   * Listens for an event main sends. Main counts the event as done when every listener has settled; a listener
   * that throws is counted as done.
   */
  on<E extends import('./api-table').EventName>(
    name: E,
    listener: (data: import('./api-table').EventData<E>) => unknown,
  ): void;
}

declare const oriel: OrielApi;
