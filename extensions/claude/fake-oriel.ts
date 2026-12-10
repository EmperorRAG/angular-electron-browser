/**
 * Fakes for the specs: an `oriel` whose operations record their arguments and answer what a test sets, event
 * registries a test fires, and timers with a clock a test moves. Never imported by `background.ts`, so never
 * bundled.
 *
 * Pure: imports only its own folder.
 */
import type { Timers } from './sessions';
import type { ClaudeOriel } from './tools';
import type { ClaudeView } from './view';

type AutomationOp = keyof ClaudeOriel['automation'];
type EventName = Parameters<ClaudeOriel['on']>[0];

/** What a fake operation answers: a value, or a failure to reject with (`failure(…)`). */
export type FakeAnswer = (args: unknown) => unknown;

export interface FakeFailure {
  readonly error: string;
  readonly detail?: unknown;
}

const FAILURE = Symbol('failure');

/**
 * A failure as the runtime rejects with it (`failure` in `electron/extension-host/runtime.ts`): a frozen `Error`
 * whose message is `error`, the API's code, carrying `error`, and `detail` when main gave one.
 */
export function failure(
  error: string,
  detail?: unknown,
): Error & FakeFailure & { readonly [FAILURE]: true } {
  const made = Object.assign(
    new Error(error),
    { error, [FAILURE]: true as const },
    detail === undefined ? {} : { detail },
  );
  return Object.freeze(made);
}

function isFailure(value: unknown): value is FakeFailure {
  return typeof value === 'object' && value !== null && FAILURE in value;
}

export interface FakeOriel {
  readonly oriel: ClaudeOriel;
  /** Every operation of `oriel.automation`, in the order it was called. */
  readonly calls: { readonly op: AutomationOp; readonly args: unknown }[];
  readonly sent: { readonly client: string; readonly data: unknown }[];
  readonly ended: string[];
  readonly views: ClaudeView[];
  /** Sets what an operation answers. */
  answer(op: AutomationOp, answer: FakeAnswer): void;
  /** What `endpoint.send` answers (`sent` by default). */
  sendAnswer(answer: (data: unknown) => unknown): void;
  /** Fires an event at every listener of its name, as main delivers it. */
  fire(name: EventName, data: unknown): void;
  listeners(name: EventName): number;
  /** Calls of one operation. */
  of(op: AutomationOp): unknown[];
  /** Every call of `oriel`, any namespace (operations, sends, views). */
  touched(): number;
}

const OPS: readonly AutomationOp[] = [
  'targets',
  'open',
  'close',
  'release',
  'navigate',
  'capture',
  'pointer',
  'keys',
  'text',
  'scroll',
  'reveal',
  'tree',
  'pageText',
  'setValue',
  'evaluate',
  'console',
  'requests',
  'dialog',
  'menu',
  'command',
  'resize',
];

export function createFakeOriel(): FakeOriel {
  const calls: { op: AutomationOp; args: unknown }[] = [];
  const sent: { client: string; data: unknown }[] = [];
  const ended: string[] = [];
  const views: ClaudeView[] = [];
  const answers = new Map<AutomationOp, FakeAnswer>([
    ['targets', () => ({ tabs: [], windows: [], stopped: false })],
  ]);
  let sendAnswer: (data: unknown) => unknown = () => 'sent';
  const registry = new Map<EventName, ((data: unknown) => unknown)[]>();
  let touched = 0;

  function operation(op: AutomationOp) {
    return (args: unknown): Promise<unknown> => {
      touched += 1;
      calls.push({ op, args });
      try {
        const answer = (answers.get(op) ?? (() => ({})))(args);
        return isFailure(answer) ? Promise.reject(answer) : Promise.resolve(answer);
      } catch (error) {
        return Promise.reject(error);
      }
    };
  }

  const automation = Object.fromEntries(
    OPS.map((op) => [op, operation(op)]),
  ) as unknown as ClaudeOriel['automation'];

  const oriel: ClaudeOriel = {
    automation,
    endpoint: {
      send(args) {
        touched += 1;
        sent.push({ client: args.client, data: args.data });
        return Promise.resolve(sendAnswer(args.data));
      },
      end(args) {
        touched += 1;
        ended.push(args.client);
        return Promise.resolve(null);
      },
    },
    action: {
      setView(args) {
        touched += 1;
        views.push(args);
        return Promise.resolve(null);
      },
    },
    on(name, listener) {
      const list = registry.get(name) ?? [];
      list.push(listener);
      registry.set(name, list);
    },
  };

  return {
    oriel,
    calls,
    sent,
    ended,
    views,
    answer(op, answer) {
      answers.set(op, answer);
    },
    sendAnswer(answer) {
      sendAnswer = answer;
    },
    fire(name, data) {
      for (const listener of registry.get(name) ?? []) {
        listener(data);
      }
    },
    listeners(name) {
      return registry.get(name)?.length ?? 0;
    },
    of(op) {
      return calls.filter((call) => call.op === op).map((call) => call.args);
    },
    touched() {
      return touched;
    },
  };
}

export interface FakeTimers {
  readonly timers: Timers;
  /** Moves the clock and runs every timer that falls due, in order. */
  advance(ms: number): void;
  pending(): number;
}

export function createFakeTimers(start = 1_000_000): FakeTimers {
  let now = start;
  let next = 1;
  const due = new Map<number, { readonly at: number; readonly run: () => void }>();
  return {
    timers: {
      setTimeout(run, ms) {
        const handle = next;
        next += 1;
        due.set(handle, { at: now + ms, run });
        return handle;
      },
      clearTimeout(handle) {
        if (typeof handle === 'number') {
          due.delete(handle);
        }
      },
      now: () => now,
    },
    advance(ms) {
      const until = now + ms;
      for (;;) {
        let first: [number, { readonly at: number; readonly run: () => void }] | null = null;
        for (const entry of due) {
          if (entry[1].at <= until && (first === null || entry[1].at < first[1].at)) {
            first = entry;
          }
        }
        if (first === null) {
          break;
        }
        due.delete(first[0]);
        now = first[1].at;
        first[1].run();
      }
      now = until;
    },
    pending() {
      return due.size;
    },
  };
}
