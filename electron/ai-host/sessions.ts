/**
 * The conversations pages hold with the model, and everything they are held to.
 *
 * Electron hands the host whatever a page sends, as often and as large as the page likes: it neither queues nor
 * limits. So this module is where a page meets its limits: how much it may send, how many conversations it may
 * hold, how much of the engine's time it gets, and whether main lets it in at all. A conversation is plain data
 * (turns of text and their token counts), so it outlives the model in memory and costs nothing while it rests.
 *
 * The checks of translated sentences that main gives (`check`, `checks.ts`) take the same single line to the
 * engine, in a place of their own, and are held to the same: main hears whose text it is before the engine
 * reads it. A check keeps nothing once it is answered.
 *
 * Nothing a page sent, nothing main gave to check, and nothing the model wrote, is ever logged or put in an
 * error: every error that leaves this module says which rule was broken and no more.
 *
 * Pure: the engine, the line to main and the clock are handed in.
 */
import {
  CHECK_FORMAT,
  CHECK_MAX_TOKENS,
  CHECK_SCHEMA,
  checkTurns,
  readVerdict,
  type CheckTask,
  type Verdict,
} from './checks';
import type { Engine, Generated, Turn } from './engine';
import { createFairQueue, QUEUE_FULL, type Line, type QueueLimits } from './fair-queue';
import { dropToQuestion, turnsToDrop } from './history';
import { readMessages, wantsTextOnly } from './messages';
import type { AskOp, Caller, CheckFailure, HostModel } from './protocol';
import { readSchema, withinBounds, type Schema } from './schema';

/** How many conversations one page (one document) may hold at a time. */
export const MAX_CONVERSATIONS = 8;
/** How many one site may hold, over all its pages and frames. */
export const MAX_SITE_CONVERSATIONS = 64;
/** How many there may be in all. */
export const MAX_ALL_CONVERSATIONS = 256;
/** The tokens of the context that what a page sends may never take: they are the answer's. */
export const ANSWER_RESERVE = 1024;
/** How long the model stays in memory after the last piece of work. */
export const IDLE_UNLOAD_MS = 10 * 60_000;
/**
 * How much work may wait for the engine. A page may well ask a dozen things at once and wait for them all, so
 * the line is long enough for that, and no longer.
 */
export const QUEUE_LIMITS: QueueLimits = { perSite: 32, total: 128 };

/**
 * Why a call is turned down. A page never learns which: Electron tells it one and the same error for all of
 * them. They are for tests, and for whoever reads the host's log.
 * - `unavailable`: there is no model to answer with.
 * - `refused`: main said no.
 * - `input`: what the page sent is not what the model can take.
 * - `constraint`: the answer was to follow something the engine cannot hold it to.
 * - `too-large`: what the page sent does not fit in the context, even with every older turn gone.
 * - `too-many`: the page, or its site, holds as many conversations as it may.
 * - `busy`: too much work is waiting for the engine already.
 * - `gone`: the conversation is over.
 * - `stopped`: the page took its request back, or went away.
 * - `failed`: the engine could not write the answer.
 * - `answer`: the answer has a number outside the range its schema gives it, or a check's is no verdict.
 * - `screened`: a check's text is not plain text to the model's tokenizer.
 */
export type Refusal =
  | 'unavailable'
  | 'refused'
  | 'input'
  | 'constraint'
  | 'too-large'
  | 'too-many'
  | 'busy'
  | 'gone'
  | 'stopped'
  | 'failed'
  | 'answer'
  | 'screened';

const REFUSAL = 'Refusal';
const PREFIX = 'ai-host: ';

/** The error a refused call rejects with. Its message is the refusal and nothing else. */
export function refusal(why: Refusal): Error {
  const error = new Error(`${PREFIX}${why}`);
  error.name = REFUSAL;
  return error;
}

/** Whether an error is one of this module's own, and so holds nothing of a page's. */
export function isRefusal(error: unknown): error is Error {
  return error instanceof Error && error.name === REFUSAL;
}

/** What main is told of a check that was refused: its code, never a text. Any other refusal is `failed`. */
const CHECK_FAILURES: Readonly<Partial<Record<string, CheckFailure>>> = {
  screened: 'screened',
  unavailable: 'unavailable',
  busy: 'busy',
  stopped: 'stopped',
  gone: 'stopped',
  answer: 'answer',
};

/** How a check ended: with the model's verdict, or with why not. */
export type CheckResult = { readonly verdict: Verdict } | { readonly failure: CheckFailure };

/**
 * The line that checks wait in: one of its own, which no origin can be. The engine's time is shared between
 * it and the sites' lines as between sites: the checks of every page together take one place in the order.
 */
export const CHECK_LINE: unique symbol = Symbol('checks');

export interface SessionsDeps {
  readonly engine: Engine;
  /**
   * Asks main whether a page may. Resolves with main's answer. Rejects when the signal fires first, and then
   * main is told that no answer is wanted.
   */
  readonly ask: (op: AskOp, caller: Caller, signal?: AbortSignal) => Promise<boolean>;
  /**
   * Asks main whether the engine may read the model's file now. Main looks at the file before it answers: the
   * model is let go of when nobody asks for a while, and the file may be another by the time it is read again.
   */
  readonly mayLoad: () => Promise<boolean>;
  /**
   * Tells main which site the engine is about to work for. Resolves once main has heard: until then the engine
   * reads none of the site's text.
   */
  readonly working: (origin: string) => Promise<void>;
  /** Tells main that the engine has finished the work it said it was about to do. */
  readonly rested: () => void;
  /** The engine could not put the model in memory. From then on nobody is answered, until main names a model. */
  readonly modelFailed: () => void;
  /** Calls `then` once, `ms` from now. Returns a function that calls it off. */
  readonly after: (ms: number, then: () => void) => () => void;
}

export interface PromptOptions {
  /** What the answer must follow, as the page gave it. `undefined` or `null`: any text. */
  readonly constraint?: unknown;
  readonly signal?: AbortSignal;
  /**
   * Called with each piece of the answer as it is written. An answer that has to be checked once it is whole
   * (a number with a range) comes in one piece, after the check.
   */
  readonly onText?: (text: string) => void;
}

/** One conversation, as the class that meets Electron uses it. What a page sent goes in as it came. */
export interface Conversation {
  /** The tokens of the context that are taken. */
  usage(): number;
  /** The tokens the context holds. */
  window(): number;
  /** Adds turns without asking for an answer. */
  append(input: unknown, signal?: AbortSignal): Promise<void>;
  /** Adds turns and resolves with the model's answer to them. A prompt that does not end well changes nothing. */
  prompt(input: unknown, options?: PromptOptions): Promise<string>;
  /** How many tokens these turns would take. */
  measure(input: unknown, signal?: AbortSignal): Promise<number>;
  /** A second conversation that starts where this one stands. It counts as one of the page's. */
  clone(signal?: AbortSignal): Conversation;
  /** Ends the conversation and stops whatever it is waiting for. */
  destroy(): void;
}

export interface Sessions {
  /** The model to answer with from now on. `null`, or another model: every conversation is over. */
  configure(model: HostModel | null): void;
  availability(caller: Caller, options: unknown): Promise<'available' | 'unavailable'>;
  /** Starts a conversation. `options`: what the page passed to `create`, as Electron hands it over. */
  create(caller: Caller, options: unknown): Promise<Conversation>;
  /** The person took this site's permission away: its conversations in these tabs are over. */
  revoke(origin: string, webContentsIds: readonly number[]): void;
  /** Lets go of the model in memory. Conversations stay. */
  unload(): Promise<void>;
  /**
   * Puts the model in memory now, when its turn comes, as the first conversation would have it done, and
   * resolves with whether it is there. It reads no page's text, so it is nobody's work.
   */
  warm(): Promise<boolean>;
  /**
   * Checks a sentence of a translated page when its turn in the checks' line comes: work of Oriel's own, on
   * text of `task.origin`. Only a model of Gemma 4's way of writing checks. Main hears the site's name first,
   * the whole user turn is screened, and the model answers without chance in a conversation of its own, which
   * is forgotten then. Never rejects. A check is written nowhere and logged nowhere.
   */
  check(task: CheckTask, signal: AbortSignal): Promise<CheckResult>;
}

interface State {
  /** A number no other conversation has, for as long as the host runs. The engine is told it. */
  readonly id: number;
  readonly page: Page;
  readonly system: Turn | null;
  turns: readonly Turn[];
  /** The tokens of each of `turns` by itself. */
  costs: readonly number[];
  usage: number;
  over: boolean;
  /** Stops the work this conversation has in the line or under way. */
  readonly stops: Set<AbortController>;
}

interface Page {
  readonly key: string;
  readonly caller: Caller;
  readonly conversations: Set<State>;
  /**
   * Conversations that are being made, each with what stops its making. They count towards what the page may
   * hold from the moment they are asked for, and towards what its site and the host may hold only once main
   * has let the page in: one that waits for the person's answer takes no place from a page that has it.
   */
  readonly making: Set<AbortController>;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * What tells one document from another. The origin is part of it, so that a frame which came to hold a
 * document of another site is another page here, with nothing of the first one's.
 */
const keyOf = (caller: Caller): string =>
  `${caller.renderProcessId}:${caller.frameToken}:${caller.origin}`;

const sameModel = (a: HostModel | null, b: HostModel | null): boolean =>
  a === b ||
  (a !== null &&
    b !== null &&
    a.path === b.path &&
    a.format === b.format &&
    a.contextTokens === b.contextTokens);

const withSystem = (system: Turn | null, turns: readonly Turn[]): readonly Turn[] =>
  system ? [system, ...turns] : turns;

/** A signal that fires when the page's does, or when `stop` does. */
const eitherOf = (page: AbortSignal | undefined, stop: AbortController): AbortSignal =>
  page ? AbortSignal.any([page, stop.signal]) : stop.signal;

/** What a call that did not end well rejects with: the rule that was broken, whatever was thrown. */
function reasonOf(error: unknown, signal: AbortSignal): Error {
  if (isRefusal(error)) {
    return error;
  }
  if (signal.aborted) {
    // Ended from in here, the reason says why. Anything else is the page's own doing.
    return isRefusal(signal.reason) ? signal.reason : refusal('stopped');
  }
  if (error instanceof Error && error.message === QUEUE_FULL) {
    return refusal('busy');
  }
  return refusal('failed');
}

/** What a page sent, as turns, or the refusal it gets. */
function turnsOf(
  input: unknown,
  opening: boolean,
): { readonly turns: readonly Turn[]; readonly prefix: boolean } {
  const read = readMessages(input, opening);
  if (!read.ok) {
    throw refusal('input');
  }
  return read;
}

/** The schema an answer is to follow, and whether the answer must be checked against it once it is whole. */
function schemaOf(constraint: unknown): {
  readonly schema: Schema | null;
  readonly bounded: boolean;
} {
  if (constraint === undefined || constraint === null) {
    return { schema: null, bounded: false };
  }
  const read = readSchema(constraint);
  if (!read.ok) {
    // A regular expression ends here too: it is no schema.
    throw refusal('constraint');
  }
  return read;
}

/** Whether a finished answer is JSON whose numbers are inside their ranges. */
function keepsToRanges(schema: Schema, generated: Generated): boolean {
  if (generated.stop !== 'done') {
    return false;
  }
  try {
    return withinBounds(schema, JSON.parse(generated.text));
  } catch {
    return false;
  }
}

export function createSessions(deps: SessionsDeps): Sessions {
  const { engine } = deps;
  const queue = createFairQueue(QUEUE_LIMITS);
  /** Pages that hold or are making a conversation, by renderer process, frame and origin. */
  const pages = new Map<string, Page>();
  /** How many conversations each site holds, with those main has let it start making. */
  const held = new Map<string, number>();
  let all = 0;
  /** The question "may this page know?" that is with main, by page: a page that asks again waits for the same answer. */
  const asking = new Map<string, Promise<boolean>>();
  let model: HostModel | null = null;
  /** The model the engine has in memory, as far as anybody here knows. `null`: none, or it was let go of. */
  let inMemory: HostModel | null = null;
  let callOffUnload = (): void => undefined;
  /** Counts the conversations there have been: each is told from every other by its number. */
  let lastConversation = 0;
  /** What stops each check that waits for its turn or is under way. */
  const checks = new Set<AbortController>();

  function pageOf(caller: Caller): Page {
    const key = keyOf(caller);
    let page = pages.get(key);
    if (!page) {
      page = { key, caller, conversations: new Set(), making: new Set() };
      pages.set(key, page);
    }
    return page;
  }

  function forget(page: Page): void {
    if (!page.conversations.size && !page.making.size) {
      pages.delete(page.key);
    }
  }

  /** Refuses when a page holds, with those it is making, as many conversations as it may. */
  function roomOn(page: Page): void {
    if (page.conversations.size + page.making.size >= MAX_CONVERSATIONS) {
      forget(page);
      throw refusal('too-many');
    }
  }

  /**
   * Takes a place for one more conversation of a page that main has let in, or refuses: a site and the host
   * each hold so many.
   */
  function takePlace(page: Page): void {
    const { origin } = page.caller;
    const ofSite = held.get(origin) ?? 0;
    if (ofSite >= MAX_SITE_CONVERSATIONS || all >= MAX_ALL_CONVERSATIONS) {
      throw refusal('too-many');
    }
    held.set(origin, ofSite + 1);
    all += 1;
  }

  function givePlace(page: Page): void {
    const { origin } = page.caller;
    const ofSite = (held.get(origin) ?? 1) - 1;
    if (ofSite > 0) {
      held.set(origin, ofSite);
    } else {
      held.delete(origin);
    }
    all -= 1;
  }

  function end(state: State): void {
    if (state.over) {
      return;
    }
    state.over = true;
    for (const stop of state.stops) {
      stop.abort(refusal('gone'));
    }
    state.stops.clear();
    state.page.conversations.delete(state);
    givePlace(state.page);
    forget(state.page);
  }

  /**
   * Ends a page's conversations, and those it is making: these reject with `why`. (A set and a map may lose
   * entries while they are gone through.)
   */
  function endPage(page: Page, why: Refusal): void {
    for (const stop of page.making) {
      stop.abort(refusal(why));
    }
    for (const state of page.conversations) {
      end(state);
    }
  }

  function endAll(why: Refusal): void {
    for (const page of pages.values()) {
      endPage(page, why);
    }
  }

  function letGo(): Promise<void> {
    callOffUnload();
    return queue.run('', () => {
      inMemory = null;
      return engine.unload();
    });
  }

  /** The model is let go once nothing has been asked of it for a while. Every piece of work starts the wait anew. */
  function restAfterWork(): void {
    callOffUnload();
    callOffUnload = deps.after(IDLE_UNLOAD_MS, () => {
      void letGo().catch(() => undefined);
    });
  }

  /**
   * The model in memory, or the refusal: a file the engine cannot read answers nobody from then on.
   *
   * The engine reads the file only after main has said that it may. Main looked at the file when it named it,
   * but the model is let go of when nobody asks for a while, and whoever asks next has it read again: by then
   * the file may be another one.
   */
  async function loaded(): Promise<HostModel> {
    const using = model;
    if (!using) {
      throw refusal('unavailable');
    }
    if (inMemory === using) {
      return using;
    }
    const allowed = await deps.mayLoad().catch(() => false);
    if (!allowed || model !== using) {
      // Not the checked file any more, or main named another model, or none, in the meantime. Main says what
      // follows from that: the model it names next is the one to answer with.
      throw refusal('unavailable');
    }
    try {
      await engine.load(using);
    } catch {
      if (model === using) {
        model = null;
        endAll('unavailable');
        deps.modelFailed();
      }
      throw refusal('unavailable');
    }
    inMemory = using;
    if (model !== using) {
      // Main named another model, or none, while this one loaded.
      throw refusal('unavailable');
    }
    return using;
  }

  /**
   * Does a piece of the engine's work for a site when its turn comes, with the model in memory. Main is told
   * whose text the engine is about to read, and has heard it before the engine reads a word: it knows whom the
   * host died for should it die. Loading the model reads no page's text, so it is nobody's.
   *
   * `line`: where the work waits for its turn, the site's own line unless it is said. The site that main is
   * told of is `origin` all the same. `fits`: whether the model in use may do this work at all; when it may
   * not, the work is refused before the model is loaded for it.
   */
  function work<T>(
    origin: string,
    signal: AbortSignal,
    task: (using: HostModel) => Promise<T>,
    line: Line = origin,
    fits: (named: HostModel) => boolean = () => true,
  ): Promise<T> {
    return queue.run(
      line,
      async () => {
        signal.throwIfAborted();
        // `loaded` takes the model in use at once, before it waits for anything: the one looked at here.
        if (model && !fits(model)) {
          throw refusal('unavailable');
        }
        const using = await loaded();
        signal.throwIfAborted();
        await deps.working(origin);
        try {
          // The page may have gone while main was told.
          signal.throwIfAborted();
          return await task(using);
        } finally {
          deps.rested();
          restAfterWork();
        }
      },
      signal,
    );
  }

  /** The tokens of each turn by itself. One after the other: the engine does one thing at a time. */
  async function costsOf(turns: readonly Turn[]): Promise<number[]> {
    const costs: number[] = [];
    for (const turn of turns) {
      costs.push(await engine.count([turn]));
    }
    return costs;
  }

  /**
   * The turns of a conversation that stay when `added` joins them, so that all of it fits and room is left for
   * an answer. The oldest go first; the system prompt and what was just sent never go.
   */
  async function makeRoom(
    state: State,
    added: readonly Turn[],
    using: HostModel,
  ): Promise<{
    readonly kept: readonly Turn[];
    readonly costs: readonly number[];
    readonly total: number;
  }> {
    const budget = using.contextTokens - ANSWER_RESERVE;
    const fixed = await engine.count(withSystem(state.system, added));
    const first = turnsToDrop(state.costs, fixed, budget);
    if (first === null) {
      throw refusal('too-large');
    }
    let drop = dropToQuestion(state.turns, first);
    // Counted as a whole each time round, since a turn's own count is a little more than it adds to a
    // conversation: the sum of the counts can say "too much" of what in fact fits, never the other way.
    for (;;) {
      const kept = state.turns.slice(drop);
      const total = await engine.count(withSystem(state.system, [...kept, ...added]));
      if (total <= budget) {
        return { kept, costs: state.costs.slice(drop), total };
      }
      if (!kept.length) {
        throw refusal('too-large');
      }
      drop = dropToQuestion(state.turns, drop + 1);
    }
  }

  function conversationOf(state: State): Conversation {
    /** Does a piece of work for this conversation: it ends when the page's signal fires, or the conversation does. */
    async function during<T>(
      page: AbortSignal | undefined,
      task: (using: HostModel, signal: AbortSignal) => Promise<T>,
    ): Promise<T> {
      if (state.over) {
        throw refusal('gone');
      }
      const stop = new AbortController();
      const signal = eitherOf(page, stop);
      state.stops.add(stop);
      try {
        return await work(state.page.caller.origin, signal, (using) => task(using, signal));
      } catch (error) {
        throw reasonOf(error, signal);
      } finally {
        state.stops.delete(stop);
      }
    }

    return {
      usage: () => state.usage,
      window: () => model?.contextTokens ?? 0,

      async append(input, signal) {
        const { turns: added, prefix } = turnsOf(input, false);
        if (prefix) {
          throw refusal('input');
        }
        if (!added.length) {
          return;
        }
        await during(signal, async (using, stop) => {
          const { kept, costs, total } = await makeRoom(state, added, using);
          const addedCosts = await costsOf(added);
          stop.throwIfAborted();
          state.turns = [...kept, ...added];
          state.costs = [...costs, ...addedCosts];
          state.usage = total;
        });
      },

      async prompt(input, options = {}) {
        const read = turnsOf(input, false);
        if (!read.turns.length) {
          throw refusal('input');
        }
        // The answer goes on from the assistant's last words when the page marked them so.
        const added = read.prefix ? read.turns.slice(0, -1) : read.turns;
        const prefix = read.prefix ? (read.turns.at(-1)?.text ?? '') : '';
        const { schema, bounded } = schemaOf(options.constraint);
        if (schema && read.prefix) {
          // JSON that starts in the page's own words cannot be held to a schema from its first letter.
          throw refusal('constraint');
        }
        return during(options.signal, async (using, signal) => {
          // Room is made for all the page sent, the words the answer goes on from included: they are in the
          // context like every other turn.
          const { kept, costs, total } = await makeRoom(state, read.turns, using);
          signal.throwIfAborted();
          const generated = await engine.generate(withSystem(state.system, [...kept, ...added]), {
            conversation: state.id,
            signal,
            schema,
            maxTokens: using.contextTokens - total,
            prefix,
            greedy: false,
            onText: (text) => {
              if (!bounded && !signal.aborted) {
                options.onText?.(text);
              }
            },
          });
          // Stopped by the page or from in here: the signal says which.
          signal.throwIfAborted();
          if (generated.stop === 'abort') {
            throw refusal('stopped');
          }
          if (schema && bounded && !keepsToRanges(schema, generated)) {
            throw refusal('answer');
          }
          const answer: Turn = { role: 'assistant', text: prefix + generated.text };
          const turns = [...kept, ...added, answer];
          const allCosts = [...costs, ...(await costsOf([...added, answer]))];
          const usage = await engine.count(withSystem(state.system, turns));
          // Stopped in these last moments, the conversation is still as it was before the page asked.
          signal.throwIfAborted();
          state.turns = turns;
          state.costs = allCosts;
          state.usage = usage;
          if (bounded) {
            options.onText?.(generated.text);
          }
          return generated.text;
        });
      },

      async measure(input, signal) {
        const { turns } = turnsOf(input, false);
        if (!turns.length) {
          return 0;
        }
        return during(signal, () => engine.count(turns));
      },

      clone(signal) {
        if (state.over) {
          throw refusal('gone');
        }
        if (signal?.aborted) {
          throw refusal('stopped');
        }
        const { page } = state;
        roomOn(page);
        takePlace(page);
        lastConversation += 1;
        const copy: State = {
          id: lastConversation,
          page,
          system: state.system,
          turns: state.turns,
          costs: state.costs,
          usage: state.usage,
          over: false,
          stops: new Set(),
        };
        page.conversations.add(copy);
        return conversationOf(copy);
      },

      destroy: () => end(state),
    };
  }

  return {
    configure(next) {
      if (sameModel(model, next)) {
        return;
      }
      model = next;
      endAll('unavailable');
      // A check is for the model main named when it gave it: those that wait end, and the one under way.
      for (const stop of checks) {
        stop.abort(refusal('stopped'));
      }
      void letGo().catch(() => undefined);
    },

    async availability(caller, options) {
      if (!model || !wantsTextOnly(options)) {
        return 'unavailable';
      }
      const key = keyOf(caller);
      let asked = asking.get(key);
      if (!asked) {
        asked = deps
          .ask('availability', caller)
          .catch(() => false)
          .finally(() => asking.delete(key));
        asking.set(key, asked);
      }
      // The model may have gone while main thought about it.
      return (await asked) && model ? 'available' : 'unavailable';
    },

    async create(caller, options) {
      if (!model) {
        throw refusal('unavailable');
      }
      if (!wantsTextOnly(options)) {
        throw refusal('input');
      }
      const record = isRecord(options) ? options : {};
      const pageSignal = record['signal'] instanceof AbortSignal ? record['signal'] : undefined;
      const opening = turnsOf(record['initialPrompts'] ?? [], true);
      if (opening.prefix) {
        throw refusal('input');
      }
      const system = opening.turns[0]?.role === 'system' ? opening.turns[0] : null;
      const turns = system ? opening.turns.slice(1) : opening.turns;

      const page = pageOf(caller);
      roomOn(page);
      const stop = new AbortController();
      const signal = eitherOf(pageSignal, stop);
      page.making.add(stop);
      let placed = false;
      try {
        if (!(await deps.ask('create', caller, signal))) {
          throw refusal('refused');
        }
        // Main may have waited for the person. Only a page that was let in takes a place of its site's and of
        // the host's: one that nobody has answered yet keeps none from the pages that were.
        takePlace(page);
        placed = true;
        lastConversation += 1;
        const state: State = {
          id: lastConversation,
          page,
          system,
          turns,
          costs: [],
          usage: 0,
          over: false,
          stops: new Set(),
        };
        // Also with nothing to count: `create` resolves once the model is in memory, as in Chrome.
        await work(caller.origin, signal, async (using) => {
          if (!system && !turns.length) {
            return;
          }
          const total = await engine.count(withSystem(system, turns));
          if (total > using.contextTokens - ANSWER_RESERVE) {
            throw refusal('too-large');
          }
          state.costs = await costsOf(turns);
          state.usage = total;
        });
        // The person may have taken the permission back, or the model may have gone, while this was made.
        signal.throwIfAborted();
        page.conversations.add(state);
        return conversationOf(state);
      } catch (error) {
        if (placed) {
          givePlace(page);
        }
        throw reasonOf(error, signal);
      } finally {
        page.making.delete(stop);
        forget(page);
      }
    },

    revoke(origin, webContentsIds) {
      for (const page of pages.values()) {
        if (page.caller.origin === origin && webContentsIds.includes(page.caller.webContentsId)) {
          endPage(page, 'refused');
        }
      }
    },

    unload: letGo,

    warm() {
      return queue
        .run('', async () => {
          await loaded();
          // Nobody may ever ask for it: it is let go of after the same while as after a piece of work.
          restAfterWork();
          return true;
        })
        .catch(() => false);
    },

    async check(task, signal) {
      const stop = new AbortController();
      const both = AbortSignal.any([signal, stop.signal]);
      checks.add(stop);
      try {
        const verdict = await work(
          task.origin,
          both,
          async (using): Promise<Verdict> => {
            const turns = checkTurns(task);
            const [, asked] = turns;
            // Native code reads the site's text from here on: main knows whose it is.
            if (!(await engine.ordinary(asked.text))) {
              throw refusal('screened');
            }
            both.throwIfAborted();
            const total = await engine.count(turns);
            if (total > using.contextTokens - ANSWER_RESERVE) {
              throw refusal('too-large');
            }
            both.throwIfAborted();
            // A conversation of its own, which nothing else is ever answered in, and nothing here keeps.
            lastConversation += 1;
            const generated = await engine.generate(turns, {
              conversation: lastConversation,
              signal: both,
              schema: CHECK_SCHEMA,
              maxTokens: Math.min(CHECK_MAX_TOKENS, using.contextTokens - total),
              prefix: '',
              greedy: true,
              onText: () => undefined,
            });
            both.throwIfAborted();
            if (generated.stop === 'abort') {
              throw refusal('stopped');
            }
            const read = generated.stop === 'done' ? readVerdict(generated.text) : null;
            if (!read) {
              throw refusal('answer');
            }
            return read;
          },
          CHECK_LINE,
          (named) => named.format === CHECK_FORMAT,
        );
        return { verdict };
      } catch (error) {
        const reason = reasonOf(error, both);
        return { failure: CHECK_FAILURES[reason.message.slice(PREFIX.length)] ?? 'failed' };
      } finally {
        checks.delete(stop);
      }
    },
  };
}
