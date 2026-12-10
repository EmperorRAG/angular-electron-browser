/**
 * One tab's run over its pictures: the page lists them, and each in turn is taken from the page (or fetched
 * again when the page may not read it), read by the reader, its lines translated by the engine, and shown over
 * the picture.
 *
 * - `pictures` is asked `PAGE_TRIES` times at most, `PAGE_RETRY_MS` apart; a page that never answers has failed.
 * - A picture the page may not read (`tainted`) is fetched again when it has an address, with the run's
 *   referrer. One that cannot be had, that the fetch refuses, that the reader cannot read, or that the page no
 *   longer shows, is skipped and counted; the run goes on. A page whose `pixels` answers nothing for three
 *   pictures running has failed.
 * - The reader stopping, or its files missing, ends the run with that; so does the engine failing.
 * - The lines' texts go to the engine as plain text, in batches inside its limits; a text too long to send is
 *   left out, and a line whose translation is empty is not shown.
 * - An overlay the page answers `false` to (the picture has gone) is skipped. One that it answers nothing to in
 *   time counts as shown: the call may still land in the page, and its lines must be there to take away.
 * - The signal is looked at before every step, and a stop ends the run at once with `stopped`.
 *
 * Nothing here is logged: neither a picture, nor a line, nor a translation. Pure: no Electron, no Node.
 */
import { MAX_TEXT_LENGTH } from '../../../engines/engine-protocol';
import type { ReadLine } from '../../../engines/reader-protocol';
import {
  PICTURE_LIMITS,
  type Picture,
  type PictureList,
  type ShownLine,
} from '../../../page-script/picture-shapes';
import { batchesOf, PAGE_RETRY_MS, PAGE_TRIES } from '../tab-job';
import type { EngineAnswer } from '../types';
import type {
  Fetched,
  PictureBytes,
  PictureCounts,
  PictureJobDeps,
  PictureJobEnd,
  ReadAnswer,
} from './types';

const STOP = Symbol('stop');

/**
 * What became of one picture: `shown` with its lines, `nothing` to show, `skipped`, `missed` (the page answered
 * nothing, and it is skipped too), or the run's end.
 */
type Outcome =
  | { readonly kind: 'shown'; readonly lines: number }
  | { readonly kind: 'nothing' }
  | { readonly kind: 'skipped' }
  | { readonly kind: 'missed' }
  | { readonly kind: 'end'; readonly why: 'reader' | 'files' | 'engine' | 'page' | 'stopped' };

/** `text` cut to `length` UTF-16 units at most, never inside a pair of surrogates. */
export function cutText(text: string, length: number): string {
  if (text.length <= length) {
    return text;
  }
  const code = text.charCodeAt(length - 1);
  // A high surrogate at the cut would be left without its pair.
  return text.slice(0, code >= 0xd800 && code <= 0xdbff ? length - 1 : length);
}

/**
 * The lines to show over a picture: each line's translation, cut to `PICTURE_LIMITS.lineLength` and trimmed,
 * with its box; a line without a translation, or whose translation is empty, is left out.
 */
export function shownLines(
  lines: readonly ReadLine[],
  translations: ReadonlyMap<number, string>,
): readonly ShownLine[] {
  const shown: ShownLine[] = [];
  lines.forEach((line, at) => {
    const translation = translations.get(at);
    if (translation === undefined || shown.length >= PICTURE_LIMITS.lines) {
      return;
    }
    const text = cutText(translation.trim(), PICTURE_LIMITS.lineLength).trim();
    if (text !== '') {
      shown.push({ x: line.x, y: line.y, w: line.w, h: line.h, text });
    }
  });
  return shown;
}

export async function runPictureJob(deps: PictureJobDeps): Promise<PictureJobEnd> {
  const { signal } = deps;
  let done = 0;
  let total = 0;
  let lines = 0;
  let skipped = 0;
  let more = false;
  const counts = (): PictureCounts => ({ done, total, lines, skipped, more });
  const report = (): void => {
    deps.progress(counts());
  };
  const ended = (why: 'reader' | 'files' | 'engine' | 'page' | 'stopped'): PictureJobEnd => ({
    ok: false,
    why,
    counts: counts(),
  });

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

  // ---------------------------------------------------------------------------------------------------------
  // One picture.

  /** The picture's bytes: from the page, or fetched again. `null`: it cannot be had, and is skipped. */
  const bytesOf = async (
    picture: Picture,
  ): Promise<PictureBytes | null | 'missed' | typeof STOP> => {
    const pixels = await untilStopped(() => deps.page.pixels(picture.id));
    if (pixels === STOP || signal.aborted) {
      return STOP;
    }
    if (pixels === null) {
      return 'missed';
    }
    if (pixels.ok) {
      return { mime: 'image/png', bytes: pixels.bytes };
    }
    if (pixels.why !== 'tainted' || picture.url === null) {
      return null;
    }
    const url = picture.url;
    const fetched = await untilStopped((): Promise<Fetched> =>
      deps.fetch(url, deps.referrer, signal),
    );
    if (fetched === STOP || signal.aborted) {
      return STOP;
    }
    return fetched?.ok ? fetched.picture : null;
  };

  /** The texts translated, by their place among `texts`; a text left out has none. Or why there are none. */
  const translate = async (
    texts: readonly string[],
  ): Promise<ReadonlyMap<number, string> | 'engine' | 'files' | typeof STOP> => {
    const asks: { readonly place: number; readonly text: string }[] = [];
    texts.forEach((text, place) => {
      const core = text.trim();
      if (core !== '' && core.length <= MAX_TEXT_LENGTH) {
        asks.push({ place, text: core });
      }
    });
    const translations = new Map<number, string>();
    for (const batch of batchesOf(asks.map(({ text }) => ({ html: false, text })))) {
      if (signal.aborted) {
        return STOP;
      }
      const sent = batch.map((at) => asks[at]?.text ?? '');
      const answer = await untilStopped((): Promise<EngineAnswer> =>
        deps.engine.translate(deps.from, deps.to, sent, false, signal),
      );
      if (answer === STOP || signal.aborted) {
        return STOP;
      }
      if (answer === null) {
        // The client never rejects. One that does has stopped working.
        return 'engine';
      }
      if (!answer.ok) {
        // `stopped` without this run's stop is the engine's own end.
        return answer.why === 'stopped' ? 'engine' : answer.why;
      }
      if (answer.texts.length !== sent.length) {
        return 'engine';
      }
      batch.forEach((at, index) => {
        const ask = asks[at];
        const text = answer.texts[index];
        if (ask && typeof text === 'string') {
          translations.set(ask.place, text);
        }
      });
    }
    return translations;
  };

  const onePicture = async (picture: Picture): Promise<Outcome> => {
    const bytes = await bytesOf(picture);
    if (bytes === STOP) {
      return { kind: 'end', why: 'stopped' };
    }
    if (bytes === 'missed') {
      return { kind: 'missed' };
    }
    if (bytes === null) {
      return { kind: 'skipped' };
    }

    const read = await untilStopped((): Promise<ReadAnswer> =>
      deps.reader.read(deps.from, bytes, signal),
    );
    if (read === STOP || signal.aborted) {
      return { kind: 'end', why: 'stopped' };
    }
    if (read === null) {
      // The client never rejects. One that does has stopped working.
      return { kind: 'end', why: 'reader' };
    }
    if (!read.ok) {
      if (read.why === 'picture') {
        return { kind: 'skipped' };
      }
      // `stopped` without this run's stop is the reader's own end.
      return { kind: 'end', why: read.why === 'stopped' ? 'reader' : read.why };
    }
    if (read.lines.length === 0) {
      return { kind: 'nothing' };
    }

    const translated = await translate(read.lines.map((line) => line.text));
    if (translated === STOP) {
      return { kind: 'end', why: 'stopped' };
    }
    if (typeof translated === 'string') {
      return { kind: 'end', why: translated };
    }
    const shown = shownLines(read.lines, translated);
    if (shown.length === 0) {
      return { kind: 'nothing' };
    }
    if (signal.aborted) {
      return { kind: 'end', why: 'stopped' };
    }
    const put = await untilStopped(() =>
      deps.page.overlay({
        id: picture.id,
        width: read.width,
        height: read.height,
        lang: deps.to,
        lines: shown,
      }),
    );
    if (put === STOP || signal.aborted) {
      return { kind: 'end', why: 'stopped' };
    }
    // `null`: no answer in time, and the overlay may land later. Its lines count, so that they are taken away.
    return put === false ? { kind: 'skipped' } : { kind: 'shown', lines: shown.length };
  };

  // ---------------------------------------------------------------------------------------------------------
  // The run.

  let list: PictureList | null = null;
  for (let tries = 0; tries < PAGE_TRIES && list === null; tries += 1) {
    if (tries > 0 && !(await pause(PAGE_RETRY_MS))) {
      return ended('stopped');
    }
    const answer = await untilStopped(() => deps.page.pictures());
    if (answer === STOP || signal.aborted) {
      return ended('stopped');
    }
    list = answer;
  }
  if (list === null) {
    return ended('page');
  }
  total = list.pictures.length;
  more = list.more;
  report();

  let misses = 0;
  for (const picture of list.pictures) {
    if (signal.aborted) {
      return ended('stopped');
    }
    const outcome = await onePicture(picture);
    if (outcome.kind === 'end') {
      return ended(outcome.why);
    }
    if (outcome.kind === 'missed') {
      misses += 1;
      if (misses >= PAGE_TRIES) {
        return ended('page');
      }
    } else {
      misses = 0;
    }
    if (outcome.kind === 'shown') {
      lines += outcome.lines;
    } else if (outcome.kind === 'skipped' || outcome.kind === 'missed') {
      skipped += 1;
    }
    done += 1;
    report();
  }
  return signal.aborted ? ended('stopped') : { ok: true, counts: counts() };
}
