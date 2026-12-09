/**
 * The picture readers on offer, and whether they came from a test catalogue: what the composition root gives the
 * store of the readers' files (`createReaders`), as `languageCatalogue()` does for the languages.
 *
 * An unpackaged Oriel (development and the end-to-end tests) reads its readers from the file that
 * `ORIEL_PICTURE_CATALOGUE` names when there is one, so that a test fetches small files from the fixture site,
 * over plain http to this computer. A packaged Oriel ignores the variable: whoever can set a variable for the app
 * could otherwise name any file on any server, and Oriel would fetch it and hand it to the reader.
 *
 * A test catalogue that cannot be read offers no reader rather than the real ones: a test must never fetch Hugging
 * Face's files.
 */
import { app } from 'electron';
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { isPackaged } from '../../paths';
import { PICTURE_READERS, readReaderCatalogue } from './reader-catalogue';
import type { ReaderSpec } from './types';

/** The largest catalogue file read: one reader is under one kilobyte. */
const MAX_CATALOGUE_BYTES = 64 * 1024;
/** So that opening a pipe does not wait for somebody to write to it. Windows has none, and no such pipes. */
const NO_WAIT = constants.O_NONBLOCK ?? 0;

export interface ReaderCatalogue {
  readonly specs: readonly ReaderSpec[];
  /** The readers are the tests': their addresses may be plain http to this computer (`AddressRule.loopbackHttp`). */
  readonly test: boolean;
}

/** The text of `file` when it is a file of `MAX_CATALOGUE_BYTES` at most, in UTF-8; `null` otherwise. */
function smallText(file: string): string | null {
  let descriptor: number;
  try {
    descriptor = openSync(file, constants.O_RDONLY | NO_WAIT);
  } catch {
    return null;
  }
  try {
    if (!fstatSync(descriptor).isFile()) {
      return null;
    }
    // One byte more than may be read: a file that fills it is too large, whatever its size said before.
    const bytes = new Uint8Array(MAX_CATALOGUE_BYTES + 1);
    let length = 0;
    while (length < bytes.length) {
      const read = readSync(descriptor, bytes, length, bytes.length - length, length);
      if (read <= 0) {
        break;
      }
      length += read;
    }
    return length > MAX_CATALOGUE_BYTES
      ? null
      : new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length));
  } catch {
    return null;
  } finally {
    closeSync(descriptor);
  }
}

/**
 * The readers of the catalogue in `file`, or Oriel's own when no file is named. `file` is what an unpackaged Oriel
 * was given; a packaged one passes `undefined`.
 */
export function readerCatalogueFrom(file: string | undefined): ReaderCatalogue {
  if (!file) {
    return { specs: PICTURE_READERS, test: false };
  }
  const text = smallText(file);
  try {
    const specs = text === null ? null : readReaderCatalogue(JSON.parse(text));
    if (specs) {
      return { specs, test: true };
    }
  } catch {
    // Not JSON: no catalogue.
  }
  console.error(
    'Oriel: ORIEL_PICTURE_CATALOGUE names no catalogue that can be read. No picture reader is offered.',
  );
  return { specs: [], test: true };
}

/** The readers this copy of Oriel offers. Only an unpackaged one reads `ORIEL_PICTURE_CATALOGUE`. */
export function readerCatalogue(): ReaderCatalogue {
  return readerCatalogueFrom(
    isPackaged(app.isPackaged) ? undefined : process.env['ORIEL_PICTURE_CATALOGUE'],
  );
}
