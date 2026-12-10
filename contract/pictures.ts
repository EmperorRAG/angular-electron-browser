/**
 * Picture translation, as the window UI and the main process both see it: what a tab's pictures are doing,
 * and which picture readers are on the computer. A picture's bytes, the reader and what it reads stay in main.
 */
import type { LanguageFiles } from './translation';

/**
 * `none`: nothing was asked. `fetching`: the reader's files, or the language's, are downloaded first.
 * `working`: pictures are being read. `done`: a run has gone through its pictures. `failed`: see the problem.
 */
export type PicturesPhase = 'none' | 'fetching' | 'working' | 'done' | 'failed';

/**
 * `files`: the reader's files or the language's are not here and may not be fetched now, or a download
 * failed. `reader`: the reader stopped. `engine`: the translation engine stopped. `page`: the page did not
 * answer. `site`: the reader stopped twice for this site in this run of Oriel.
 */
export type PicturesProblem = 'files' | 'reader' | 'engine' | 'page' | 'site';

/** The two parts of what reads a language's pictures: the language's own files, and the picture reader's. */
export type PicturesPart = 'language' | 'reader';

export interface TabPictures {
  readonly phase: PicturesPhase;
  /** The language the pictures are read in: from `fetching` on. */
  readonly from: string | null;
  /** Pictures gone through so far, and pictures found, in the last run. */
  readonly done: number;
  readonly total: number;
  /** Lines of text shown translated, in this document. */
  readonly lines: number;
  /** Pictures of the last run that Oriel could not read. */
  readonly skipped: number;
  /** The page holds more pictures than one run reads. */
  readonly more: boolean;
  /** Set with `failed`. */
  readonly problem: PicturesProblem | null;
  /** With `fetching`: the files downloading now. With `failed` and `files`: the first part missing or failed. Else null. */
  readonly part: PicturesPart | null;
}

export const NO_PICTURES: TabPictures = {
  phase: 'none',
  from: null,
  done: 0,
  total: 0,
  lines: 0,
  skipped: 0,
  more: false,
  problem: null,
  part: null,
};

/** The files that read one language's text in pictures, and where they stand. */
export interface PictureReader {
  readonly from: string;
  /** What Download fetches. */
  readonly sizeBytes: number;
  readonly files: LanguageFiles;
}
