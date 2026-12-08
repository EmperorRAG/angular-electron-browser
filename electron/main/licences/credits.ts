/**
 * Chromium's credits, and whether a tab may have this Oriel's copy of them. Node's own modules and nothing of
 * Electron's.
 *
 * The credits are one document of about 5.6 MB, which a tab loads from a file as it is. A checkout has the file in
 * the build's folder. A package cannot keep it in its archive, since a tab loads no file from inside one, so it
 * lies beside the archive, where Electron's check of the archive does not reach.
 *
 * What holds it there is the pin: the document's size and its SHA-256, which the build writes beside the list of
 * licences (`tools/licences.mjs`) and a package keeps inside its archive (`tools/package.mjs`). A tab is given
 * the document only while it is a plain file of that size and with that hash. It is looked at anew each time it
 * is asked for: when the Licences page asks whether there are credits to offer, and at each press on its button.
 *
 * The tab reads the file by its name, a moment after it was hashed here: a file exchanged in that moment is not
 * caught, and whoever can exchange it can write in the folder Oriel is installed in. What the tab shows then is
 * to Oriel what any file of the computer is: a page without a bridge, of the one site that all local files are.
 */
import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** What Chromium's credits must be for a tab to have them. */
export interface CreditsPin {
  /** The document's length in bytes. */
  readonly bytes: number;
  /** Its SHA-256, in hex. */
  readonly sha256: string;
}

/** The pin's file and the document it speaks of. `electron/main/paths.ts` says where each is. */
export interface CreditsFiles {
  readonly pin: string;
  readonly document: string;
}

export interface Credits {
  /** The document's address, for a tab to load. `null`: this Oriel has no credits, or not the pinned ones. */
  url(): string | null;
}

/** The longest pin's file that is read: the build's is under a hundred bytes. */
export const MAX_PIN_BYTES = 1024;
/** The longest document a pin may speak of. Chromium's credits are under 6 MB: a pin that says more is no build's. */
export const MAX_CREDITS_BYTES = 32 * 1024 * 1024;

const SHA256 = /^[0-9a-f]{64}$/;
/** `O_NOFOLLOW` where the system has it. Windows has none; there the `lstat` before the open has to do. */
const NO_FOLLOW = constants.O_NOFOLLOW ?? 0;

/**
 * A pin as the build writes it: `{ "bytes": 5598557, "sha256": "…" }`. `null` unless it is exactly that: these
 * two fields and no other, a whole number of bytes that a document can have, and a hash in lower-case hex.
 */
export function readCreditsPin(value: unknown): CreditsPin | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const record = value as Readonly<Record<string, unknown>>;
  const { bytes, sha256 } = record;
  return Object.keys(record).length === 2 &&
    Object.hasOwn(record, 'bytes') &&
    Object.hasOwn(record, 'sha256') &&
    typeof bytes === 'number' &&
    Number.isSafeInteger(bytes) &&
    bytes > 0 &&
    bytes <= MAX_CREDITS_BYTES &&
    typeof sha256 === 'string' &&
    SHA256.test(sha256)
    ? { bytes, sha256 }
    : null;
}

/**
 * The bytes of `file` when it is a plain file that holds `most` bytes at the most. `undefined` when nothing is
 * there under that name, and `null` for everything else: a folder, a longer file, a file that cannot be read,
 * and a link, which would be hashed as what it points at now and loaded as what it points at later.
 *
 * How long the file is, is found by reading it: no more than `most` bytes and one are ever read, whatever the
 * file is or grows to meanwhile.
 */
function plainFile(file: string, most: number): Buffer | null | undefined {
  let handle: number | undefined;
  try {
    const found = lstatSync(file, { throwIfNoEntry: false });
    if (found === undefined) {
      return undefined;
    }
    if (!found.isFile()) {
      return null;
    }
    handle = openSync(file, constants.O_RDONLY | NO_FOLLOW);
    if (!fstatSync(handle).isFile()) {
      return null;
    }
    const bytes = Buffer.allocUnsafe(most + 1);
    let held = 0;
    while (held < bytes.length) {
      const read = readSync(handle, bytes, held, bytes.length - held, null);
      if (read <= 0) {
        break;
      }
      held += read;
    }
    return held <= most ? bytes.subarray(0, held) : null;
  } catch {
    return null;
  } finally {
    if (handle !== undefined) {
      closeSync(handle);
    }
  }
}

/** The pin in its file. `undefined`: there is no such file. `null`: there is one, and it holds no pin. */
function pinIn(file: string): CreditsPin | null | undefined {
  const bytes = plainFile(file, MAX_PIN_BYTES);
  if (!bytes) {
    return bytes;
  }
  try {
    return readCreditsPin(JSON.parse(bytes.toString('utf8')));
  } catch {
    return null;
  }
}

/** Whether `file` is the document `pin` speaks of: a plain file of that size, with that hash. */
function isPinned(file: string, pin: CreditsPin): boolean {
  const bytes = plainFile(file, pin.bytes);
  return (
    !!bytes &&
    bytes.length === pin.bytes &&
    createHash('sha256').update(bytes).digest('hex') === pin.sha256
  );
}

/**
 * This Oriel's copy of Chromium's credits, by its two files.
 *
 * An Oriel without a pin has no credits, and that is nobody's fault: a build made without Electron's binary
 * writes neither file, and says so. A pin that cannot be read, and a document that is not the pinned one, are
 * said once on the error stream, without a path, and the credits are not offered.
 */
export function createCredits(files: CreditsFiles): Credits {
  let said = false;
  return {
    url() {
      const pin = pinIn(files.pin);
      if (pin === undefined) {
        return null;
      }
      if (pin !== null && isPinned(files.document, pin)) {
        return pathToFileURL(files.document).href;
      }
      if (!said) {
        said = true;
        console.error(
          "Oriel: Chromium's credits are not the document this Oriel came with. They are not offered.",
        );
      }
      return null;
    },
  };
}
