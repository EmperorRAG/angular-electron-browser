/**
 * Main's own rules for the check of a translated page: which sentences are worth the model's reading, and
 * which of the model's corrections are taken. Pure: texts in, an answer out.
 *
 * The model reads only what looks wrong by these rules, twelve sentences a page at most, so that a page costs
 * it little. And what the model writes back is a stranger's text until it has passed `acceptBetter`: a
 * correction is taken only when it is still mostly the first translation, with the source's numbers, of a
 * length near the first translation's, with nothing in it that looks like one of the model's markers and none
 * of the source's own letters brought back. A model that a page talked into writing something else altogether
 * gets nothing onto the page.
 *
 * A text of a check and a language are what the messages to the host allow (`isCheckText` and
 * `isCheckLanguage` in `ai-host/protocol.ts`): one line of 1 to 600 characters, and a code like `de` or
 * `zh-Hant`.
 */
import { isCheckLanguage, isCheckText } from '../../ai-host/protocol';
import { type Doubtful, MAX_PAGE_CHECKS } from './check-types';

export { isCheckLanguage, isCheckText, MAX_PAGE_CHECKS };

/** The text in Unicode's composed form, with each run of white space one space and none at either end. */
export function normalize(text: string): string {
  return text.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

/**
 * A number: digits, and further groups of digits after a point, a comma, an apostrophe, a space, a no-break
 * space or a narrow no-break space, as the languages write their thousands and their decimals.
 */
const NUMBER = /[0-9]+(?:[.,' \u{a0}\u{202f}][0-9]+)*/gu;

/** Full-width digits, and the full-width comma and full stop, as a Japanese or Chinese text may write them. */
const FULL_WIDTH = /[\u{ff0c}\u{ff0e}\u{ff10}-\u{ff19}]/gu;
/** How far a full-width form lies from its ASCII one. */
const FULL_WIDTH_OFFSET = 0xfee0;

/** The text with full-width digits, commas and full stops read as their ASCII ones. */
const fullWidthFolded = (text: string): string =>
  text.replace(FULL_WIDTH, (each) =>
    String.fromCodePoint((each.codePointAt(0) ?? FULL_WIDTH_OFFSET) - FULL_WIDTH_OFFSET),
  );

/**
 * The numbers of a text as a sorted list of their digits alone: `1.000,5` and `1,000.5` are one number, as
 * they are in German and in English.
 */
export function numbersOf(text: string): readonly string[] {
  return (fullWidthFolded(text.normalize('NFC')).match(NUMBER) ?? [])
    .map((number) => number.replace(/\D/gu, ''))
    .sort();
}

function sameNumbers(a: string, b: string): boolean {
  const left = numbersOf(a);
  const right = numbersOf(b);
  return left.length === right.length && left.every((digits, at) => digits === right[at]);
}

/** How many characters a text has, by code point. */
const lengthOf = (text: string): number => [...text].length;

/** Languages whose script says in few characters what others say in many. */
const DENSE: ReadonlySet<string> = new Set(['zh', 'ja', 'ko']);
const isDense = (language: string): boolean =>
  DENSE.has(language.split('-')[0]?.toLowerCase() ?? '');

/**
 * The scripts that are told apart, Latin aside. A letter of a script that is not in this list belongs to none
 * of them, and is never counted as the source's.
 */
const SCRIPTS: readonly RegExp[] = [
  /\p{Script=Arabic}/u,
  /\p{Script=Armenian}/u,
  /\p{Script=Bengali}/u,
  /\p{Script=Cyrillic}/u,
  /\p{Script=Devanagari}/u,
  /\p{Script=Ethiopic}/u,
  /\p{Script=Georgian}/u,
  /\p{Script=Greek}/u,
  /\p{Script=Gujarati}/u,
  /\p{Script=Gurmukhi}/u,
  /\p{Script=Han}/u,
  /\p{Script=Hangul}/u,
  /\p{Script=Hebrew}/u,
  /\p{Script=Hiragana}/u,
  /\p{Script=Kannada}/u,
  /\p{Script=Katakana}/u,
  /\p{Script=Khmer}/u,
  /\p{Script=Lao}/u,
  /\p{Script=Malayalam}/u,
  /\p{Script=Myanmar}/u,
  /\p{Script=Oriya}/u,
  /\p{Script=Sinhala}/u,
  /\p{Script=Tamil}/u,
  /\p{Script=Telugu}/u,
  /\p{Script=Thai}/u,
  /\p{Script=Tibetan}/u,
];

const LETTER = /\p{L}/u;
const letters = (text: string): readonly string[] => [...text].filter((each) => LETTER.test(each));

/** The scripts of the source's letters that are not Latin. */
function sourceScripts(source: string): readonly RegExp[] {
  const all = letters(source);
  return SCRIPTS.filter((script) => all.some((letter) => script.test(letter)));
}

/** How many letters of `text` are of one of these scripts. */
function lettersOf(text: string, scripts: readonly RegExp[]): number {
  return scripts.length === 0
    ? 0
    : letters(text).filter((letter) => scripts.some((script) => script.test(letter))).length;
}

/** How many letters of a script of the source's, other than Latin, may stay in a text. */
const MAX_LEFT_LETTERS = 1;

/** The words of a text: what lies between spaces and holds a letter or a digit. */
const wordsOf = (text: string): number =>
  text.split(' ').filter((word) => /[\p{L}\p{N}]/u.test(word)).length;

/** Whether one translated sentence looks wrong enough for the model to read. Both texts are normalized. */
function isDoubtful(source: string, translation: string, from: string, to: string): boolean {
  if (!sameNumbers(source, translation)) {
    return true;
  }
  const length = lengthOf(source);
  if (length >= 16 && isDense(from) === isDense(to)) {
    const ratio = lengthOf(translation) / length;
    if (ratio < 0.6 || ratio > 1.8) {
      return true;
    }
  }
  if (lettersOf(translation, sourceScripts(source)) > MAX_LEFT_LETTERS) {
    return true;
  }
  return translation === source && wordsOf(translation) >= 3;
}

/**
 * The indexes of the pairs that look wrong, in their order and `MAX_PAGE_CHECKS` at most. A pair whose source
 * or translation is no text a check may carry is never one of them, and with a language that a check cannot
 * name there are none.
 */
export const pickDoubtful: Doubtful = (pairs, from, to) => {
  if (!isCheckLanguage(from) || !isCheckLanguage(to)) {
    return [];
  }
  const picked: number[] = [];
  for (const [at, { source, translation }] of pairs.entries()) {
    if (picked.length >= MAX_PAGE_CHECKS) {
      break;
    }
    if (
      isCheckText(source) &&
      isCheckText(translation) &&
      isDoubtful(normalize(source), normalize(translation), from, to)
    ) {
      picked.push(at);
    }
  }
  return picked;
};

/** The pairs of neighbouring characters of a text, each with how often it is there. */
function bigrams(text: string): Map<string, number> {
  const chars = [...text.toLowerCase()];
  const counts = new Map<string, number>();
  for (let at = 0; at + 1 < chars.length; at += 1) {
    const pair = `${chars[at]}${chars[at + 1]}`;
    counts.set(pair, (counts.get(pair) ?? 0) + 1);
  }
  return counts;
}

/** Dice's coefficient over the two texts' character pairs: 1 for the same pairs, 0 for none in common. */
export function similarity(a: string, b: string): number {
  const left = bigrams(a);
  const right = bigrams(b);
  let total = 0;
  let shared = 0;
  for (const [pair, count] of left) {
    total += count;
    shared += Math.min(count, right.get(pair) ?? 0);
  }
  for (const count of right.values()) {
    total += count;
  }
  return total === 0 ? 0 : (2 * shared) / total;
}

/** A character of Unicode's category Cf: invisible, and some turn the text around (U+202E) or join it. */
const FORMAT = /\p{Cf}/u;
/** A letter or a mark: what a word is written with. */
const WRITTEN = /[\p{L}\p{M}]/u;

/**
 * Whether a correction brings a character the rules above would not see: one of category Cf that the first
 * translation does not hold, or a letter or a mark outside ASCII that neither the source nor the first
 * translation holds, whatever its case (a Cyrillic `о` where a Latin `o` stood). Read in the composed forms of
 * the texts as they are, since the correction is written into the page as it is.
 */
function bringsStrangers(source: string, translation: string, better: string): boolean {
  const before = [...translation.normalize('NFC')];
  const formats = new Set(before.filter((each) => FORMAT.test(each)));
  const known = new Set([...source.normalize('NFC'), ...before].map((each) => each.toLowerCase()));
  return [...better.normalize('NFC')].some(
    (each) =>
      (FORMAT.test(each) && !formats.has(each)) ||
      ((each.codePointAt(0) ?? 0) > 0x7f && WRITTEN.test(each) && !known.has(each.toLowerCase())),
  );
}

/** The least share of its character pairs that a correction keeps of the first translation. */
const MIN_SIMILARITY = 0.35;

/**
 * Whether the model's correction may take the first translation's place. It must be a text a check may carry,
 * hold nothing like a marker of the model's (`<|`, `|>`), differ from the first translation, have the source's
 * numbers, be between 0.6 times the first translation's length and 1.6 times it and 12 characters more, share
 * at least 0.35 of its character pairs with it, not be the source, not bring back two letters or more of a
 * script of the source's other than Latin, and bring no character the rules would not see (`bringsStrangers`).
 *
 * Not looked at: whether the correction adds or drops a negation. The model is asked to mend a wrong one, so
 * the rules cannot tell a mended negation from a broken one.
 */
export function acceptBetter(
  source: string,
  translation: string,
  better: string,
  from: string,
  to: string,
): boolean {
  if (
    !isCheckLanguage(from) ||
    !isCheckLanguage(to) ||
    !isCheckText(source) ||
    !isCheckText(translation) ||
    !isCheckText(better) ||
    better.includes('<|') ||
    better.includes('|>')
  ) {
    return false;
  }
  const was = normalize(translation);
  const now = normalize(better);
  const original = normalize(source);
  const length = lengthOf(now);
  const before = lengthOf(was);
  return (
    now !== was &&
    now !== original &&
    sameNumbers(original, now) &&
    length >= 0.6 * before &&
    length <= 1.6 * before + 12 &&
    similarity(now, was) >= MIN_SIMILARITY &&
    lettersOf(now, sourceScripts(original)) <= MAX_LEFT_LETTERS &&
    !bringsStrangers(source, translation, better)
  );
}
