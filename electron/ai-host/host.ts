/**
 * The AI host, put together: the conversations, the engine, the class Electron's hook is given, and the line to
 * the main process. `main.ts` hands in Electron's parts; nothing here imports them, so the tests run all of
 * this with plain ones.
 *
 * Main owns every decision: the host asks it before a page is told that the model is there, before a
 * conversation starts and before the engine reads the model's file, and takes from it which model to load and
 * whose conversations are over. Main also gives the host work of Oriel's own, the check of a translated
 * sentence (`task`), and takes back what it no longer wants (`drop`): every task is answered once, with
 * `done` or `failed`. The host tells main how the engine fares and whose text it is about to read,
 * and waits until main has heard that. Each side checks what the other sends (`protocol.ts`), and a message
 * that is not the right shape is dropped without a word.
 *
 * Pure: Electron's base class, the engine, the port and the clock are handed in.
 */
import type { Engine } from './engine';
import { createPageModel, type ModelBase, type PageModelClass } from './page-model';
import {
  isCaller,
  isFromMain,
  MAX_ASKS,
  MAX_CHECKS,
  type AskOp,
  type Caller,
  type EnginePhase,
  type FromHost,
  type FromMain,
  type HostModel,
} from './protocol';
import { createSessions, type CheckResult } from './sessions';

/**
 * How many questions of one site's pages may be with main at a time: what eight of its documents can ask at
 * once. A site that would make it more is told no, and so is any page once `MAX_ASKS` wait in all. A question
 * waits for as long as the person takes to answer, so without this one site's pages could take every place.
 */
export const MAX_SITE_ASKS = 64;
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

/**
 * An engine that says to main when it sets about a model's file and when it is done with it, well or not
 * (`phase`). Main gives each a time to be done in: nobody asks a host that works for no site whether it is
 * there, and reading a file is where native code may never come back. The host does one piece of the engine's
 * work at a time (`sessions.ts`), so main hears of one such thing at a time.
 */
export function phasedEngine(engine: Engine, post: (message: FromHost) => void): Engine {
  async function during(phase: EnginePhase, work: () => Promise<void>): Promise<void> {
    post({ type: 'phase', phase, done: false });
    try {
      await work();
    } finally {
      post({ type: 'phase', phase, done: true });
    }
  }
  return {
    start: () => engine.start(),
    load: (model) => during('load', () => engine.load(model)),
    unload: () => during('unload', () => engine.unload()),
    count: (turns) => engine.count(turns),
    ordinary: (text) => engine.ordinary(text),
    generate: (turns, options) => engine.generate(turns, options),
    progress: () => engine.progress(),
  };
}

export function createHost(deps: HostDeps): Host {
  const engine = phasedEngine(deps.engine, deps.post);
  /** The questions that are with main, by id: what to do with the answer. */
  const asks = new Map<number, (allowed: boolean) => void>();
  /** How many of them each site's pages have put. */
  const asksOf = new Map<string, number>();
  let lastAsk = 0;
  /** The model main wants answers from. It is used once the engine's own code has loaded. */
  let wanted: HostModel | null = null;
  let started = false;
  /** The checks main has given that are not answered yet, by id: what stops each. `MAX_CHECKS` at most. */
  const checks = new Map<number, AbortController>();

  /**
   * Puts a question to main and resolves with the answer. `site`: the origin of the page that asks, which
   * counts against what one site and all pages may have waiting; `null` for a question of the host's own,
   * which is never turned away. Rejects when the signal fires first, and then main is told that no answer is
   * wanted.
   */
  function put(
    question: (id: number) => FromHost,
    site: string | null,
    signal?: AbortSignal,
  ): Promise<boolean> {
    return new Promise<boolean>((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason);
        return;
      }
      const ofSite = site === null ? 0 : (asksOf.get(site) ?? 0);
      if (site !== null && (asks.size >= MAX_ASKS || ofSite >= MAX_SITE_ASKS)) {
        resolve(false);
        return;
      }
      lastAsk += 1;
      const id = lastAsk;
      /** Takes the question off the books. `false`: it was answered or taken back already. */
      const settled = (): boolean => {
        if (!asks.delete(id)) {
          return false;
        }
        signal?.removeEventListener('abort', takenBack);
        if (site !== null) {
          const left = (asksOf.get(site) ?? 1) - 1;
          if (left > 0) {
            asksOf.set(site, left);
          } else {
            asksOf.delete(site);
          }
        }
        return true;
      };
      const takenBack = (): void => {
        if (settled()) {
          deps.post({ type: 'cancel', id });
          reject(signal?.reason);
        }
      };
      asks.set(id, (allowed) => {
        if (settled()) {
          resolve(allowed);
        }
      });
      if (site !== null) {
        asksOf.set(site, ofSite + 1);
      }
      signal?.addEventListener('abort', takenBack, { once: true });
      deps.post(question(id));
    });
  }

  /** How far the engine has got, as a number main takes: main drops an answer that holds anything else. */
  function reached(): number {
    try {
      const progress = engine.progress();
      return Number.isSafeInteger(progress) && progress >= 0 ? progress : 0;
    } catch {
      return 0;
    }
  }

  const ask = (op: AskOp, caller: Caller, signal?: AbortSignal): Promise<boolean> =>
    put((id) => ({ type: 'ask', id, op, caller }), caller.origin, signal);

  const sessions = createSessions({
    engine,
    ask,
    mayLoad: () => put((id) => ({ type: 'load', id }), null),
    async working(origin) {
      // Whatever main answers, it has heard: the answer is its word that it knows whose text comes next.
      await put((id) => ({ type: 'busy', id, origin }), null);
    },
    rested: () => deps.post({ type: 'idle' }),
    modelFailed: () => deps.post({ type: 'engine', state: 'failed', problem: 'model' }),
    after: deps.after,
  });

  /** Tells main how a check ended: its verdict, or why it has none. Never a text but the better sentence. */
  function answerCheck(id: number, result: CheckResult): void {
    if ('failure' in result) {
      deps.post({ type: 'failed', id, why: result.failure });
    } else if (result.verdict.ok) {
      deps.post({ type: 'done', id, ok: true });
    } else {
      deps.post({ type: 'done', id, ok: false, better: result.verdict.better });
    }
  }

  /**
   * Takes a check of main's. One more than `MAX_CHECKS`, or one whose id is taken, is answered `busy` at once;
   * every other is answered once it ends, however it ends.
   */
  function takeCheck(task: Extract<FromMain, { type: 'task' }>): void {
    const { id } = task;
    if (checks.size >= MAX_CHECKS || checks.has(id)) {
      deps.post({ type: 'failed', id, why: 'busy' });
      return;
    }
    const stop = new AbortController();
    checks.set(id, stop);
    void sessions
      .check(task, stop.signal)
      // `check` never rejects: it ends every error in a code itself. Should that ever change, the task is still
      // answered, and once, and its place given back.
      .catch((): CheckResult => ({ failure: 'failed' }))
      .then((result) => {
        checks.delete(id);
        answerCheck(id, result);
      });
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
        case 'answer':
          asks.get(data.id)?.(data.allowed);
          break;
        case 'revoke':
          sessions.revoke(data.origin, data.webContentsIds);
          break;
        case 'unload':
          void sessions.unload().catch(() => undefined);
          break;
        case 'ping':
          deps.post({ type: 'pong', progress: reached() });
          break;
        case 'warm':
          void sessions.warm().then((ok) => deps.post({ type: 'warmed', ok }));
          break;
        case 'task':
          takeCheck(data);
          break;
        case 'drop':
          // Each is still answered, with `stopped`, unless it had its answer already.
          for (const id of data.ids) {
            checks.get(id)?.abort();
          }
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
