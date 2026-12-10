/**
 * `host.js`: Oriel's classic script in the extension host's page (`oriel://ext-host/host.html`). It waits for
 * main's port and keeps it, starts the extension's module worker (`runtime.js`) at `start`, and relays between
 * the two: to the worker after `isToHost`; to main only after a check for no ports, a token bucket, `isFromHost`
 * and the size (plan A.4).
 *
 * The page never hands the worker a port, or any object of its own realm: the worker gets plain data alone. The
 * first breach ends the worker: the page says `failed` to main once, terminates the worker, marks itself
 * `failed`, and relays nothing more either way. It logs nothing, and makes no element.
 */
import { HOST_LIMITS, HOST_PORT_CHANNEL, isFromHost, isToHost } from './ext-protocol';
import type { FromHost, ToHost } from './ext-protocol';
import { measureJson } from './json-value';
import type { JsonLimits } from './json-value';

/** What the page marks its document with (`data-state`), which the tests read. */
export type HostState = 'starting' | 'running' | 'failed';

/** Why the page ended the worker (`FromHost`'s `failed`). */
export type Breach = 'script' | 'shape' | 'size' | 'ports' | 'rate';

/** What the relay hears from the worker. */
export interface WorkerListeners {
  /** A message; `ports` is how many ports it carried. */
  message(data: unknown, ports: number): void;
  /** A message the page could not deserialise. */
  messageerror(): void;
  /** The runtime failed to load, or threw outside its own catch. */
  error(): void;
}

/** The extension's worker, as the relay uses it. */
export interface HostWorker {
  /** Posts plain data, with no transfer list. */
  postMessage(data: unknown): void;
  terminate(): void;
  /** Sets the worker's three listeners, once, before anything is posted to it. */
  listen(on: WorkerListeners): void;
}

export interface HostRelayDeps {
  /** Posts to main on its port, with no transfer list. */
  readonly post: (message: FromHost) => void;
  /** Starts `runtime.js` as a module worker named after the extension. */
  readonly makeWorker: (id: string) => HostWorker;
  readonly isToHost: (value: unknown) => value is ToHost;
  readonly isFromHost: (value: unknown) => value is FromHost;
  /** `measureJson`: the cost of a message, or null when it is not plain JSON within `limits`. */
  readonly measure: (value: unknown, limits: JsonLimits) => number | null;
  /** Milliseconds, for the token bucket. */
  readonly now: () => number;
  readonly mark: (state: HostState) => void;
}

export interface HostRelay {
  /** A message from main's port. */
  fromMain(data: unknown): void;
}

/** Relays between main and the extension's worker, and ends the worker at the first breach. */
export function createHostRelay(deps: HostRelayDeps): HostRelay {
  let worker: HostWorker | null = null;
  let over = false;
  let tokens: number = HOST_LIMITS.burst;
  let filled = 0;

  /** Ends the worker; says `failed` to main unless the worker's own `failed` was just relayed. */
  function end(what: Breach | null): void {
    if (over) {
      return;
    }
    over = true;
    if (what !== null) {
      deps.post({ type: 'failed', what });
    }
    worker?.terminate();
    deps.mark('failed');
  }

  /** Takes one token of the bucket, refilled at `perSecond` up to `burst`; false when it is empty. */
  function take(): boolean {
    const now = deps.now();
    const since = Math.max(0, now - filled);
    filled = now;
    tokens = Math.min(HOST_LIMITS.burst, tokens + (since * HOST_LIMITS.perSecond) / 1000);
    if (tokens < 1) {
      return false;
    }
    tokens -= 1;
    return true;
  }

  function fromWorker(data: unknown, ports: number): void {
    if (over) {
      return;
    }
    if (ports > 0) {
      end('ports');
      return;
    }
    if (!take()) {
      end('rate');
      return;
    }
    // host.js alone says the other kinds of `failed`: the worker may say only that its script threw.
    if (!deps.isFromHost(data) || (data.type === 'failed' && data.what !== 'script')) {
      end('shape');
      return;
    }
    if (deps.measure(data, HOST_LIMITS.message) === null) {
      end('size');
      return;
    }
    deps.post(data);
    if (data.type === 'failed') {
      end(null);
    }
  }

  function start(id: string): HostWorker {
    const made = deps.makeWorker(id);
    filled = deps.now();
    made.listen({
      message: fromWorker,
      messageerror: () => end('shape'),
      error: () => end('script'),
    });
    deps.mark('running');
    return made;
  }

  return {
    fromMain(data) {
      if (over || !deps.isToHost(data)) {
        return;
      }
      if (worker === null) {
        if (data.type !== 'start') {
          return;
        }
        worker = start(data.extension.id);
      } else if (data.type === 'start') {
        return;
      }
      worker.postMessage(data);
    },
  };
}

/** A message event of the window, as `takePort` reads it. */
export interface WindowMessage {
  readonly source: unknown;
  readonly data: unknown;
  readonly ports: readonly unknown[];
}

/** The window, as `takePort` uses it. */
export interface PortWindow {
  addEventListener(type: 'message', listener: (event: WindowMessage) => void): void;
  removeEventListener(type: 'message', listener: (event: WindowMessage) => void): void;
}

/**
 * Takes the port the preload hands over, as the engine's page does: the first port of the first message from
 * this window itself whose data is exactly the channel's name. Every other message, and every one after it, is
 * ignored.
 */
export function takePort<P>(win: PortWindow, take: (port: P) => void): void {
  const listener = (event: WindowMessage): void => {
    const given = event.ports[0];
    if (event.source !== win || event.data !== HOST_PORT_CHANNEL || given === undefined) {
      return;
    }
    win.removeEventListener('message', listener);
    take(given as P);
  };
  win.addEventListener('message', listener);
}

// The page's own wiring: the real window, Worker, clock and guards. The one `new` of a browser class here is the
// worker's.
const root = document.documentElement;
root.dataset['state'] = 'starting';

takePort<MessagePort>(window, (port) => {
  const relay = createHostRelay({
    post: (message) => port.postMessage(message),
    makeWorker: (id) => {
      const worker = new Worker('runtime.js', { type: 'module', name: id });
      return {
        postMessage: (data) => worker.postMessage(data),
        terminate: () => worker.terminate(),
        listen: (on) => {
          worker.onmessage = (event) => on.message(event.data, event.ports.length);
          worker.onmessageerror = () => on.messageerror();
          worker.onerror = (event) => {
            event.preventDefault();
            on.error();
          };
        },
      };
    },
    isToHost,
    isFromHost,
    measure: measureJson,
    now: () => performance.now(),
    mark: (state) => {
      root.dataset['state'] = state;
    },
  });
  // Setting the handler starts the port.
  port.onmessage = (event) => relay.fromMain(event.data);
});
