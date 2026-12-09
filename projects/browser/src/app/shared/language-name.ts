import { isLanguageCode } from '@oriel/contract';

/** The names of languages in English, and nothing where the browser has none (`fallback: 'none'`). */
const NAMES = new Intl.DisplayNames('en', { type: 'language', fallback: 'none' });

/**
 * A language's name in English, by its code: `German` for `de`, `Japanese` for `ja`. A code the browser has no
 * name for, and a text that is no language code at all, come back as they are. It never throws: only a
 * language code is put to `Intl.DisplayNames`, which throws on a text that is not one.
 */
export function languageName(code: string): string {
  return isLanguageCode(code) ? (NAMES.of(code) ?? code) : code;
}
