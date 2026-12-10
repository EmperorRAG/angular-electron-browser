/**
 * `runtime.js`: Oriel's module script that starts an extension's worker. It builds `oriel` from the API table,
 * freezes it, sets it on `self`, imports `./ext/<background>`, and says `ready` (plan A.4).
 *
 * The worker's realm is the extension's: it can change anything in it, so nothing here is a defence, but for one
 * thing done before the extension's script runs (`takeStores`): the stores that would keep what the script writes
 * in Oriel's main process are taken from the realm, getters and all. The host's page and main check every message.
 * The runtime only makes the API pleasant and correct for an extension that behaves: numbered calls that settle
 * promises, listeners that are counted as done, and arguments that are plain JSON before they are posted, so that
 * `postMessage` never throws on a function or a cycle.
 */
import { API_TABLE, isEventName } from './api-table';
import { HOST_LIMITS } from './ext-protocol';
import type { ApiError, FromHost, HostStart } from './ext-protocol';
import { measureJson } from './json-value';
import type { JsonValue } from './json-value';

/**
 * The manifest's rule for a file's name (`FILE_NAME` in `electron/main/extensions/manifest.ts`), held a second
 * time here: the background's name is checked again before it becomes an address.
 */
const FILE_NAME = /^[a-z0-9][a-z0-9_-]{0,58}\.js$/;

/** The worker's global object, as the runtime uses it. */
export interface RuntimeSelf {
  readonly location: { readonly href: string };
}

/**
 * The worker's stores, taken from its global object before the extension's script runs. The host's session keeps
 * them in memory, in Oriel's main process, with a quota of gigabytes: an extension without the `storage`
 * permission (part C) would keep data for the run, and one that writes without end would grow main itself.
 * `BroadcastChannel` goes too: an extension's worker talks to main's port alone.
 */
export const SCOPE_STORES = ['indexedDB', 'caches', 'BroadcastChannel'] as const;
/** The same, on the worker's `navigator`: the storage manager (with the origin's private file system) and buckets. */
export const NAVIGATOR_STORES = ['storage', 'storageBuckets'] as const;

/**
 * Takes each name away, off `target` and off every object of its prototype chain: each place that holds the name,
 * an accessor or a value, is made `undefined`, read only and not configurable, and so is `target`'s own. The original
 * getter is kept nowhere, so a script that runs later in the realm cannot call it back. Throws when a place cannot
 * be changed: the runtime then starts no script.
 */
export function takeAway(target: object, names: readonly string[]): void {
  const gone: PropertyDescriptor = {
    value: undefined,
    writable: false,
    enumerable: false,
    configurable: false,
  };
  for (const name of names) {
    for (
      let at: object | null = target;
      at !== null;
      at = Object.getPrototypeOf(at) as object | null
    ) {
      if (Object.hasOwn(at, name)) {
        Object.defineProperty(at, name, gone);
      }
    }
    if (!Object.hasOwn(target, name)) {
      Object.defineProperty(target, name, gone);
    }
  }
}

/** Takes the worker's stores (`SCOPE_STORES`, `NAVIGATOR_STORES`) off `scope` and off its `navigator`. */
export function takeStores(scope: object): void {
  takeAway(scope, SCOPE_STORES);
  const navigator: unknown = (scope as { readonly navigator?: unknown }).navigator;
  if (typeof navigator === 'object' && navigator !== null) {
    takeAway(navigator, NAVIGATOR_STORES);
  }
}

export interface RuntimeDeps {
  /** Posts to the host's page. */
  readonly post: (message: FromHost) => void;
  /** `import(address)`, written in one place with an address that is never a literal. */
  readonly importModule: (address: string) => Promise<unknown>;
  /** The worker's global object, on which `oriel` is defined. */
  readonly self: RuntimeSelf;
}

export interface Runtime {
  /** A message from the host's page. */
  heard(data: unknown): void;
}

type Listener = (data: never) => unknown;

interface Waiting {
  readonly resolve: (value: JsonValue) => void;
  readonly reject: (failure: Error) => void;
}

const record = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null;

/**
 * An `OrielFailure`: an `Error` whose message is the error's code, and which carries it as `error`, and what the
 * operation said as `detail` when main sent one. It is frozen, so the extension's script cannot change either
 * afterwards (a `detail` that is an object or an array is frozen with it).
 */
function failure(error: ApiError, ...detail: [] | [JsonValue]): Error {
  const made = Object.assign(
    new Error(error),
    { error },
    detail.length === 1 ? { detail: detail[0] } : {},
  );
  freezeDeep(made);
  return made;
}

/** Freezes `value` and everything reachable from it, functions too. */
function freezeDeep(value: object): void {
  if (Object.isFrozen(value)) {
    return;
  }
  Object.freeze(value);
  for (const key of Reflect.ownKeys(value)) {
    const inner: unknown = (value as Readonly<Record<PropertyKey, unknown>>)[key];
    if ((typeof inner === 'object' && inner !== null) || typeof inner === 'function') {
      freezeDeep(inner);
    }
  }
}

/** A copy of the strings of `value`, or none. */
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

const text = (value: unknown): string => (typeof value === 'string' ? value : '');

export function createRuntime(deps: RuntimeDeps): Runtime {
  let started = false;
  let over = false;
  let last = 0;
  const waiting = new Map<number, Waiting>();
  const listeners = new Map<string, Listener[]>();

  function post(message: FromHost): void {
    if (!over) {
      deps.post(message);
    }
  }

  function call(api: string, op: string, args: unknown): Promise<JsonValue> {
    if (over) {
      return Promise.reject(failure('stopped'));
    }
    // The whole message is measured, as the host's page measures it: `args` alone could keep to the limits while
    // the message that carries it passes them, and the page would end the host where the call should be refused.
    // The call is numbered only once it passes.
    const n = last + 1;
    const message: FromHost = { type: 'call', n, api, op, args: args as JsonValue };
    if (measureJson(message, HOST_LIMITS.message) === null) {
      return Promise.reject(failure('arguments'));
    }
    last = n;
    const answer = new Promise<JsonValue>((resolve, reject) => {
      waiting.set(n, { resolve, reject });
    });
    post(message);
    return answer;
  }

  function build(extension: Readonly<Record<string, unknown>>): object {
    const given: HostStart = {
      id: text(extension['id']),
      name: text(extension['name']),
      version: text(extension['version']),
      granted: strings(extension['granted']) as HostStart['granted'],
      background: text(extension['background']),
      commands: strings(extension['commands']),
    };
    const oriel: Record<string, unknown> = { extension: given };
    for (const api of Object.keys(API_TABLE)) {
      const namespace: Record<string, (args: unknown) => Promise<JsonValue>> = {};
      for (const op of Object.keys((API_TABLE as Readonly<Record<string, object>>)[api] ?? {})) {
        namespace[op] = (args: unknown) => call(api, op, args);
      }
      oriel[api] = namespace;
    }
    oriel['on'] = (name: unknown, listener: unknown): void => {
      if (!isEventName(name)) {
        throw new TypeError(`There is no event ${String(name)}.`);
      }
      if (typeof listener !== 'function') {
        throw new TypeError('A listener must be a function.');
      }
      const list = listeners.get(name) ?? [];
      list.push(listener as Listener);
      listeners.set(name, list);
    };
    freezeDeep(oriel);
    return oriel;
  }

  async function load(background: string): Promise<void> {
    if (!FILE_NAME.test(background)) {
      post({ type: 'failed', what: 'script' });
      over = true;
      return;
    }
    // The address is computed, never written in the import: a bundler reads a literal there as files to bundle.
    const address = new URL('./ext/' + background, deps.self.location.href).href;
    try {
      await deps.importModule(address);
    } catch {
      post({ type: 'failed', what: 'script' });
      over = true;
      return;
    }
    post({ type: 'ready' });
  }

  async function event(e: number, name: string, data: unknown): Promise<void> {
    const list = [...(listeners.get(name) ?? [])];
    await Promise.allSettled(
      list.map(async (listener) => {
        await (listener as (data: unknown) => unknown)(data);
      }),
    );
    post({ type: 'done', e });
  }

  function start(extension: Readonly<Record<string, unknown>>): void {
    try {
      takeStores(deps.self);
    } catch {
      // A store that stays would outlive the script's restarts and grow main: no script starts beside it.
      post({ type: 'failed', what: 'script' });
      over = true;
      return;
    }
    const oriel = build(extension);
    Object.defineProperty(deps.self, 'oriel', {
      value: oriel,
      writable: false,
      configurable: false,
      enumerable: true,
    });
    void load(text(extension['background']));
  }

  return {
    heard(data) {
      if (!record(data)) {
        return;
      }
      if (!started) {
        if (data['type'] === 'start' && record(data['extension'])) {
          started = true;
          start(data['extension']);
        }
        return;
      }
      if (data['type'] === 'result' && typeof data['n'] === 'number') {
        const found = waiting.get(data['n']);
        if (found === undefined) {
          return;
        }
        waiting.delete(data['n']);
        if (data['ok'] === true) {
          found.resolve(data['value'] as JsonValue);
        } else {
          const error = data['error'] as ApiError;
          found.reject(
            Object.hasOwn(data, 'detail')
              ? failure(error, data['detail'] as JsonValue)
              : failure(error),
          );
        }
      } else if (
        data['type'] === 'event' &&
        typeof data['e'] === 'number' &&
        typeof data['name'] === 'string'
      ) {
        void event(data['e'], data['name'], data['data']);
      }
    },
  };
}

// The worker's own wiring. The address reaches `import()` as a variable: no literal, so nothing is bundled.
// `self` is a dedicated worker's scope, which the host's page starts this file in. It is written as an interface
// of its own: the specs check this file under the DOM's types, which have no worker's scope.
interface WorkerScope extends RuntimeSelf {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (event: { readonly data: unknown }) => void): void;
}
const worker = self as unknown as WorkerScope;
const runtime = createRuntime({
  post: (message) => worker.postMessage(message),
  importModule: (address) => import(address),
  self: worker,
});
worker.addEventListener('message', (event) => runtime.heard(event.data));
