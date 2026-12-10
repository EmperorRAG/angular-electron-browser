/**
 * Main's client of one extension's host (plan A.4, A.6), after `engine-client.ts`: it never trusts a message.
 * Every message is read through `isFromHost` and measured; a host that breaks the protocol is ended and marked
 * broken for the run.
 *
 * Pure: the host's view comes in as a `HostLink` (P4's `openExtensionHost`), main's handlers as `call`.
 *
 * - **Start.** The link is opened within `startMs` (late or refused: `gone`, no fault of the extension's: the page
 *   is Oriel's); then `start` is posted and `ready` awaited within `startMs` again (late: broken `start`). Calls are
 *   taken from `start` on; events wait in a queue until `ready`.
 * - **Every message heard**, in this order: a port is broken `message`; past the token bucket (`perSecond` a
 *   second up to `burst`) broken `flood`; a shape `isFromHost` refuses broken `message`; then by its type.
 * - **A call** must be the last call's `n + 1`, and one more open than `openCalls` is broken `flood`. An unknown
 *   operation, a permission not granted or arguments its guard refuses are answered (`unknown`, `permission`,
 *   `arguments`) and the host lives. Else main's handler runs with a signal, raced against the operation's time
 *   limit: past it the signal is aborted and the answer is `timeout`. Each call is answered exactly once.
 * - **An event** main may not send (not in the table, not granted, data its guard or the size refuses), or one more
 *   than `eventsOut` out or queued, is not sent: `busy`.
 * - **Idle.** After `ready`, with no call open, no event out or queued and no hold, the host ends `idle` after
 *   `idleMs` without a message.
 * - **The end**, whatever its cause, comes once: every timer cleared, every open call's signal aborted and its
 *   answer dropped, the queue dropped, the link ended, `ended` told. Nothing is posted after it.
 */
import type { ExtensionBreach } from '@oriel/contract';
import { EVENT_TABLE, isEventName, operationOf } from '../../extension-host/api-table';
import { isFromHost, isToHost } from '../../extension-host/ext-protocol';
import { measureJson } from '../../extension-host/json-value';
import type {
  Answer,
  EventName,
  HostClient,
  HostClientDeps,
  HostEnd,
  HostLink,
  JsonValue,
  ToHost,
} from './types';

export type { HostClientDeps };

/** A timer's handle, wrapped: a handle may be any value, 0 and undefined included. */
interface Timer {
  readonly handle: unknown;
}

/** One call the host made that main has not answered yet. */
interface OpenCall {
  readonly controller: AbortController;
  timer: Timer | null;
}

const FAILED: Answer = { ok: false, error: 'failed' };

/** What a `failed` the host's page says is held against the extension as. */
const FAILED_AS: Readonly<Record<'script' | 'shape' | 'size' | 'ports' | 'rate', ExtensionBreach>> =
  {
    script: 'script',
    rate: 'flood',
    shape: 'message',
    size: 'message',
    ports: 'message',
  };

export function createHostClient(deps: HostClientDeps): HostClient {
  const { timers, limits } = deps;
  let link: HostLink | null = null;
  let ended = false;
  let ready = false;
  /** The open's limit, then `ready`'s. */
  let startTimer: Timer | null = null;
  let idleTimer: Timer | null = null;
  let tokens = limits.burst;
  let filledAt = timers.now();
  let lastCall = 0;
  let nextEvent = 1;
  let holds = 0;
  const calls = new Map<number, OpenCall>();
  /** Events posted and not yet `done`. */
  const out = new Set<number>();
  /** Events waiting for `ready`, in their order. */
  const queued: { readonly name: EventName; readonly data: JsonValue }[] = [];

  function after(run: () => void, ms: number): Timer {
    return { handle: timers.setTimeout(run, ms) };
  }

  function clear(timer: Timer | null): void {
    if (timer !== null) {
      timers.clearTimeout(timer.handle);
    }
  }

  function finish(end: HostEnd): void {
    if (ended) {
      return;
    }
    ended = true;
    clear(startTimer);
    clear(idleTimer);
    startTimer = null;
    idleTimer = null;
    const open = [...calls.values()];
    calls.clear();
    for (const call of open) {
      clear(call.timer);
      call.timer = null;
    }
    for (const call of open) {
      try {
        call.controller.abort();
      } catch {
        // A listener of the signal threw: the call is still over.
      }
    }
    queued.length = 0;
    out.clear();
    if (link !== null) {
      try {
        link.end();
      } catch {
        // Already gone.
      }
    }
    try {
      deps.ended(end);
    } catch {
      // The watch's own fault; the host is ended all the same.
    }
  }

  function breach(why: ExtensionBreach): void {
    finish({ kind: 'broken', why });
  }

  /** Posts `message`, which `isToHost` must take. A link that throws is gone. */
  function post(message: ToHost): void {
    if (ended || link === null) {
      return;
    }
    try {
      link.post(message);
    } catch {
      finish({ kind: 'gone' });
    }
  }

  function stopIdle(): void {
    clear(idleTimer);
    idleTimer = null;
  }

  /** Starts the idle timer anew when nothing is open, out, queued or held. */
  function rest(): void {
    stopIdle();
    if (ended || !ready || calls.size > 0 || out.size > 0 || queued.length > 0 || holds > 0) {
      return;
    }
    idleTimer = after(() => {
      idleTimer = null;
      finish({ kind: 'idle' });
    }, limits.idleMs);
  }

  /** One token of the bucket, refilled at `perSecond` a second up to `burst`. False: none left. */
  function take(): boolean {
    const now = timers.now();
    const elapsed = Math.max(0, now - filledAt);
    filledAt = now;
    tokens = Math.min(limits.burst, tokens + (elapsed * limits.perSecond) / 1_000);
    if (tokens < 1) {
      return false;
    }
    tokens -= 1;
    return true;
  }

  /**
   * The `result` of call `n`, held to what a host may be sent: anything else answers `failed`. A failed answer
   * carries its `detail` (A.7's code, for automation) only when it has an own one.
   */
  function answer(n: number, value: Answer): void {
    let message: ToHost = { type: 'result', n, ok: false, error: 'failed' };
    try {
      const detailed = !value.ok && Object.hasOwn(value, 'detail');
      const candidate: ToHost = value.ok
        ? { type: 'result', n, ok: true, value: value.value }
        : detailed
          ? { type: 'result', n, ok: false, error: value.error, detail: value.detail }
          : { type: 'result', n, ok: false, error: value.error };
      // `isToHost` holds a value, and a detail with the rest of its message, to `HOST_LIMITS`; the client's own
      // limits, which may be smaller, hold them too.
      const fits = value.ok
        ? measureJson(value.value, limits.message) !== null
        : !detailed || measureJson(candidate, limits.message) !== null;
      if (fits && isToHost(candidate)) {
        message = candidate;
      }
    } catch {
      // A handler's answer that cannot even be read is a failure.
    }
    post(message);
  }

  function call(n: number, api: string, op: string, args: JsonValue): void {
    const operation = operationOf(api, op);
    if (operation === null) {
      answer(n, { ok: false, error: 'unknown' });
      return;
    }
    if (operation.permission !== null && !deps.granted.has(operation.permission)) {
      answer(n, { ok: false, error: 'permission' });
      return;
    }
    let fits = false;
    try {
      fits = operation.args(args);
    } catch {
      fits = false;
    }
    if (!fits) {
      answer(n, { ok: false, error: 'arguments' });
      return;
    }
    const open: OpenCall = { controller: new AbortController(), timer: null };
    calls.set(n, open);
    const settle = (value: Answer): void => {
      if (ended || calls.get(n) !== open) {
        return;
      }
      calls.delete(n);
      clear(open.timer);
      open.timer = null;
      answer(n, value);
      rest();
    };
    open.timer = after(() => {
      open.timer = null;
      if (ended || calls.get(n) !== open) {
        return;
      }
      calls.delete(n);
      try {
        open.controller.abort();
      } catch {
        // A listener of the signal threw: the call is over all the same.
      }
      answer(n, { ok: false, error: 'timeout' });
      rest();
    }, operation.ms);
    Promise.resolve()
      .then(() => deps.call({ api, op, args }, open.controller.signal))
      .then(settle, () => {
        settle(FAILED);
      });
  }

  function heard(data: unknown, ports: number): void {
    if (ended) {
      return;
    }
    if (ports > 0) {
      breach('message');
      return;
    }
    if (!take()) {
      breach('flood');
      return;
    }
    if (!isFromHost(data)) {
      breach('message');
      return;
    }
    switch (data.type) {
      case 'ready': {
        if (ready) {
          breach('message');
          return;
        }
        ready = true;
        clear(startTimer);
        startTimer = null;
        try {
          deps.ready();
        } catch {
          // The watch's own fault.
        }
        for (const event of queued.splice(0)) {
          send(event.name, event.data);
        }
        break;
      }
      case 'failed':
        breach(FAILED_AS[data.what]);
        return;
      case 'done': {
        if (!out.delete(data.e)) {
          breach('message');
          return;
        }
        break;
      }
      case 'call': {
        if (data.n !== lastCall + 1) {
          breach('message');
          return;
        }
        lastCall = data.n;
        if (calls.size + 1 > limits.openCalls) {
          breach('flood');
          return;
        }
        call(data.n, data.api, data.op, data.args);
        break;
      }
    }
    rest();
  }

  /** Posts an event that passed every check, under the next `e`. */
  function send(name: EventName, data: JsonValue): void {
    const e = nextEvent;
    nextEvent += 1;
    out.add(e);
    post({ type: 'event', e, name, data });
  }

  /**
   * The link is the host's: `ready`'s time limit is set and `start` posted before anything is heard, so that a
   * link that hands over early messages inside `listen` finds both in place.
   */
  function attach(opened: HostLink): void {
    link = opened;
    startTimer = after(() => {
      startTimer = null;
      breach('start');
    }, limits.startMs);
    post({ type: 'start', extension: deps.start });
    if (ended) {
      return;
    }
    try {
      opened.listen((data, ports) => {
        try {
          heard(data, ports);
        } catch {
          breach('message');
        }
      });
    } catch {
      finish({ kind: 'gone' });
      return;
    }
    const gone = (): void => {
      finish({ kind: 'gone' });
    };
    void Promise.resolve(opened.gone).then(gone, gone);
  }

  startTimer = after(() => {
    startTimer = null;
    finish({ kind: 'gone' });
  }, limits.startMs);
  Promise.resolve()
    .then(() => deps.open())
    .then(
      (opened) => {
        if (ended) {
          try {
            opened.end();
          } catch {
            // Already gone.
          }
          return;
        }
        clear(startTimer);
        startTimer = null;
        attach(opened);
      },
      () => {
        finish({ kind: 'gone' });
      },
    )
    .catch(() => {
      finish({ kind: 'gone' });
    });

  return {
    event(name, data) {
      if (ended || !isEventName(name)) {
        return 'busy';
      }
      const spec = EVENT_TABLE[name];
      if (spec.permission !== null && !deps.granted.has(spec.permission)) {
        return 'busy';
      }
      try {
        if (
          !spec.data(data) ||
          measureJson(data, limits.message) === null ||
          !isToHost({ type: 'event', e: 1, name, data })
        ) {
          return 'busy';
        }
      } catch {
        return 'busy';
      }
      if (out.size + queued.length >= limits.eventsOut) {
        return 'busy';
      }
      if (!ready) {
        queued.push({ name, data });
        return 'sent';
      }
      stopIdle();
      send(name, data);
      return ended ? 'busy' : 'sent';
    },
    hold() {
      if (ended) {
        return () => undefined;
      }
      holds += 1;
      stopIdle();
      let released = false;
      return () => {
        if (released) {
          return;
        }
        released = true;
        holds -= 1;
        rest();
      };
    },
    end() {
      finish({ kind: 'off' });
    },
  };
}
