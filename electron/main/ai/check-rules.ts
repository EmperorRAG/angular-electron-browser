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
 */

/** The most sentences of one page that go to the model. */
export const MAX_PAGE_CHECKS = 12;

/**
 * The longest text of a check, in UTF-16 code units: the host's limit (`MAX_CHECK_LENGTH` in
 * `ai-host/protocol.ts`), which the host holds a `task` to as well.
 */
export const MAX_CHECK_TEXT = 600;

/**
 * A character that may not be in a text of a check: the control characters of C0 and C1, and the line and
 * paragraph separators. A line break could forge the labels of the prompt's lines.
 */
const FORBIDDEN = /[\u{0}-\u{1f}\u{7f}-\u{9f}\u{2028}\u{2029}]/u;

/** A language as a check names it: a primary subtag, and at most two more (`de`, `zh-Hant`). */
const LANGUAGE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}$/;

/** Whether `value` is a text that may go to the model in a check: 1 to 600 characters, not blank, one line. */
export function isCheckText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= MAX_CHECK_TEXT &&
    value.trim() !== '' &&
    !FORBIDDEN.test(value)
  );
}

/** Whether `value` names a language as a check does. */
export function isCheckLanguage(value: unknown): value is string {
  return typeof value === 'string' && LANGUAGE.test(value);
}

/** The text in Unicode's composed form, with each run of white space one space and none at either end. */
export function normalize(text: string): string {
  return text.normalize('NFC').replace(/\s+/gu, ' ').trim();
}

/**
 * A number: digits, and further groups of digits after a point, a comma, an apostrophe, a space, a no-break
 * space or a narrow no-break space, as the languages write their thousands and their decimals.
 */
const NUMBER = /[0-9]+(?:[.,' \u{a0}\u{202f}][0-9]+)*/gu;

/**
 * The numbers of a text as a sorted list of their digits alone: `1.000,5` and `1,000.5` are one number, as
 * they are in German and in English.
 */
export function numbersOf(text: string): readonly string[] {
  return (text.normalize('NFC').match(NUMBER) ?? [])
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
export function pickDoubtful(
  pairs: readonly { readonly source: string; readonly translation: string }[],
  from: string,
  to: string,
): readonly number[] {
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
}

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

/** The least share of its character pairs that a correction keeps of the first translation. */
const MIN_SIMILARITY = 0.35;

/**
 * Whether the model's correction may take the first translation's place. It must be a text a check may carry,
 * hold nothing like a marker of the model's (`<|`, `|>`), differ from the first translation, have the source's
 * numbers, be between 0.6 times the first translation's length and 1.6 times it and 12 characters more, share
 * at least 0.35 of its character pairs with it, not be the source, and not bring back two letters or more of a
 * script of the source's other than Latin.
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
    lettersOf(now, sourceScripts(original)) <= MAX_LEFT_LETTERS
  );
}
