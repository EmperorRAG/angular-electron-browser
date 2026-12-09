/**
 * One tab's run: the page's text read, translated batch by batch and written back, from the top of the page
 * down, and afterwards the doubtful sentences checked by the model, one after another.
 *
 * - `collect` until the page says `done`, `MAX_COLLECTS` calls a run at most: past that, the page counts as read
 *   in part. A `collect` may give no unit and not be done (the script's walk ran out of time): it is called
 *   again.
 * - Each unit goes as plain text when it is one text and no element, as Oriel's markup when it can be encoded
 *   within `MAX_TEXT_LENGTH`, and otherwise text by text. A unit whose markup comes back in a form `decode`
 *   refuses goes again text by text. A plain text, and each text of a unit that goes text by text, keeps its
 *   white space at its start and its end aside, and gets it back round its translation; a text of white space
 *   alone is not sent, and is written as it was.
 * - What the engine is sent is measured as it is sent. A text longer than `MAX_TEXT_LENGTH` is not sent, its
 *   unit stays as it is, and the page counts as read in part. The engine gets batches of at most
 *   `MAX_BATCH_TEXTS` texts and `MAX_BATCH_LENGTH` characters, plain and markup in calls of their own (`html`
 *   is one flag a call), in the order of the page. As a batch comes back, the units it finished are written, in
 *   the page's order, and counted: a unit whose texts go in more than one call is written, whole, once its
 *   last text is back.
 * - A page call that answers `null` is made again after a pause; three in a row and the page has failed.
 * - A run that starts after a run that failed begins with a `restore`, and goes on only once the page has said
 *   that it put everything back: the script then reads the page from the top again, and the blocks the failed
 *   run had read and never written are read again too.
 * - The check runs beside the translation and never holds it up: the run ends when the page is written, and
 *   the checks of its last batch go on after. One check at a time, and a stop ends them.
 *
 * Nothing here is logged: neither a page's text nor a translation. Pure: no Electron, no Node.
 */
import { MAX_BATCH_LENGTH, MAX_BATCH_TEXTS, MAX_TEXT_LENGTH } from '../../engines/engine-protocol';
import type { Check, CheckVerdict, Doubtful } from '../ai/check-types';
import type { Timers } from '../ipc/throttle';
import { canEncode, decode, encode, isPlain } from './inline-markup';
import type {
  Applied,
  Collected,
  EngineAnswer,
  EngineClient,
  EngineFailure,
  Part,
  Unit,
  Write,
} from './types';

/** A page that answers `null` this many times in a row has failed. */
export const PAGE_TRIES = 3;
/** How long to wait before a page call that answered `null` is made again. */
export const PAGE_RETRY_MS = 300;
/** The most `collect` calls of one run: past them, the page counts as read in part. */
export const MAX_COLLECTS = 400;

/** The page, as one run calls it: bound to its document's token, and silent once the run is stopped. */
export interface JobPage {
  collect(): Promise<Collected | null>;
  apply(writes: readonly Write[]): Promise<Applied | null>;
  /** Puts back what was written: `true` once the page says that it did. */
  restore(): Promise<boolean>;
}

/** What a run has done so far: the counts of `TabTranslation`. */
export interface JobCounts {
  readonly done: number;
  readonly total: number;
  readonly partial: boolean;
  readonly checked: number;
  readonly changed: number;
}

export type JobEnd =
  | { readonly kind: 'translated'; readonly partial: boolean }
  | { readonly kind: 'failed'; readonly problem: 'files' | 'engine' | 'page' }
  /** The signal: whoever stopped the run says what comes next. */
  | { readonly kind: 'stopped' };

export interface TabJobDeps {
  readonly from: string;
  readonly to: string;
  /** The tab's page, for the check: main finds the tab and its site from it. */
  readonly webContentsId: number;
  /** The address the tab had when the run began: the check is for that site alone. */
  readonly url: string;
  readonly page: JobPage;
  /** Begin with a `restore`: a run before this one failed in the same document. */
  readonly restoreFirst: boolean;
  readonly engine: EngineClient;
  /** `null`: no check in this run. */
  readonly check: Check | null;
  /** Whether the check's switch is on, asked at the moment a check would be picked or sent. */
  readonly checkOn: () => boolean;
  readonly doubtful: Doubtful;
  /** Takes one of the document's checks: `false` when none are left. */
  readonly takeCheck: () => boolean;
  readonly timers: Timers;
  readonly signal: AbortSignal;
  /** Called with the counts whenever one of them has changed, also after the run has ended. */
  progress(counts: JobCounts): void;
}

/** A text for the engine, with whether it is Oriel's markup. */
interface Ask {
  readonly html: boolean;
  readonly text: string;
}

/** A text with its white space at the start and at the end kept aside. */
interface Aside {
  readonly lead: string;
  readonly core: string;
  readonly trail: string;
}

/** A text of the page as it goes to the engine: its ask, or `null` when it is written as it was. */
interface Piece {
  readonly text: Aside;
  readonly ask: number | null;
}

/** How one unit goes to the engine. */
type Plan =
  /** One text: its answer is the unit's text. */
  | {
      readonly mode: 'plain';
      readonly unit: Unit;
      readonly piece: Piece & { readonly ask: number };
    }
  /** Oriel's markup: its answer is decoded. */
  | { readonly mode: 'markup'; readonly unit: Unit; readonly ask: number }
  /** Text by text. */
  | { readonly mode: 'texts'; readonly unit: Unit; readonly pieces: readonly Piece[] };

/** A sentence that went as plain text, for the check: as it was sent, and its white space. */
interface Sentence {
  readonly id: number;
  readonly source: string;
  readonly translation: string;
  readonly lead: string;
  readonly trail: string;
}

const STOP = Symbol('stop');
const FAIL = Symbol('fail');
const OVER = Symbol('over');

const textsOf = (parts: readonly Part[]): string[] =>
  parts.filter((part): part is string => typeof part === 'string');

/** `text`'s white space at its start and its end, and what lies between. Linear in the text's length. */
export function aside(text: string): Aside {
  const start = text.length - text.trimStart().length;
  const end = Math.max(start, text.trimEnd().length);
  return { lead: text.slice(0, start), core: text.slice(start, end), trail: text.slice(end) };
}

/** The translation of a text that was sent without its white space, with that white space back round it. */
const around = (text: Aside, translation: string): string => text.lead + translation + text.trail;

/**
 * The plan of each unit, and the texts it sends, in the page's order. Units that send nothing are left out:
 * their text stays as it is. `cut`: a unit was left as it is because a text of it is too long to send.
 */
export function planUnits(
  units: readonly Unit[],
  textByText: ReadonlySet<number> = new Set(),
): { readonly plans: readonly Plan[]; readonly asks: readonly Ask[]; readonly cut: boolean } {
  const plans: Plan[] = [];
  const asks: Ask[] = [];
  let cut = false;
  const ask = (text: string, html: boolean): number => asks.push({ html, text }) - 1;
  for (const unit of units) {
    const { parts } = unit;
    if (!textByText.has(unit.id) && isPlain(parts)) {
      const text = aside(parts[0] as string);
      if (text.core.length > MAX_TEXT_LENGTH) {
        cut = true;
      } else if (text.core !== '') {
        plans.push({ mode: 'plain', unit, piece: { text, ask: ask(text.core, false) } });
      }
      continue;
    }
    if (!textByText.has(unit.id) && canEncode(parts)) {
      const markup = encode(parts);
      if (markup.length <= MAX_TEXT_LENGTH) {
        plans.push({ mode: 'markup', unit, ask: ask(markup, true) });
        continue;
      }
    }
    const texts = textsOf(parts).map(aside);
    if (texts.some((text) => text.core.length > MAX_TEXT_LENGTH)) {
      cut = true;
      continue;
    }
    if (texts.every((text) => text.core === '')) {
      continue;
    }
    plans.push({
      mode: 'texts',
      unit,
      pieces: texts.map((text) => ({
        text,
        ask: text.core === '' ? null : ask(text.core, false),
      })),
    });
  }
  return { plans, asks, cut };
}

/**
 * The asks cut into batches, each a list of their places in `asks`: plain and markup apart, each batch within
 * `MAX_BATCH_TEXTS` and `MAX_BATCH_LENGTH`, and the batches in the order of their first text.
 */
export function batchesOf(asks: readonly Ask[]): readonly (readonly number[])[] {
  const closed: number[][] = [];
  const open = new Map<boolean, { readonly places: number[]; length: number }>();
  asks.forEach((ask, place) => {
    let batch = open.get(ask.html);
    if (
      batch &&
      (batch.places.length + 1 > MAX_BATCH_TEXTS ||
        batch.length + ask.text.length > MAX_BATCH_LENGTH)
    ) {
      closed.push(batch.places);
      batch = undefined;
    }
    if (!batch) {
      batch = { places: [], length: 0 };
      open.set(ask.html, batch);
    }
    batch.places.push(place);
    batch.length += ask.text.length;
  });
  for (const batch of open.values()) {
    closed.push(batch.places);
  }
  return closed.sort((one, other) => (one[0] ?? 0) - (other[0] ?? 0));
}

export async function runTabJob(deps: TabJobDeps): Promise<JobEnd> {
  const { signal } = deps;
  let done = 0;
  let total = 0;
  let partial = false;
  let checked = 0;
  let changed = 0;
  const report = (): void => {
    deps.progress({ done, total, partial, checked, changed });
  };

  // ---------------------------------------------------------------------------------------------------------
  // Waiting, and the page.

  /** Resolves `true` after `ms`, or `false` as soon as the run is stopped. */
  const pause = (ms: number): Promise<boolean> =>
    new Promise((resolve) => {
      if (signal.aborted) {
        resolve(false);
        return;
      }
      const stop = (): void => {
        deps.timers.clearTimeout(handle);
        resolve(false);
      };
      const handle = deps.timers.setTimeout(() => {
        signal.removeEventListener('abort', stop);
        resolve(true);
      }, ms);
      signal.addEventListener('abort', stop, { once: true });
    });

  /** `work`'s value, or `STOP` as soon as the run is stopped, whichever comes first. A rejection is `null`. */
  const untilStopped = <T>(work: () => Promise<T>): Promise<T | null | typeof STOP> =>
    new Promise((resolve) => {
      if (signal.aborted) {
        resolve(STOP);
        return;
      }
      const stop = (): void => {
        resolve(STOP);
      };
      signal.addEventListener('abort', stop, { once: true });
      Promise.resolve()
        .then(work)
        .then(
          (value) => {
            resolve(value);
          },
          () => {
            resolve(null);
          },
        )
        .finally(() => {
          signal.removeEventListener('abort', stop);
        });
    });

  let misses = 0;
  /**
   * A page call, made again after a pause while it answers `null`. `FAIL` when it did so `PAGE_TRIES` times in
   * a row, counted across calls; `STOP` when the run was stopped; `OVER` when `more` says no more calls.
   */
  const fromPage = async <T>(
    call: () => Promise<T | null>,
    more: () => boolean = () => true,
  ): Promise<T | typeof STOP | typeof FAIL | typeof OVER> => {
    for (;;) {
      if (!more()) {
        return OVER;
      }
      const answer = await untilStopped(call);
      if (answer === STOP || signal.aborted) {
        return STOP;
      }
      if (answer !== null) {
        misses = 0;
        return answer;
      }
      misses += 1;
      if (misses >= PAGE_TRIES) {
        return FAIL;
      }
      if (!(await pause(PAGE_RETRY_MS))) {
        return STOP;
      }
    }
  };

  // ---------------------------------------------------------------------------------------------------------
  // The engine, and the writes.

  /** One batch's answers, or why there are none. */
  const translateBatch = async (
    texts: readonly string[],
    html: boolean,
  ): Promise<readonly string[] | EngineFailure> => {
    const answer = await untilStopped((): Promise<EngineAnswer> =>
      deps.engine.translate(deps.from, deps.to, texts, html, signal),
    );
    if (answer === STOP || signal.aborted) {
      return 'stopped';
    }
    if (answer === null) {
      // The client never rejects. One that does has stopped working.
      return 'engine';
    }
    if (!answer.ok) {
      // `stopped` without this run's stop is the engine's own end.
      return answer.why === 'stopped' ? 'engine' : answer.why;
    }
    if (answer.texts.length !== texts.length) {
      return 'engine';
    }
    return answer.texts;
  };

  /**
   * Writes units the engine has finished, and counts what the page wrote. Their plain sentences are offered to
   * the check once the page has written something.
   */
  const write = async (
    writes: readonly Write[],
    sentences: readonly Sentence[],
  ): Promise<'written' | 'stopped' | 'page'> => {
    if (writes.length === 0) {
      return 'written';
    }
    const applied = await fromPage(() => deps.page.apply(writes));
    if (applied === STOP) {
      return 'stopped';
    }
    // An apply is never held to a number of calls: `OVER` does not come from it.
    if (applied === FAIL || applied === OVER) {
      return 'page';
    }
    if (applied.written > 0) {
      done += applied.written;
      report();
      offerChecks(sentences);
    }
    return 'written';
  };

  /**
   * Translates a collect's worth of units batch by batch, and writes the units each batch finished as it comes
   * back, in the page's order: a unit whose texts go in more than one batch is written, whole, once its last
   * text is back. A unit whose markup is refused goes again, text by text, after the others. `cut`: a unit was
   * left as it is because a text of it is too long to send.
   */
  const translateUnits = async (
    units: readonly Unit[],
  ): Promise<{ readonly cut: boolean } | EngineFailure | 'page'> => {
    let cut = false;
    const round = async (
      these: readonly Unit[],
      textByText: ReadonlySet<number>,
    ): Promise<readonly Unit[] | EngineFailure | 'page'> => {
      const plan = planUnits(these, textByText);
      const { plans, asks } = plan;
      cut ||= plan.cut;
      const answers = new Array<string>(asks.length).fill('');
      /** For each ask, the plan it belongs to; for each plan, how many of its asks are still out. */
      const owner: number[] = [];
      const left = plans.map((one, at) => {
        const places =
          one.mode === 'plain'
            ? [one.piece.ask]
            : one.mode === 'markup'
              ? [one.ask]
              : one.pieces.flatMap((piece) => (piece.ask === null ? [] : [piece.ask]));
        for (const place of places) {
          owner[place] = at;
        }
        return places.length;
      });
      const refused = new Set<number>();
      for (const batch of batchesOf(asks)) {
        const texts = batch.map((place) => asks[place]?.text ?? '');
        const html = asks[batch[0] ?? 0]?.html ?? false;
        const answer = await translateBatch(texts, html);
        if (typeof answer === 'string') {
          return answer;
        }
        const finished: number[] = [];
        batch.forEach((place, at) => {
          answers[place] = answer[at] ?? '';
          const which = owner[place] ?? -1;
          left[which] = (left[which] ?? 0) - 1;
          if (left[which] === 0) {
            finished.push(which);
          }
        });
        const writes: Write[] = [];
        const sentences: Sentence[] = [];
        // A batch holds its texts in the page's order, and a unit's texts lie side by side: the units are
        // finished in the page's order.
        for (const which of finished) {
          const one = plans[which];
          if (!one) {
            continue;
          }
          const { unit } = one;
          if (one.mode === 'plain') {
            const { text, ask } = one.piece;
            const translation = answers[ask] ?? '';
            writes.push({ id: unit.id, texts: [around(text, translation)] });
            sentences.push({
              id: unit.id,
              source: text.core,
              translation,
              lead: text.lead,
              trail: text.trail,
            });
          } else if (one.mode === 'markup') {
            const decoded = decode(answers[one.ask] ?? '', unit.parts);
            if (decoded === null) {
              refused.add(unit.id);
            } else {
              writes.push({ id: unit.id, texts: decoded });
            }
          } else {
            writes.push({
              id: unit.id,
              texts: one.pieces.map(({ text, ask }) =>
                ask === null ? around(text, text.core) : around(text, answers[ask] ?? ''),
              ),
            });
          }
        }
        const wrote = await write(writes, sentences);
        if (wrote !== 'written') {
          return wrote;
        }
      }
      return these.filter((unit) => refused.has(unit.id));
    };

    const refused = await round(units, new Set());
    if (typeof refused === 'string') {
      return refused;
    }
    if (refused.length > 0) {
      const again = await round(refused, new Set(refused.map((unit) => unit.id)));
      if (typeof again === 'string') {
        return again;
      }
    }
    return { cut };
  };

  // ---------------------------------------------------------------------------------------------------------
  // The check: one sentence at a time, after the batch it is in was written.

  const waiting: Sentence[] = [];
  let checking = false;

  const checkOne = async (check: Check, sentence: Sentence): Promise<void> => {
    const verdict = await untilStopped((): Promise<CheckVerdict | null> =>
      check(
        {
          webContentsId: deps.webContentsId,
          url: deps.url,
          from: deps.from,
          to: deps.to,
          source: sentence.source,
          translation: sentence.translation,
        },
        signal,
      ),
    );
    if (verdict === STOP || verdict === null || signal.aborted) {
      return;
    }
    checked += 1;
    report();
    if (verdict.ok) {
      return;
    }
    // Written like any other text; the page writes it only where the node still holds the first translation.
    const applied = await untilStopped(() =>
      deps.page.apply([
        { id: sentence.id, texts: [sentence.lead + verdict.better + sentence.trail] },
      ]),
    );
    if (applied === STOP || applied === null || signal.aborted) {
      return;
    }
    if (applied.written > 0) {
      changed += 1;
      report();
    }
  };

  const pumpChecks = async (check: Check): Promise<void> => {
    if (checking) {
      return;
    }
    checking = true;
    try {
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        if (signal.aborted) {
          break;
        }
        if (!deps.checkOn() || !deps.takeCheck()) {
          waiting.length = 0;
          break;
        }
        await checkOne(check, next);
      }
    } finally {
      checking = false;
    }
  };

  /** Picks the doubtful sentences of a batch that was written, and checks them after those already waiting. */
  const offerChecks = (sentences: readonly Sentence[]): void => {
    const { check } = deps;
    if (check === null || sentences.length === 0 || signal.aborted || !deps.checkOn()) {
      return;
    }
    let picked: readonly number[];
    try {
      picked = deps.doubtful(
        sentences.map(({ source, translation }) => ({ source, translation })),
        deps.from,
        deps.to,
      );
    } catch {
      return;
    }
    const seen = new Set<number>();
    for (const place of picked) {
      const sentence = Number.isInteger(place) && !seen.has(place) ? sentences[place] : undefined;
      if (sentence) {
        seen.add(place);
        waiting.push(sentence);
      }
    }
    // A listener that throws while it is told the counts must not leave a rejection that nobody handles.
    pumpChecks(check).catch(() => undefined);
  };

  // ---------------------------------------------------------------------------------------------------------
  // The run.

  if (deps.restoreFirst) {
    const restored = await fromPage(async () => ((await deps.page.restore()) ? true : null));
    if (restored === STOP) {
      return { kind: 'stopped' };
    }
    if (restored !== true) {
      return { kind: 'failed', problem: 'page' };
    }
  }

  let collects = 0;
  const collect = (): Promise<Collected | null> => {
    collects += 1;
    return deps.page.collect();
  };
  for (;;) {
    const collected = await fromPage(collect, () => collects < MAX_COLLECTS);
    if (collected === STOP) {
      return { kind: 'stopped' };
    }
    if (collected === FAIL) {
      return { kind: 'failed', problem: 'page' };
    }
    if (collected === OVER) {
      partial = true;
      report();
      return { kind: 'translated', partial };
    }
    total += collected.units.length;
    partial ||= collected.partial;
    report();

    const translated = await translateUnits(collected.units);
    if (translated === 'stopped' || signal.aborted) {
      return { kind: 'stopped' };
    }
    if (typeof translated === 'string') {
      return { kind: 'failed', problem: translated };
    }
    if (translated.cut && !partial) {
      partial = true;
      report();
    }
    if (collected.done) {
      return { kind: 'translated', partial };
    }
  }
}
