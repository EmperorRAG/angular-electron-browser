/**
 * The pairs on offer, and whether they came from a test catalogue: what the composition root gives the store of
 * language files (`createPacks`), as `modelCatalogue()` in `app/services.ts` does for the models.
 *
 * An unpackaged Oriel (development and the end-to-end tests) reads its pairs from the file that
 * `ORIEL_TRANSLATION_CATALOGUE` names when there is one, so that a test fetches small files from the fixture
 * site, over plain http to this computer. A packaged Oriel ignores the variable: whoever can set a variable for
 * the app could otherwise name any file on any server, and Oriel would fetch it and hand it to the engine.
 *
 * A test catalogue that cannot be read offers no pair rather than the real ones: a test must never fetch
 * Mozilla's files.
 */
import { app } from 'electron';
import { readFileSync, statSync } from 'node:fs';
import { isPackaged } from '../paths';
import { LANGUAGE_PAIRS, readLanguageCatalogue } from './language-catalogue';
import type { PairSpec } from './types';

/** The largest catalogue file read: two pairs are two kilobytes. */
const MAX_CATALOGUE_BYTES = 64 * 1024;

export interface LanguageCatalogue {
  readonly pairs: readonly PairSpec[];
  /** The pairs are the tests': their addresses may be plain http to this computer (`AddressRule.loopbackHttp`). */
  readonly test: boolean;
}

/**
 * The pairs of the catalogue in `file`, or Oriel's own when no file is named. `file` is what an unpackaged Oriel
 * was given; a packaged one passes `undefined`.
 */
export function catalogueFrom(file: string | undefined): LanguageCatalogue {
  if (!file) {
    return { pairs: LANGUAGE_PAIRS, test: false };
  }
  try {
    if (statSync(file).size <= MAX_CATALOGUE_BYTES) {
      const pairs = readLanguageCatalogue(JSON.parse(readFileSync(file, 'utf8')));
      if (pairs) {
        return { pairs, test: true };
      }
    }
  } catch {
    // Not there, not JSON: no catalogue either way.
  }
  console.error(
    'Oriel: ORIEL_TRANSLATION_CATALOGUE names no catalogue that can be read. No language is offered.',
  );
  return { pairs: [], test: true };
}

/** The pairs this copy of Oriel offers. Only an unpackaged one reads `ORIEL_TRANSLATION_CATALOGUE`. */
export function languageCatalogue(): LanguageCatalogue {
  return catalogueFrom(
    isPackaged(app.isPackaged) ? undefined : process.env['ORIEL_TRANSLATION_CATALOGUE'],
  );
}
