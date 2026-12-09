/**
 * ONNX Runtime's binary, which the picture reader runs on, as Oriel ships it, and the one way main reads it: by
 * its pin. The reader's view is never served the binary; main reads it here, checks its size and SHA-256, and
 * sends its bytes in `start`. The build copies it from the package under the same pin (`tools/ort-files.mjs`).
 *
 * Pure: it reads a file, and never imports `electron`.
 */
import { READER_BINARY_PATH } from '../../paths';
import { type EngineBinaryDisk, readEngineBinary } from '../engine-pin';

/** `dist/ort-wasm-simd-threaded.wasm` of `onnxruntime-web` 1.31.1. */
export const READER_BINARY_PIN = {
  sizeBytes: 14_848_852,
  sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d',
} as const;

export interface ReaderBinaryOptions {
  /**
   * The reader that answers by rule: no binary is read, and `start` carries `null`. It is the engine's flag
   * (`scriptedEngineAsked`): only an unpackaged Oriel takes it.
   */
  readonly scripted: boolean;
  /** `READER_BINARY_PATH`, unless a test names another. */
  readonly file?: string;
  readonly pin?: { readonly sizeBytes: number; readonly sha256: string };
  /** The file system, unless a test stands in for it. */
  readonly disk?: EngineBinaryDisk;
}

/**
 * The binary's bytes, read fresh and held to the pin as the engine's are (the size first, so that a file of
 * another size is never read whole, then the hash of what was read), or `null` for the reader that answers by
 * rule. Rejects when the file is not there or is not the pinned one: the client then answers `reader`, and no
 * view is told anything of the file.
 */
export function readReaderBinary(options: ReaderBinaryOptions): Promise<Uint8Array | null> {
  return readEngineBinary({
    scripted: options.scripted,
    file: options.file ?? READER_BINARY_PATH,
    pin: options.pin ?? READER_BINARY_PIN,
    ...(options.disk === undefined ? {} : { disk: options.disk }),
  });
}
