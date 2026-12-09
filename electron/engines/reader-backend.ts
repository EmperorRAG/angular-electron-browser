/**
 * What the reader's page asks of the thing that reads: ONNX Runtime with the real models (`reader-ort.ts`),
 * or the reader that answers by rule (`reader-scripted.ts`). It imports nothing but the port's shapes.
 */
import type { ReadLine } from './reader-protocol';

/** A decoded picture: RGBA, four bytes a pixel, rows from the top. */
export interface ReaderImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

export interface ReaderFilesIn {
  readonly detector: Uint8Array;
  readonly encoder: Uint8Array;
  readonly decoder: Uint8Array;
  readonly vocab: Uint8Array;
}

export interface ReaderBackend {
  /** `false`: it did not start. */
  start(): Promise<boolean>;
  /** `false`: these files are no reader. */
  load(from: string, files: ReaderFilesIn): Promise<boolean>;
  /** The lines in reading order, boxes in the image's pixels. `null`: reading failed. */
  read(from: string, image: ReaderImage): Promise<readonly ReadLine[] | null>;
  drop(from: string): Promise<void>;
}
