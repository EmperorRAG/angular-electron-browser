/**
 * Which language a page is in, as far as Oriel can translate it: Japanese when its text is full enough of kana,
 * or else the language the page declares, made safe. Both come from the page, so neither is trusted: the
 * answer is always one of the languages Oriel has a pair for, or `null`.
 *
 * Pure: it never imports `electron`.
 */
import type { Probe } from './types';

/** Fewer letters than this in the sample, and the kana are not counted. */
export const MIN_LETTERS = 20;
/** Kana must be at least one in this many of the sample's letters for the page to count as Japanese. */
export const KANA_ONE_IN = 10;

const LETTER = /\p{L}/u;
/**
 * Hiragana and katakana, with the marks both use: the long vowel mark `ー` and the iteration marks. Only
 * letters are counted, so the punctuation that the two scripts share with Chinese is not.
 */
const KANA = /[\p{Script_Extensions=Hiragana}\p{Script_Extensions=Katakana}]/u;
/**
 * A declared language: a primary subtag of two or three letters, and any subtags after it. `_` is taken for
 * `-`, as pages write it so. Every repetition begins with its separator, so a test is linear.
 */
const LANGUAGE_TAG = /^([A-Za-z]{2,3})(?:[-_][A-Za-z0-9]{1,8})*$/;

/**
 * The language to translate the page from: `ja` when kana are a tenth or more of at least 20 letters of
 * `probe.sample` and `ja` is in `from`. Otherwise the primary subtag of `probe.lang` in lower case, when it is
 * in `from`. `null` when that is `to`, unknown, empty or not a language code at all.
 */
export function detect(probe: Probe, from: readonly string[], to: string): string | null {
  const found = looksJapanese(probe.sample) && from.includes('ja') ? 'ja' : declared(probe.lang);
  return found !== null && found !== to && from.includes(found) ? found : null;
}

function looksJapanese(sample: unknown): boolean {
  if (typeof sample !== 'string') return false;
  let letters = 0;
  let kana = 0;
  for (const char of sample) {
    if (!LETTER.test(char)) continue;
    letters += 1;
    if (KANA.test(char)) kana += 1;
  }
  // In whole numbers: a tenth of 30 letters, as a fraction, is a hair over 3.
  return letters >= MIN_LETTERS && kana * KANA_ONE_IN >= letters;
}

/**
 * The primary subtag of a declared language, in lower case, or `null` when the value is not a language tag.
 * It is read as Chromium's translation reads it: white space around it is let go, and of a list (a
 * content-language meta may name several) the first is taken.
 */
function declared(lang: unknown): string | null {
  if (typeof lang !== 'string') return null;
  const first = lang.split(',', 1)[0]?.trim() ?? '';
  const match = LANGUAGE_TAG.exec(first);
  return match?.[1]?.toLowerCase() ?? null;
}
