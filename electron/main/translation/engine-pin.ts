/**
 * The translation engine's binary, as Oriel ships it, and the one way main reads it: by its pin. The view is
 * never served the binary; main reads it here, checks its size and SHA-256, and sends its bytes in `start`.
 *
 * Pure: it reads a file, and never imports `electron`.
 */
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { ENGINE_BINARY_PATH } from '../paths';

/** Record 4.0 of `translations-wasm-v2`, unpacked. Record 3.0 has the same size and another hash. */
export const ENGINE_BINARY_PIN = {
  sizeBytes: 4_960_506,
  sha256: 'f38ef807636a7c994afedaab7ff8ffe0d590d21897f05139f747b80fd7bbe926',
} as const;

/** The variable an unpackaged Oriel takes to start the engine that answers by rule. */
export const SCRIPTED_ENGINE_VARIABLE = 'ORIEL_TRANSLATION_ENGINE';

/**
 * Whether the engine that answers by rule is asked for: only by an unpackaged Oriel, with the variable set to
 * `scripted`. `packaged` is `isPackaged(app.isPackaged)`, never Electron's answer alone.
 */
export const scriptedEngineAsked = (
  packaged: boolean,
  env: Readonly<Record<string, string | undefined>>,
): boolean => !packaged && env[SCRIPTED_ENGINE_VARIABLE] === 'scripted';

export interface EngineBinaryOptions {
  /** The engine that answers by rule: no binary is read, and `start` carries `null`. */
  readonly scripted: boolean;
  /** `ENGINE_BINARY_PATH`, unless a test names another. */
  readonly file?: string;
  readonly pin?: { readonly sizeBytes: number; readonly sha256: string };
  /** The file system, unless a test stands in for it. */
  readonly disk?: EngineBinaryDisk;
}

export interface EngineBinaryDisk {
  size(file: string): Promise<number>;
  read(file: string): Promise<Uint8Array>;
}

const DISK: EngineBinaryDisk = {
  size: async (file) => (await stat(file)).size,
  read: (file) => readFile(file),
};

/**
 * The binary's bytes, read fresh and held to the pin, or `null` for the engine that answers by rule. Rejects
 * when the file is not there or is not the pinned one: the client then answers `engine`, and no view is told
 * anything of the file.
 */
export async function readEngineBinary(options: EngineBinaryOptions): Promise<Uint8Array | null> {
  if (options.scripted) {
    return null;
  }
  const file = options.file ?? ENGINE_BINARY_PATH;
  const pin = options.pin ?? ENGINE_BINARY_PIN;
  const disk = options.disk ?? DISK;
  // The size first, so that a file of another size is never read whole.
  if ((await disk.size(file)) !== pin.sizeBytes) {
    throw new Error('The engine binary is not the pinned one.');
  }
  const bytes = await disk.read(file);
  // What was read is held to the hash alone: bytes of another length, from a file that changed since its size
  // was taken, have another hash too.
  if (createHash('sha256').update(bytes).digest('hex') !== pin.sha256) {
    throw new Error('The engine binary is not the pinned one.');
  }
  // A plain array of exactly these bytes, which crosses the port as a `Uint8Array`, whatever a Buffer would.
  return new Uint8Array(bytes);
}
