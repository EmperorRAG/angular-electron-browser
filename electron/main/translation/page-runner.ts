/**
 * Main's side of the page script: the one way main calls it (Appendix A4, "How main calls it").
 *
 * - The built file makes `globalThis.__oriel` in world 1999 when the document has none. `probe` sends the file's
 *   text, a line break and the call; every other call is the call alone, and answers `null` where the document
 *   has no `__oriel`. Arguments go in as JSON text, which is always a valid literal of the script's language.
 * - `find` is `probe`'s call without the file: it asks a document that may hold the token already, and puts no
 *   script anywhere. A token some document may hold already travels only so, never with the file: Electron may
 *   run a call in the document after the one it was meant for, and the file would give that one the token.
 *   A `find` that says `fresh` cannot be, and answers `null`.
 * - Electron holds a call until a loading page has stopped, so a call can land in the next document (spike 3):
 *   there it finds no script, or one that keeps another token, and answers `null`.
 * - Every call has `PAGE_LIMITS.callMs`; a call that takes longer, a door that rejects and an answer that fails
 *   its guard (`page-answers.ts`) all answer `null`, and `restore` then answers `false`.
 * - `apply` never sends more than `collect` gave: only units `collect` gave under the same token, each once in a
 *   call, with as many texts as the unit had. Main also holds a document to the script's own limits
 *   (`unitsADocument`, `charsADocument`): what a page gives past them is cut, and the document is read in part.
 * - A `restore` that answers `true` forgets what the document gave: a second translation of it starts within
 *   its limits again, and a write for a unit read before the restore is not sent. The script's ids only grow,
 *   also across a restore, so nothing it gives afterwards takes an old unit's place.
 * - A door that rejects, as one into a document that has gone does for every call, answers `null` (`false`):
 *   each call awaits the door inside `try`, so nothing is thrown at the caller and no rejection is left
 *   unhandled, also when the door rejects after the time is up.
 * - Pictures (`PictureCalls`, Appendix A2) are asked of the script that `probe` put in the document, by the
 *   call alone, as `collect` is: `pictures`, `pixels`, `overlay` and `clear`. `pixels` has
 *   `PICTURE_LIMITS.pixelsMs`, the others `PAGE_LIMITS.callMs`. Main sends the page no more than the script
 *   takes: an id that is no count asks nothing, and an overlay goes as plain data inside `PICTURE_LIMITS`, its
 *   lines' boxes inside the picture and its texts cut to `lineLength`; one with no such line is not sent.
 *   `clear` answers `false` where `restore` would.
 *
 * Pure: it imports no Electron and no Node. The script's text and the timers are passed in.
 */
import { isLanguageCode } from '@oriel/contract';

import { PAGE_LIMITS } from '../../page-script/page-shapes';
import { PICTURE_LIMITS, type Shown, type ShownLine } from '../../page-script/picture-shapes';
import type { Timers } from '../ipc/throttle';
import {
  readApplied,
  readCleared,
  readCollected,
  readOverlaid,
  readPictureList,
  readPixels,
  readProbe,
  readRestored,
} from './page-answers';
import type { PictureCalls } from './pictures/types';
import type { Applied, Collected, PageDoor, PageScript, Probe, Unit, Write } from './types';

export interface PageScriptDeps {
  /** The built script's text, read once (`page-source.ts`). `null`: there is none, and no page is probed. */
  readonly source: () => Promise<string | null>;
  readonly timers: Timers;
}

/**
 * How many documents main remembers the collected units of, the most recently used first. A document past
 * that, which is not used while dozens of others are, has its writes dropped until it is collected again.
 */
export const DOCUMENTS_KEPT = 64;

/** What `collect` gave under one token: each unit's number of texts, and the document's totals. */
interface Gathered {
  readonly texts: Map<number, number>;
  units: number;
  chars: number;
}

/** The name main finds the script under in world 1999. */
const GLOBAL = 'globalThis.__oriel';

/** The script's functions that main calls. */
export type ScriptCall =
  | 'probe'
  | 'collect'
  | 'apply'
  | 'restore'
  | 'pictures'
  | 'pixels'
  | 'overlay'
  | 'clear';

/** A call to the script, written to answer `null` where the document has no script. */
export function callCode(name: ScriptCall, args: readonly unknown[]): string {
  const list = args.map((arg) => JSON.stringify(arg)).join(', ');
  return `${GLOBAL} ? ${GLOBAL}.${name}(${list}) : null`;
}

/** `probe`'s code: the file's text, a line break, and the call. */
export const probeCode = (source: string, token: string): string =>
  `${source}\n${callCode('probe', [token])}`;

const textsOf = (unit: Unit): number =>
  unit.parts.filter((part) => typeof part === 'string').length;
const charsOf = (unit: Unit): number =>
  unit.parts.reduce<number>((sum, part) => sum + (typeof part === 'string' ? part.length : 0), 0);

/**
 * Runs `code` through the door; `undefined` when it rejects or takes longer than `ms`. Through `then`, so that a
 * door that throws at once rejects like one that rejects later.
 */
async function askPage(timers: Timers, door: PageDoor, code: string, ms: number): Promise<unknown> {
  let timer: unknown;
  const late = new Promise<undefined>((resolve) => {
    timer = timers.setTimeout(() => resolve(undefined), ms);
  });
  try {
    return await Promise.race([Promise.resolve().then(() => door.run(code)), late]);
  } catch {
    return undefined;
  } finally {
    timers.clearTimeout(timer);
  }
}

/** A count: a safe integer, not below zero. */
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** `text` cut to `max` characters, never between the two halves of a pair. */
function cut(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}

/** A line as main sends it: a box of whole pixels inside `width` by `height`, and a text that is not empty. */
function lineToSend(line: ShownLine, width: number, height: number): ShownLine | null {
  const { x, y, w, h } = line;
  if (
    !isCount(x) ||
    !isCount(y) ||
    !isCount(w) ||
    !isCount(h) ||
    w < 1 ||
    h < 1 ||
    x + w > width ||
    y + h > height ||
    typeof line.text !== 'string'
  ) {
    return null;
  }
  const text = cut(line.text.trim(), PICTURE_LIMITS.lineLength);
  return text === '' ? null : { x, y, w, h, text };
}

/**
 * What main sends as an overlay: plain data, rebuilt field by field, inside `PICTURE_LIMITS`. `null` when the
 * picture's id, its size or the language is not one the script takes, or no line is left to show.
 */
export function shownToSend(shown: Shown): Shown | null {
  const { id, width, height, lang } = shown;
  const isSide = (side: number): boolean => isCount(side) && side >= 1 && side <= PICTURE_LIMITS.side;
  if (!isCount(id) || !isSide(width) || !isSide(height) || !isLanguageCode(lang)) {
    return null;
  }
  const lines: ShownLine[] = [];
  for (const line of shown.lines) {
    const sent = lineToSend(line, width, height);
    if (sent) {
      lines.push(sent);
    }
    if (lines.length === PICTURE_LIMITS.lines) {
      break;
    }
  }
  return lines.length === 0 ? null : { id, width, height, lang, lines };
}

/** Main's calls to the script for pictures. They keep nothing between calls. */
export function createPictureCalls(deps: Pick<PageScriptDeps, 'timers'>): PictureCalls {
  const ask = (door: PageDoor, code: string, ms: number = PAGE_LIMITS.callMs): Promise<unknown> =>
    askPage(deps.timers, door, code, ms);
  return {
    async pictures(door, token) {
      return readPictureList(await ask(door, callCode('pictures', [token])));
    },

    async pixels(door, token, id) {
      if (!isCount(id)) {
        return null;
      }
      return readPixels(await ask(door, callCode('pixels', [token, id]), PICTURE_LIMITS.pixelsMs));
    },

    async overlay(door, token, shown) {
      const sent = shownToSend(shown);
      if (!sent) {
        return null;
      }
      return readOverlaid(await ask(door, callCode('overlay', [token, sent])));
    },

    async clear(door, token) {
      return readCleared(await ask(door, callCode('clear', [token]))) ?? false;
    },
  };
}

/** The script's calls for a page's text, and for its pictures (`createPictureCalls`). */
export function createPageScript(deps: PageScriptDeps): PageScript & PictureCalls {
  const documents = new Map<string, Gathered>();

  /** What was collected under `token`, made the most recently used; `null` when nothing was. */
  const recall = (token: string): Gathered | null => {
    const found = documents.get(token);
    if (!found) {
      return null;
    }
    documents.delete(token);
    documents.set(token, found);
    return found;
  };

  /** As `recall`, and a new record when there is none, the oldest forgotten past `DOCUMENTS_KEPT`. */
  const remember = (token: string): Gathered => {
    const found = recall(token);
    if (found) {
      return found;
    }
    const made: Gathered = { texts: new Map(), units: 0, chars: 0 };
    documents.set(token, made);
    for (const oldest of documents.keys()) {
      if (documents.size <= DOCUMENTS_KEPT) {
        break;
      }
      documents.delete(oldest);
    }
    return made;
  };

  /** Runs `code` through the door; `undefined` when it rejects or takes longer than a call may. */
  const ask = (door: PageDoor, code: string): Promise<unknown> =>
    askPage(deps.timers, door, code, PAGE_LIMITS.callMs);

  /** Holds `collected` to what the document may still give, and records what it gave. */
  const take = (token: string, collected: Collected): Collected => {
    const gathered = remember(token);
    const units: Unit[] = [];
    let cut = false;
    for (const unit of collected.units) {
      const chars = charsOf(unit);
      if (
        gathered.units + 1 > PAGE_LIMITS.unitsADocument ||
        gathered.chars + chars > PAGE_LIMITS.charsADocument
      ) {
        cut = true;
        break;
      }
      gathered.units += 1;
      gathered.chars += chars;
      gathered.texts.set(unit.id, textsOf(unit));
      units.push(unit);
    }
    return cut ? { units, done: true, partial: true } : { ...collected, units };
  };

  /** The writes that keep to what `collect` gave under `token`, as plain data. */
  const allowed = (token: string, writes: readonly Write[]): Write[] => {
    const gathered = recall(token);
    if (!gathered) {
      return [];
    }
    const seen = new Set<number>();
    const out: Write[] = [];
    for (const write of writes) {
      const count = gathered.texts.get(write.id);
      // `count === undefined` cannot be the check that refuses a unit never collected: no list of texts has the
      // length `undefined`, so the comparison of lengths below refuses it too. It stays to say the rule.
      if (
        count === undefined ||
        seen.has(write.id) ||
        write.texts.length !== count ||
        !write.texts.every((text) => typeof text === 'string')
      ) {
        continue;
      }
      seen.add(write.id);
      out.push({ id: write.id, texts: [...write.texts] });
    }
    return out;
  };

  return {
    ...createPictureCalls(deps),

    async probe(door: PageDoor, token: string): Promise<Probe | null> {
      const source = await deps.source();
      if (source === null) {
        return null;
      }
      return readProbe(await ask(door, probeCode(source, token)));
    },

    async find(door: PageDoor, token: string): Promise<Probe | null> {
      const found = readProbe(await ask(door, callCode('probe', [token])));
      // Without the file no script can have been made by this call, so a document cannot say it took the token.
      return found === null || found.fresh ? null : found;
    },

    async collect(door: PageDoor, token: string, from: string): Promise<Collected | null> {
      const collected = readCollected(await ask(door, callCode('collect', [token, from])));
      return collected ? take(token, collected) : null;
    },

    async apply(door: PageDoor, token: string, writes: readonly Write[]): Promise<Applied | null> {
      const sent = allowed(token, writes);
      if (sent.length === 0) {
        return { written: 0, lost: 0 };
      }
      return readApplied(await ask(door, callCode('apply', [token, sent])), sent.length);
    },

    async restore(door: PageDoor, token: string): Promise<boolean> {
      const restored = readRestored(await ask(door, callCode('restore', [token]))) ?? false;
      if (restored) {
        // The document is as it was: it may be read whole again, and no write of before may reach it.
        documents.delete(token);
      }
      return restored;
    },
  };
}
