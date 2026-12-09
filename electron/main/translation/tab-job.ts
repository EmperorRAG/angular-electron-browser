/**
 * One tab's run: the page's text read, translated batch by batch and written back, from the top of the page
 * down, and afterwards the doubtful sentences checked by the model, one after another.
 *
 * - `collect` until the page says `done`. Each unit goes as plain text when it is one text and no element, as
 *   Oriel's markup when it can be encoded within `MAX_TEXT_LENGTH`, and otherwise text by text. A unit whose
 *   markup comes back in a form `decode` refuses goes again text by text. A text longer than
 *   `MAX_TEXT_LENGTH` is not sent, and its unit stays as it is. Text that is only white space is not sent
 *   either: it stays as it is, so that words round an element do not run together.
 * - The engine gets batches of at most `MAX_BATCH_TEXTS` texts and `MAX_BATCH_LENGTH` characters, plain and
 *   markup in calls of their own (`html` is one flag a call), in the order of the page. `apply` after each
 *   collect's worth.
 * - A page call that answers `null` is made again after a pause; three in a row and the page has failed. So
 *   has a `collect` that gives nothing and is not done, which no honest script answers.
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

/** The page, as one run calls it: bound to its document's token, and silent once the run is stopped. */
export interface JobPage {
  collect(): Promise<Collected | null>;
  apply(writes: readonly Write[]): Promise<Applied | null>;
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
  readonly page: JobPage;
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

/** How one unit goes to the engine. */
type Plan =
  /** One text: its answer is the unit's text. */
  | { readonly mode: 'plain'; readonly unit: Unit; readonly ask: number }
  /** Oriel's markup: its answer is decoded. */
  | { readonly mode: 'markup'; readonly unit: Unit; readonly ask: number }
  /** Text by text: for each text of the unit, its ask, or `null` when it stays as it is. */
  | { readonly mode: 'texts'; readonly unit: Unit; readonly asks: readonly (number | null)[] };

/** A sentence that went as plain text, for the check. */
interface Sentence {
  readonly id: number;
  readonly source: string;
  readonly translation: string;
}

const STOP = Symbol('stop');
const FAIL = Symbol('fail');

const textsOf = (parts: readonly Part[]): string[] =>
  parts.filter((part): part is string => typeof part === 'string');

const isBlank = (text: string): boolean => text.trim() === '';

/**
 * The plan of each unit, and the texts it sends, in the page's order. Units that send nothing are left out:
 * their text stays as it is.
 */
export function planUnits(
  units: readonly Unit[],
  textByText: ReadonlySet<number> = new Set(),
): { readonly plans: readonly Plan[]; readonly asks: readonly Ask[] } {
  const plans: Plan[] = [];
  const asks: Ask[] = [];
  const ask = (text: string, html: boolean): number => asks.push({ html, text }) - 1;
  for (const unit of units) {
    const { parts } = unit;
    if (!textByText.has(unit.id) && isPlain(parts)) {
      const text = parts[0] as string;
      if (!isBlank(text) && text.length <= MAX_TEXT_LENGTH) {
        plans.push({ mode: 'plain', unit, ask: ask(text, false) });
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
    const texts = textsOf(parts);
    if (texts.some((text) => text.length > MAX_TEXT_LENGTH) || texts.every(isBlank)) {
      continue;
    }
    plans.push({
      mode: 'texts',
      unit,
      asks: texts.map((text) => (isBlank(text) ? null : ask(text, false))),
    });
  }
  return { plans, asks };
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
   * A page call, made again after a pause while it answers `null` or an answer that is no use. `FAIL` when it
   * did so `PAGE_TRIES` times in a row, counted across calls; `STOP` when the run was stopped.
   */
  const fromPage = async <T>(
    call: () => Promise<T | null>,
    useful: (answer: T) => boolean = () => true,
  ): Promise<T | typeof STOP | typeof FAIL> => {
    for (;;) {
      const answer = await untilStopped(call);
      if (answer === STOP || signal.aborted) {
        return STOP;
      }
      if (answer !== null && useful(answer)) {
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
  // The engine.

  /** The answer for each ask, or why there is none. */
  const translateAsks = async (
    asks: readonly Ask[],
  ): Promise<readonly string[] | EngineFailure> => {
    const answers = new Array<string>(asks.length).fill('');
    for (const batch of batchesOf(asks)) {
      const texts = batch.map((place) => asks[place]?.text ?? '');
      const html = asks[batch[0] ?? 0]?.html ?? false;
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
      batch.forEach((place, at) => {
        answers[place] = answer.texts[at] ?? '';
      });
    }
    return answers;
  };

  /**
   * The writes for a collect's worth of units, and the sentences that went as plain text, in the page's
   * order. A unit whose markup is refused goes again, text by text.
   */
  const translateUnits = async (
    units: readonly Unit[],
  ): Promise<
    { readonly writes: readonly Write[]; readonly sentences: readonly Sentence[] } | EngineFailure
  > => {
    const written = new Map<number, Write>();
    const sentences: Sentence[] = [];
    const round = async (
      these: readonly Unit[],
      textByText: ReadonlySet<number>,
    ): Promise<readonly Unit[] | EngineFailure> => {
      const { plans, asks } = planUnits(these, textByText);
      if (asks.length === 0) {
        return [];
      }
      const answers = await translateAsks(asks);
      if (typeof answers === 'string') {
        return answers;
      }
      const refused: Unit[] = [];
      for (const plan of plans) {
        const { unit } = plan;
        if (plan.mode === 'plain') {
          const translation = answers[plan.ask] ?? '';
          written.set(unit.id, { id: unit.id, texts: [translation] });
          sentences.push({ id: unit.id, source: unit.parts[0] as string, translation });
        } else if (plan.mode === 'markup') {
          const texts = decode(answers[plan.ask] ?? '', unit.parts);
          if (texts === null) {
            refused.push(unit);
          } else {
            written.set(unit.id, { id: unit.id, texts });
          }
        } else {
          const source = textsOf(unit.parts);
          const texts = plan.asks.map((ask, at) =>
            ask === null ? (source[at] ?? '') : (answers[ask] ?? ''),
          );
          written.set(unit.id, { id: unit.id, texts });
        }
      }
      return refused;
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
    const writes = units.flatMap((unit) => {
      const write = written.get(unit.id);
      return write ? [write] : [];
    });
    return { writes, sentences };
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
      deps.page.apply([{ id: sentence.id, texts: [verdict.better] }]),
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
    const picked = deps.doubtful(
      sentences.map(({ source, translation }) => ({ source, translation })),
      deps.from,
      deps.to,
    );
    const seen = new Set<number>();
    for (const place of picked) {
      const sentence = Number.isInteger(place) && !seen.has(place) ? sentences[place] : undefined;
      if (sentence) {
        seen.add(place);
        waiting.push(sentence);
      }
    }
    void pumpChecks(check);
  };

  // ---------------------------------------------------------------------------------------------------------
  // The run.

  for (;;) {
    const collected = await fromPage(
      () => deps.page.collect(),
      (answer) => answer.done || answer.units.length > 0,
    );
    if (collected === STOP) {
      return { kind: 'stopped' };
    }
    if (collected === FAIL) {
      return { kind: 'failed', problem: 'page' };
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
    if (translated.writes.length > 0) {
      const applied = await fromPage(() => deps.page.apply(translated.writes));
      if (applied === STOP) {
        return { kind: 'stopped' };
      }
      if (applied === FAIL) {
        return { kind: 'failed', problem: 'page' };
      }
      if (applied.written > 0) {
        done += applied.written;
        report();
        offerChecks(translated.sentences);
      }
    }
    if (collected.done) {
      return { kind: 'translated', partial };
    }
  }
}
