/**
 * Why a download stopped by itself, in a sentence: the one set of words for the translate popup and the
 * Settings page. A language's files and a picture reader's are several files ("the files"); a model is one file
 * ("the file"), and a fetched one names the site it came from where that site no longer offers it.
 */
import type { AiDownloadFailure, LanguageFailure } from '@oriel/contract';

/** Why a download of a language's files, or a picture reader's, stopped: the plan's Appendix C, to the letter. */
export const FILES_FAILURES: Readonly<Record<LanguageFailure, string>> = {
  network: 'The connection was lost.',
  refused: 'The server would not give the files.',
  gone: 'The server no longer offers the files.',
  mismatch: 'The files that arrived were not the right ones, so they were deleted.',
  space: 'The disk has too little free space for the files.',
  disk: 'The files could not be saved.',
};

/** Why a download of a language's files, or a picture reader's, stopped, in a sentence. */
export function filesFailure(reason: LanguageFailure): string {
  return FILES_FAILURES[reason];
}

/**
 * Why a download of a model's file stopped, in a sentence. `source` is the site the file is fetched from, or
 * `null` for one that came with Oriel, which has no site to name.
 */
export function fileFailure(reason: AiDownloadFailure, source: string | null): string {
  switch (reason) {
    case 'network':
      return 'The connection was lost.';
    case 'refused':
      return 'The server would not give the file.';
    case 'gone':
      return source ? `${source} no longer offers this file.` : 'The file is no longer offered.';
    case 'mismatch':
      return 'The file that arrived was not the right one, so it was deleted.';
    case 'space':
      return 'The disk has too little free space for the file.';
    case 'disk':
      return 'The file could not be saved.';
  }
}
