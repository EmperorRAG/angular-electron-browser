/**
 * A unit with inline elements, as one string for the engine's HTML mode, and the engine's answer read back.
 *
 * The answer is never parsed as HTML. It is read by a strict reader of Oriel's own making that knows exactly
 * what Oriel sent: the numbered `span` tags in the order and the nesting they were sent in, each once, and
 * five entities. Anything else that looks like markup refuses the answer, and the unit is then translated
 * text by text. What comes out is plain text, for the page to write into the text nodes it read.
 *
 * Every function here is linear in the length of what it reads. Pure: it never imports `electron`.
 */
import type { Part } from './types';

/** More inline elements than this, and a unit is not sent as markup. */
export const MAX_ELEMENTS = 8;

// ---------------------------------------------------------------------------------------------------------
// How a tag is spelt. This block is the one place that says so: what Oriel writes, and what it reads back.

/** What Oriel writes to open element `n`. */
const openTag = (n: number): string => `<span x="${n}">`;
/** What Oriel writes to close the element opened last. */
const CLOSE_TAG = '</span>';
/**
 * The tags the reader takes, tried at each `<` of the answer. An opening tag's number is the first group that
 * matched; a match without one is a closing tag. Each part of the pattern has a bounded length, so a try costs
 * the same however long the answer is. To take another spelling of the same tags, change this line alone: for
 * either quotation mark, say `<span x=(?:"(\d{1,16})"|'(\d{1,16})')>|<\/span>`.
 */
const TAG = /<span x="(\d{1,16})">|<\/span>/y;

// ---------------------------------------------------------------------------------------------------------
// Text: what is escaped on the way out, and the entities taken on the way back.

const ESCAPES: Readonly<Record<string, string>> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
/** The only entities an answer may hold, and the text each stands for. */
const ENTITIES: readonly (readonly [string, string])[] = [
  ['&amp;', '&'],
  ['&lt;', '<'],
  ['&gt;', '>'],
  ['&quot;', '"'],
  ['&#39;', "'"],
];
/** What follows a `&` that begins an entity, or something that looks like one: a name or a number. */
const ENTITY_START = /[#A-Za-z0-9]/;
/** A place with no text in the source may receive this in the answer, and nothing else. It is dropped. */
const BLANK = /^\s*$/u;

const escapeText = (text: string): string => text.replace(/[&<>]/g, (c) => ESCAPES[c] ?? c);

// ---------------------------------------------------------------------------------------------------------

/** One text and no element. */
export function isPlain(parts: readonly Part[]): boolean {
  return parts.length === 1 && typeof parts[0] === 'string';
}

/**
 * The unit can go as markup: each element is opened once and closed after everything opened inside it, its
 * number is a whole number from 1, no two texts stand side by side, there is a text, and there are
 * `MAX_ELEMENTS` elements at most.
 */
export function canEncode(parts: readonly Part[]): boolean {
  const open: number[] = [];
  const seen = new Set<number>();
  let texts = 0;
  let lastWasText = false;
  for (const part of parts) {
    if (typeof part === 'string') {
      if (lastWasText) return false;
      lastWasText = true;
      texts += 1;
      continue;
    }
    lastWasText = false;
    if (!Number.isSafeInteger(part) || part === 0) return false;
    if (part > 0) {
      if (seen.has(part)) return false;
      seen.add(part);
      if (seen.size > MAX_ELEMENTS) return false;
      open.push(part);
    } else if (open.pop() !== -part) {
      return false;
    }
  }
  return open.length === 0 && texts > 0;
}

/**
 * The unit as one string for the engine's HTML mode: `<span x="n">` and `</span>` round each element's
 * content, and `&`, `<` and `>` in a text escaped. Meant for a unit that `canEncode`.
 */
export function encode(parts: readonly Part[]): string {
  let out = '';
  for (const part of parts) {
    if (typeof part === 'string') out += escapeText(part);
    else out += part > 0 ? openTag(part) : CLOSE_TAG;
  }
  return out;
}

/**
 * The texts for `parts`, one for each string of `parts` in their order, or `null` when the answer is not what
 * was sent with other words.
 *
 * The tags of `parts` cut the unit into places: one before the first tag and one after each. A place holds
 * the source's one text there, or none. The answer must hold exactly the tags that were sent, in their order,
 * and text may move between places: a place that had a text and gets none in the answer gets the empty
 * string; text in a place that had none (there is nothing to write it into) refuses the answer, unless it is
 * white space only, which is dropped. Outside the tags only the entities of `ENTITIES` are read: a `<` that is
 * not the next tag, a bare `>` and a `&` before anything that could begin another entity each refuse it.
 */
export function decode(answer: string, parts: readonly Part[]): readonly string[] | null {
  if (!canEncode(parts)) return null;
  const { tags, textOf, texts } = planOf(parts);
  const out = new Array<string>(texts).fill('');
  let place = 0;
  let pieces: string[] = [];
  /** Ends the current place. False when it holds text that has nowhere to go. */
  const endPlace = (): boolean => {
    const text = pieces.join('');
    pieces = [];
    const index = textOf[place] ?? -1;
    if (index >= 0) out[index] = text;
    else if (!BLANK.test(text)) return false;
    place += 1;
    return true;
  };

  const special = /[<&>]/g;
  let at = 0;
  for (let found = special.exec(answer); found !== null; found = special.exec(answer)) {
    const where = found.index;
    pieces.push(answer.slice(at, where));
    if (found[0] === '<') {
      const tag = readTag(answer, where);
      if (tag === null || place >= tags.length || tag.open !== tags[place] || !endPlace()) {
        return null;
      }
      at = where + tag.length;
    } else if (found[0] === '&') {
      const entity = readEntity(answer, where);
      if (entity === null) return null;
      pieces.push(entity.text);
      at = where + entity.length;
    } else {
      // A `>` outside a tag: Oriel sent every one of them escaped.
      return null;
    }
    special.lastIndex = at;
  }
  pieces.push(answer.slice(at));
  return place === tags.length && endPlace() ? out : null;
}

/**
 * What the answer to `parts` must hold. `tags`: its tags in order, an opening tag's number as it is written
 * and `null` to close. `textOf`: for each place, the index of its text among the unit's texts, or -1.
 */
function planOf(parts: readonly Part[]): {
  readonly tags: readonly (string | null)[];
  readonly textOf: readonly number[];
  readonly texts: number;
} {
  const tags: (string | null)[] = [];
  const textOf: number[] = [-1];
  let texts = 0;
  for (const part of parts) {
    if (typeof part === 'string') {
      textOf[tags.length] = texts++;
    } else {
      tags.push(part > 0 ? String(part) : null);
      textOf.push(-1);
    }
  }
  return { tags, textOf, texts };
}

/** The tag of Oriel's that begins at `at`: `open` is its number as written, or `null` for a closing tag. */
function readTag(
  answer: string,
  at: number,
): { readonly open: string | null; readonly length: number } | null {
  TAG.lastIndex = at;
  const match = TAG.exec(answer);
  if (match === null) return null;
  const digits = match.slice(1).find((group) => group !== undefined);
  return { open: digits ?? null, length: match[0].length };
}

/**
 * The entity that begins at `at`, or a `&` that stands for itself because nothing after it could begin an
 * entity. `null` for anything else that looks like one.
 */
function readEntity(
  answer: string,
  at: number,
): { readonly text: string; readonly length: number } | null {
  const entity = ENTITIES.find(([name]) => answer.startsWith(name, at));
  if (entity !== undefined) return { text: entity[1], length: entity[0].length };
  return ENTITY_START.test(answer.charAt(at + 1)) ? null : { text: '&', length: 1 };
}
