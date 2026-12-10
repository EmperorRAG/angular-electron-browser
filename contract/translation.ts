/**
 * Page translation, as the window UI and the main process both see it: what a tab's translation is doing, and
 * which languages' files are on the computer. The engine, the files and a page's text stay in main.
 */
import type { PictureReader } from './pictures';
import type { AiDownloadFailure } from './state';

/** A language by its primary subtag, in lower case: `de`, `ja`, `en`. */
export const isLanguageCode = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z]{2,3}$/.test(value);

/**
 * `none`: nothing is offered. `offered`: Oriel can translate this page and has not. `fetching`: the language's
 * files are being downloaded first. `working`: text is being written. `translated`: done. `failed`: see the
 * problem.
 */
export type TranslationPhase =
  'none' | 'offered' | 'fetching' | 'working' | 'translated' | 'failed';

/**
 * `files`: the language's files are not here and may not be fetched now, or their download failed. `engine`:
 * the engine stopped. `page`: the page did not answer. `site`: the engine stopped twice for this site in this
 * run.
 */
export type TranslationProblem = 'files' | 'engine' | 'page' | 'site';

export interface TabTranslation {
  readonly phase: TranslationPhase;
  /** The language the page is in, when Oriel can translate it: from `offered` on. */
  readonly from: string | null;
  /** `en` in this version. */
  readonly to: string;
  /** Blocks written so far, and blocks found so far, while `working`. */
  readonly done: number;
  readonly total: number;
  /** `translated`, but the page is longer than Oriel reads. */
  readonly partial: boolean;
  /** Sentences the model read, and sentences it changed. */
  readonly checked: number;
  readonly changed: number;
  /** Set with `failed`. */
  readonly problem: TranslationProblem | null;
}

export const NO_TRANSLATION: TabTranslation = {
  phase: 'none',
  from: null,
  to: 'en',
  done: 0,
  total: 0,
  partial: false,
  checked: 0,
  changed: 0,
  problem: null,
};

/** Why a download of a language's files, or a picture reader's, stopped: the same words as a model's, `gone` its own. */
export type LanguageFailure = AiDownloadFailure;

export type LanguageFiles =
  | { readonly kind: 'absent' }
  | { readonly kind: 'downloading'; readonly receivedBytes: number }
  | { readonly kind: 'ready' }
  | { readonly kind: 'failed'; readonly reason: LanguageFailure };

/** One direction Oriel can translate, and where its files stand. */
export interface LanguagePair {
  readonly from: string;
  readonly to: string;
  /** What Download fetches. */
  readonly sizeBytes: number;
  readonly files: LanguageFiles;
  /** "Always translate" this language. */
  readonly always: boolean;
}

export interface LanguagesState {
  readonly pairs: readonly LanguagePair[];
  /** The picture readers Oriel offers, one for each language it reads in pictures, and where their files stand. */
  readonly readers: readonly PictureReader[];
  /** Files may be fetched and removed, and "always" changed, from this window. `false` in a private one. */
  readonly canChange: boolean;
}
