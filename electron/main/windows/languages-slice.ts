/**
 * What a window shows of the languages Oriel translates and of the readers of their text in pictures (the
 * `languages` slice), and whether that window may change them. Pure: the window and its requests both read it
 * from here.
 */
import type { LanguagesState } from '@oriel/contract';
import type { Pictures } from '../translation/pictures/types';
import type { Translation } from '../translation/types';

/**
 * A language's files, and a picture reader's, may be fetched and removed, and "always" changed, from this
 * window: never from a private one, and nowhere when Oriel keeps nothing on disk.
 */
export function canChangeLanguages(
  translation: Pick<Translation, 'writable'>,
  isPrivate: boolean,
): boolean {
  return !isPrivate && translation.writable;
}

export function languagesOf(
  translation: Pick<Translation, 'languages' | 'writable'>,
  pictures: Pick<Pictures, 'readers'>,
  isPrivate: boolean,
): LanguagesState {
  return {
    pairs: translation.languages.get(),
    readers: pictures.readers.get(),
    canChange: canChangeLanguages(translation, isPrivate),
  };
}
