/**
 * The AI host, put together: the conversations, the engine, the class Electron's hook is given, and the line to
 * the main process. `main.ts` hands in Electron's parts; nothing here imports them, so the tests run all of
 * this with plain ones.
 *
 * Main owns every decision: the host asks it before a page is told that the model is there and before a
 * conversation starts, and takes from it which model to load and whose conversations are over. The host tells
 * main how the engine fares and whose text it is about to read. Each side checks what the other sends
 * (`protocol.ts`), and a message that is not the right shape is dropped without a word.
 *
 * Pure: Electron's base class, the engine, the port and the clock are handed in.
 */
import type { Engine } from './engine';
import { createPageModel, type ModelBase, type PageModelClass } from './page-model';
import {
  isCaller,
  isFromMain,
  type AskOp,
  type Caller,
  type FromHost,
  type HostModel,
} from './protocol';
import { createSessions } from './sessions';

/** How many questions may be with main at a time. A page that would make it more is told no. */
export const MAX_ASKS = 1024;
/** The longest name of what the engine computes on that main is told. */
const MAX_DEVICE_LENGTH = 64;

export interface HostDeps {
  readonly engine: Engine;
  /** Electron's `LanguageModelUtility`. */
  readonly Base: ModelBase;
  /** Sends a message to main. */
  readonly post: (message: FromHost) => void;
  /** Calls `then` once, `ms` from now. Returns a function that calls it off. */
  readonly after: (ms: number, then: () => void) => () => void;
}

export interface Host {
  /**
   * What Electron's hook is answered with when a document first reaches for the model: the class that speaks
   * for that document, or `null` when Electron's description of it cannot be read.
   */
  modelFor(details: unknown): PageModelClass | null;
  /** Takes a message of main's. */
  receive(data: unknown): void;
  /** Says that the host listens, loads the engine's own code and tells main how that went. */
  start(): Promise<void>;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The document Electron describes, in the protocol's words, or `null` when it is not one. */
export function callerOf(details: unknown): Caller | null {
  if (!isRecord(details)) {
    return null;
  }
  const caller = {
    webContentsId: details['webContentsId'],
    renderProcessId: details['renderProcessId'],
    frameToken: details['frameToken'],
    origin: details['securityOrigin'],
  };
  return isCaller(caller) ? caller : null;
}

export function createHost(deps: HostDeps): Host {
  const { engine } = deps;
  /** The questions that are with main, by id: what to do with the answer. */
  const asks = new Map<number, (allowed: boolean) => void>();
  let lastAsk = 0;
  /** The model main wants answers from. It is used once the engine's own code has loaded. */
  let wanted: HostModel | null = null;
  let started = false;

  function ask(op: AskOp, caller: Caller, signal?: AbortSignal): Promise<boolean> {
    return new Promise<boolean>((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      if (asks.size >= MAX_ASKS) {
        resolve(false);
        return;
      }
      lastAsk += 1;
      const id = lastAsk;
      const takenBack = (): void => {
        if (asks.delete(id)) {
          deps.post({ type: 'cancel', id });
          reject(signal?.reason);
        }
      };
      asks.set(id, (allowed) => {
        signal?.removeEventListener('abort', takenBack);
        resolve(allowed);
      });
      signal?.addEventListener('abort', takenBack, { once: true });
      deps.post({ type: 'ask', id, op, caller });
    });
  }

  const sessions = createSessions({
    engine,
    ask,
    working: (origin) => deps.post(origin === null ? { type: 'idle' } : { type: 'busy', origin }),
    modelFailed: () => deps.post({ type: 'engine', state: 'failed', problem: 'model' }),
    after: deps.after,
  });

  async function selftest(): Promise<void> {
    let ok = true;
    try {
      await engine.start();
    } catch {
      ok = false;
    }
    deps.post({ type: 'selftest', ok });
  }

  return {
    modelFor(details) {
      const caller = callerOf(details);
      return caller ? createPageModel(deps.Base, sessions, caller) : null;
    },

    receive(data) {
      if (!isFromMain(data)) {
        return;
      }
      switch (data.type) {
        case 'config':
          wanted = data.model;
          sessions.configure(started ? wanted : null);
          break;
        case 'answer': {
          const answer = asks.get(data.id);
          asks.delete(data.id);
          answer?.(data.allowed);
          break;
        }
        case 'revoke':
          sessions.revoke(data.origin, data.webContentsIds);
          break;
        case 'unload':
          void sessions.unload().catch(() => undefined);
          break;
        case 'selftest':
          void selftest();
          break;
      }
    },

    async start() {
      deps.post({ type: 'ready' });
      try {
        const device = (await engine.start()).slice(0, MAX_DEVICE_LENGTH) || 'unknown';
        started = true;
        deps.post({ type: 'engine', state: 'ready', device });
        sessions.configure(wanted);
      } catch {
        deps.post({ type: 'engine', state: 'failed', problem: 'native' });
      }
    },
  };
}
