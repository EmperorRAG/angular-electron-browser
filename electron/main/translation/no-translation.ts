/**
 * A translation service that offers nothing: every tab is `none`, no language is listed, and every request is
 * let go. It stands where the real service (`translation.ts`) goes until that is wired in, and it keeps the tab
 * controller and the windows to the one interface they will meet it by.
 */
import { type LanguagePair, NO_TRANSLATION } from '@oriel/contract';
import { createStore } from '../store';
import type { Translation } from './types';

export function noTranslation(): Translation {
  const nothing = (): void => undefined;
  return {
    stateOf: () => NO_TRANSLATION,
    pageReady: nothing,
    pageGone: nothing,
    onChange: () => nothing,
    translate: nothing,
    showOriginal: nothing,
    languages: createStore<readonly LanguagePair[]>([]),
    writable: false,
    download: nothing,
    cancel: nothing,
    remove: nothing,
    setAlways: nothing,
    close: nothing,
  };
}
