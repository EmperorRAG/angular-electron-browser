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
 * matched; a match without one is a closing tag. To take another spelling of the same tags, change this line
 * alone: for either quotation mark, say `<span x=(?:"(\d{1,16})"|'(\d{1,16})')>|<\/span>`.
 *
 * The flag must stay `y`: the tag is read where its `<` is. With `g` the reader would look further on from a
 * stray `<` and take a later tag for it. The bound on the digits changes no answer, and is no test's to
 * notice: Oriel's numbers are safe integers, 16 digits at most, so a longer one is refused by the comparison
 * with the number that was sent; and since a tag that fails refuses the whole answer, the reader stays linear
 * with `\d+` too. It stays to say what Oriel writes. Keep the pattern free of nested repetition.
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
/** A place with no text in the source may receive this in the answer, and nothing else. */
const BLANK = /^\s*$/u;
/** One character of white space. */
const BLANK_CHAR = /^\s$/u;
/** A text that holds a character other than white space. */
const SOLID = /\S/u;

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
    // `part === 0` is never the only thing that refuses: 0 would go on to the close below, which refuses it,
    // because every number open is positive. It stays to say that 0 is no element's number.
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
 * the source's one text there, or none. The answer must hold exactly the tags that were sent, in their order.
 * Outside the tags only the entities of `ENTITIES` are read: a `<` that is not the next tag, a bare `>` and a
 * `&` before anything that could begin another entity each refuse the answer. Text may move between places,
 * and the engine does move it, so the texts are then settled by these rules:
 *
 * - A place that had a text and gets none in the answer gets the empty string, or one space where the source
 *   text was white space alone.
 * - Text in a place that had none refuses the answer (there is nothing to write it into), unless it is white
 *   space alone. That becomes one space at the end of the text before it in the unit, unless that text ends
 *   in white space already; where no text comes before, one space at the start of the next text, unless that
 *   text starts with white space. An element side by side with another keeps the space between them.
 * - An element that held a character other than white space, at any depth inside it, and holds none in the
 *   answer refuses it: a link must not lose its words. The unit then goes text by text.
 */
export function decode(answer: string, parts: readonly Part[]): readonly string[] | null {
  if (!canEncode(parts)) return null;
  const plan = planOf(parts);
  const answered = readPlaces(answer, plan);
  return answered === null ? null : settle(answered, plan);
}

/** What the answer to a unit must hold, and what each of its places held in the source. */
interface Plan {
  /** The tags in order: an opening tag's number as it is written, and `null` to close. */
  readonly tags: readonly (string | null)[];
  /** For each place, the index of its text among the unit's texts, or -1. */
  readonly textOf: readonly number[];
  /** For each place, its source text holds a character other than white space. */
  readonly solid: readonly boolean[];
  /** For each place, its source text is white space alone. */
  readonly blank: readonly boolean[];
  /** For each element, the places inside it, at any depth: `first` to `last`. */
  readonly elements: readonly { readonly first: number; readonly last: number }[];
}

function planOf(parts: readonly Part[]): Plan {
  const tags: (string | null)[] = [];
  const textOf: number[] = [-1];
  const solid: boolean[] = [false];
  const blank: boolean[] = [false];
  const elements: { first: number; last: number }[] = [];
  const open: number[] = [];
  let texts = 0;
  for (const part of parts) {
    if (typeof part === 'string') {
      const place = tags.length;
      textOf[place] = texts++;
      solid[place] = SOLID.test(part);
      blank[place] = part !== '' && !solid[place];
      continue;
    }
    if (part > 0) open.push(tags.length + 1);
    else elements.push({ first: open.pop() ?? 0, last: tags.length });
    tags.push(part > 0 ? String(part) : null);
    textOf.push(-1);
    solid.push(false);
    blank.push(false);
  }
  return { tags, textOf, solid, blank, elements };
}

/**
 * The answer's text in each place, its entities read, or `null` when the answer holds anything but the tags
 * that were sent, in their order, and the five entities, or text in a place that had none.
 */
function readPlaces(answer: string, plan: Plan): string[] | null {
  const { tags, textOf } = plan;
  const answered: string[] = [];
  let pieces: string[] = [];
  /** Ends the current place. False when it holds text that has nowhere to go. */
  const endPlace = (): boolean => {
    const text = pieces.join('');
    pieces = [];
    if ((textOf[answered.length] ?? -1) < 0 && !BLANK.test(text)) return false;
    answered.push(text);
    return true;
  };

  const special = /[<&>]/g;
  let at = 0;
  for (let found = special.exec(answer); found !== null; found = special.exec(answer)) {
    const where = found.index;
    pieces.push(answer.slice(at, where));
    if (found[0] === '<') {
      const place = answered.length;
      const tag = readTag(answer, where);
      // `place >= tags.length` (a tag more than were sent) refuses nothing that would get through without
      // it: past the end `tags[place]` is undefined, which no tag's `open` is, and the count at the end
      // refuses an answer with a tag too many as well. It stays to keep the read inside `tags`.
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
  return answered.length === tags.length && endPlace() ? answered : null;
}

/** The unit's texts from the answer's places, by the rules of `decode`. */
function settle(answered: readonly string[], plan: Plan): string[] | null {
  const held = answered.map((text) => SOLID.test(text));
  const holds = (flags: readonly boolean[], first: number, last: number): boolean =>
    flags.slice(first, last + 1).includes(true);
  for (const { first, last } of plan.elements) {
    if (holds(plan.solid, first, last) && !holds(held, first, last)) return null;
  }

  const out: string[] = [];
  let spaceFirst = false;
  answered.forEach((text, place) => {
    if ((plan.textOf[place] ?? -1) >= 0) {
      const own = text === '' && plan.blank[place] ? ' ' : text;
      out.push(spaceFirst && !startsBlank(own) ? ` ${own}` : own);
      spaceFirst = false;
    } else if (text !== '') {
      const before = out.length - 1;
      if (before < 0) spaceFirst = true;
      else if (!endsBlank(out[before] ?? '')) out[before] += ' ';
    }
  });
  return out;
}

const startsBlank = (text: string): boolean => BLANK_CHAR.test(text.charAt(0));
const endsBlank = (text: string): boolean => BLANK_CHAR.test(text.charAt(text.length - 1));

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
