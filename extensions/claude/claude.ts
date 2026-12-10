/**
 * The Claude extension (plan B5): it listens at the endpoint for programs, keeps a session for each, and turns each
 * tool call into `oriel.automation` operations. A program is a stranger: what it sends is read through
 * `isToClaude` and each tool's guard, a call it cannot have is answered with a code and a message, and nonsense is
 * dropped unanswered. A listener never throws.
 *
 * Pure: imports only its own folder. `oriel` and the timers come in as deps; nothing is called at load.
 */
import { isToClaude } from './claude-guards';
import { CLAUDE_LIMITS, type ErrorCode, type FromClaude } from './claude-protocol';
import { createSessions, SECOND_CLIENT, SESSIONS_FULL, type Timers } from './sessions';
import { isToolName, readToolArgs, TOOL_NAMES } from './tool-args';
import { createTools, type ClaudeOriel, type Gate, type Outcome } from './tools';
import { viewOf } from './view';

export interface ClaudeDeps {
  readonly oriel: ClaudeOriel;
  readonly timers: Timers;
}

export interface Claude {
  /** Registers the listeners; calls nothing of `oriel`. */
  listen(): void;
}

/**
 * The most calls of `oriel` open at once. The host is ended as broken past `HOST_LIMITS.openCalls` (32): this
 * keeps a margin, whatever the clients do.
 */
export const OPEN_CALLS = 24;

export const FOUR_OPEN = 'Four calls are open; wait for one to finish.';
export const TOO_LARGE =
  'The answer was too large; ask for less: a smaller max_chars, a region, or the standard detail.';
export const UNKNOWN_PROGRAM = 'Oriel does not know this program; connect again.';

/** Runs at most `max` calls at once, the rest in the order they came. */
export function createGate(max: number): Gate {
  let running = 0;
  const waiting: (() => void)[] = [];
  return <T>(run: () => Promise<T>): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const start = (): void => {
        running += 1;
        let pending: Promise<T>;
        try {
          pending = run();
        } catch (error) {
          pending = Promise.reject(error);
        }
        pending.then(resolve, reject).finally(() => {
          running -= 1;
          waiting.shift()?.();
        });
      };
      if (running < max) {
        start();
      } else {
        waiting.push(start);
      }
    });
}

function own(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && Object.hasOwn(value, key)
    ? (value as Readonly<Record<string, unknown>>)[key]
    : undefined;
}

function textOf(value: unknown, key: string, max: number): string | null {
  const found = own(value, key);
  return typeof found === 'string' && found.length >= 1 && found.length <= max ? found : null;
}

interface OpenCall {
  cancelled: boolean;
  readonly stops: (() => void)[];
}

export function createClaude(deps: ClaudeDeps): Claude {
  const { oriel, timers } = deps;
  const gate = createGate(OPEN_CALLS);
  const sessions = createSessions({
    timers,
    release: (tab) => {
      gate(() => oriel.automation.release({ tab })).catch(() => undefined);
    },
  });
  const tools = createTools({ oriel, sessions, timers, gate });
  /** Each client's open calls, by id. */
  const calls = new Map<string, Map<number, OpenCall>>();

  function showView(): void {
    gate(() => oriel.action.setView(viewOf(sessions.programs()))).catch(() => undefined);
  }

  function send(client: string, data: FromClaude): void {
    gate(() => oriel.endpoint.send({ client, data }))
      .then((answer) => {
        if (answer === 'too-large' && data.op === 'result') {
          send(client, { op: 'error', id: data.id, code: 'arguments', message: TOO_LARGE });
        }
      })
      .catch(() => undefined);
  }

  function refuse(client: string, id: number, code: ErrorCode, message: string): void {
    send(client, { op: 'error', id, code, message });
  }

  function answer(client: string, id: number, call: OpenCall, outcome: Outcome): void {
    const open = calls.get(client);
    if (call.cancelled || open?.get(id) !== call) {
      return;
    }
    open.delete(id);
    send(
      client,
      outcome.ok
        ? { op: 'result', id, content: outcome.content }
        : { op: 'error', id, code: outcome.code, message: outcome.message },
    );
  }

  function cancel(call: OpenCall): void {
    call.cancelled = true;
    for (const stop of call.stops.splice(0)) {
      try {
        stop();
      } catch {
        // A stop that fails leaves its call to end by itself.
      }
    }
  }

  function startCall(client: string, id: number, tool: string, args: unknown): void {
    const standing = sessions.standing(client);
    if (standing.kind === 'unknown') {
      refuse(client, id, 'invalid', UNKNOWN_PROGRAM);
      return;
    }
    if (standing.kind === 'second') {
      refuse(client, id, 'busy', SECOND_CLIENT(standing.session.name));
      return;
    }
    if (standing.kind === 'full') {
      refuse(client, id, 'busy', SESSIONS_FULL);
      return;
    }
    let open = calls.get(client);
    if (open === undefined) {
      open = new Map();
      calls.set(client, open);
    }
    if (open.size >= CLAUDE_LIMITS.callsOpen) {
      refuse(client, id, 'busy', FOUR_OPEN);
      return;
    }
    if (open.has(id)) {
      refuse(
        client,
        id,
        'arguments',
        `Call ${id} is open already; give each call an id of its own.`,
      );
      return;
    }
    if (!isToolName(tool)) {
      refuse(
        client,
        id,
        'unknown-tool',
        `Claude in Oriel has no tool ${JSON.stringify(tool)}. Its tools are: ${TOOL_NAMES.join(', ')}.`,
      );
      return;
    }
    const read = readToolArgs(tool, args);
    if (!read.ok) {
      refuse(client, id, 'arguments', read.message);
      return;
    }
    const call: OpenCall = { cancelled: false, stops: [] };
    open.set(id, call);
    const handle = {
      cancelled: () => call.cancelled,
      onCancel: (stop: () => void) => {
        if (call.cancelled) {
          stop();
        } else {
          call.stops.push(stop);
        }
      },
    };
    tools
      .run(standing.session, read.args, handle)
      .catch((): Outcome => ({
        ok: false,
        code: 'invalid',
        message: 'That did not work in Oriel.',
      }))
      .then((outcome) => answer(client, id, call, outcome))
      .catch(() => undefined);
  }

  function heard(data: unknown): void {
    const client = textOf(data, 'client', 256);
    if (client === null) {
      return;
    }
    const message = own(data, 'data');
    if (!isToClaude(message)) {
      return;
    }
    try {
      if (message.op === 'cancel') {
        const open = calls.get(client);
        const call = open?.get(message.id);
        if (call !== undefined) {
          open?.delete(message.id);
          cancel(call);
        }
        return;
      }
      startCall(client, message.id, message.tool, message.args);
    } catch {
      // An exception of the extension's own: the call is answered, and the host goes on.
      const open = calls.get(client);
      const call = open?.get(message.id);
      if (call !== undefined) {
        open?.delete(message.id);
        cancel(call);
      }
      refuse(client, message.id, 'invalid', 'That did not work in Oriel.');
    }
  }

  function connected(data: unknown): void {
    const client = textOf(data, 'client', 256);
    const session = textOf(data, 'session', 64);
    if (client === null || session === null) {
      return;
    }
    sessions.connect(
      client,
      { name: textOf(data, 'name', 64) ?? 'A program', version: textOf(data, 'version', 64) ?? '' },
      session,
    );
    showView();
  }

  function gone(data: unknown): void {
    const client = textOf(data, 'client', 256);
    if (client === null) {
      return;
    }
    const open = calls.get(client);
    calls.delete(client);
    for (const call of open?.values() ?? []) {
      cancel(call);
    }
    sessions.gone(client);
    showView();
  }

  /** A listener that never throws. */
  function guarded(listener: (data: unknown) => void): (data: unknown) => void {
    return (data) => {
      try {
        listener(data);
      } catch {
        // Nothing to answer: the event is counted as done, and the host goes on.
      }
    };
  }

  return {
    listen() {
      oriel.on('endpoint.connected', guarded(connected));
      oriel.on('endpoint.message', guarded(heard));
      oriel.on('endpoint.gone', guarded(gone));
      oriel.on(
        'automation.changed',
        guarded(() => tools.changed()),
      );
    },
  };
}
