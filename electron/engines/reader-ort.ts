/**
 * The reader that runs the real models in ONNX Runtime: the detector over the whole picture, then for each
 * region of text, in reading order, the encoder once and the decoder token by token. The maths is
 * `reader-pipeline.ts`; this file only runs it. `ort` is ONNX Runtime's own file beside the page, which the
 * page has set up before (its binary as bytes, one thread, no proxy, no log).
 *
 * The models' names, types and shapes, as spike 2 read them from the sessions:
 * - detector: `images` float32 `[1, 3, 640, 640]` and `orig_target_sizes` int64 `[1, 2]` (width, then height)
 *   to `labels` int64 `[1, 300]`, `boxes` float32 `[1, 300, 4]` (corners in the pixels of that size) and
 *   `scores` float32 `[1, 300]`;
 * - encoder: `pixel_values` float32 `[1, 3, 224, 224]` to `last_hidden_state` float32 `[1, 197, 768]`;
 * - decoder: `input_ids` int64 `[1, n]` and `encoder_hidden_states` float32 `[1, 197, 768]` to `logits`
 *   float32 `[1, n, 6144]`, asked for alone.
 * On one thread on an Apple M-series Mac: the detector 2.5 s a picture, a region 0.8 to 1.5 s.
 *
 * What a model answers is data: every output is checked for its type and size before it is read, and a
 * model that answers otherwise fails the picture. Nothing here logs, and a failure carries no text.
 */
import type { ReaderBackend, ReaderFilesIn, ReaderImage } from './reader-backend';
import {
  CROP_SIDE,
  cropInput,
  cutLine,
  DETECTOR_SIDE,
  detectorInput,
  detectorSizes,
  finished,
  isWholeImage,
  lineText,
  nextToken,
  orderRegions,
  readVocab,
  type Region,
  regionsOf,
  START_TOKEN,
} from './reader-pipeline';
import type { ReadLine } from './reader-protocol';
import { release, selfTest, SESSION_OPTIONS } from './reader-selftest';
import type { InferenceSession, Tensor } from './ort.js';

type Ort = typeof import('./ort.js');

/** The names each model must have, inputs and outputs, as spike 2 found them. */
export const MODEL_NAMES = {
  detector: { inputs: ['images', 'orig_target_sizes'], outputs: ['labels', 'boxes', 'scores'] },
  encoder: { inputs: ['pixel_values'], outputs: ['last_hidden_state'] },
  decoder: { inputs: ['input_ids', 'encoder_hidden_states'], outputs: ['logits'] },
} as const;

/** The detector's queries: it answers this many boxes, whatever the picture. */
const QUERIES = 300;
/** The encoder's answer: 197 positions of 768 values. */
const HIDDEN = [1, 197, 768] as const;

interface Loaded {
  readonly detector: InferenceSession;
  readonly encoder: InferenceSession;
  readonly decoder: InferenceSession;
  readonly vocab: readonly string[];
}

const sameNames = (names: readonly string[], wanted: readonly string[]): boolean =>
  names.length === wanted.length && wanted.every((name) => names.includes(name));

/** Whether a session has exactly the inputs and outputs its model must have. */
function named(session: InferenceSession, kind: keyof typeof MODEL_NAMES): boolean {
  const wanted = MODEL_NAMES[kind];
  return (
    sameNames(session.inputNames, wanted.inputs) && sameNames(session.outputNames, wanted.outputs)
  );
}

/** An output of the type and the dimensions a step must have, or a throw: the model answered otherwise. */
function output(
  answer: InferenceSession.ReturnType,
  name: string,
  type: 'float32' | 'int64',
  dims: readonly number[],
): Tensor {
  const tensor = answer[name];
  if (
    tensor?.type !== type ||
    tensor.dims.length !== dims.length ||
    tensor.dims.some((size, i) => size !== dims[i])
  ) {
    throw new Error('unexpected output');
  }
  return tensor;
}

function floats(tensor: Tensor): Float32Array {
  if (tensor.data instanceof Float32Array) {
    return tensor.data;
  }
  throw new Error('unexpected output');
}

function integers(tensor: Tensor): BigInt64Array {
  if (tensor.data instanceof BigInt64Array) {
    return tensor.data;
  }
  throw new Error('unexpected output');
}

export function createOrtBackend(ort: Ort): ReaderBackend {
  const readers = new Map<string, Loaded>();

  const drop = async (from: string): Promise<void> => {
    const loaded = readers.get(from);
    readers.delete(from);
    if (loaded) {
      await release(loaded.detector);
      await release(loaded.encoder);
      await release(loaded.decoder);
    }
  };

  /** The text of one region: the encoder once, then the decoder token by token. */
  const readRegion = async (
    loaded: Loaded,
    image: ReaderImage,
    region: Region,
  ): Promise<string> => {
    const encoded = await loaded.encoder.run({
      pixel_values: new ort.Tensor('float32', cropInput(image, region), [
        1,
        3,
        CROP_SIDE,
        CROP_SIDE,
      ]),
    });
    const hidden = output(encoded, 'last_hidden_state', 'float32', HIDDEN);
    floats(hidden);
    const ids = [START_TOKEN];
    while (!finished(ids)) {
      const step = await loaded.decoder.run(
        {
          input_ids: new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
          encoder_hidden_states: hidden,
        },
        ['logits'],
      );
      const logits = floats(
        output(step, 'logits', 'float32', [1, ids.length, loaded.vocab.length]),
      );
      ids.push(nextToken(logits, loaded.vocab.length));
    }
    return cutLine(lineText(ids, loaded.vocab));
  };

  const readImage = async (loaded: Loaded, image: ReaderImage): Promise<ReadLine[]> => {
    const detected = await loaded.detector.run({
      images: new ort.Tensor('float32', detectorInput(image), [1, 3, DETECTOR_SIDE, DETECTOR_SIDE]),
      orig_target_sizes: new ort.Tensor('int64', detectorSizes(image), [1, 2]),
    });
    const labels = integers(output(detected, 'labels', 'int64', [1, QUERIES]));
    const boxes = floats(output(detected, 'boxes', 'float32', [1, QUERIES, 4]));
    const scores = floats(output(detected, 'scores', 'float32', [1, QUERIES]));
    const lines: ReadLine[] = [];
    for (const region of orderRegions(
      regionsOf(labels, boxes, scores, image.width, image.height),
    )) {
      const text = await readRegion(loaded, image, region);
      if (text !== '') {
        lines.push({ x: region.x, y: region.y, w: region.w, h: region.h, text });
      }
    }
    return lines;
  };

  return {
    start: () => selfTest(ort),

    async load(from, files: ReaderFilesIn) {
      await drop(from);
      const vocab = readVocab(files.vocab);
      if (vocab === null) {
        return false;
      }
      const made: InferenceSession[] = [];
      try {
        for (const bytes of [files.detector, files.encoder, files.decoder]) {
          made.push(await ort.InferenceSession.create(bytes, SESSION_OPTIONS));
        }
        const [detector, encoder, decoder] = made;
        if (
          detector !== undefined &&
          encoder !== undefined &&
          decoder !== undefined &&
          named(detector, 'detector') &&
          named(encoder, 'encoder') &&
          named(decoder, 'decoder')
        ) {
          readers.set(from, { detector, encoder, decoder, vocab });
          return true;
        }
      } catch {
        // These files are no reader.
      }
      for (const session of made) {
        await release(session);
      }
      return false;
    },

    async read(from, image) {
      const loaded = readers.get(from);
      if (loaded === undefined || !isWholeImage(image)) {
        return null;
      }
      try {
        return await readImage(loaded, image);
      } catch {
        return null;
      }
    },

    drop,
  };
}
