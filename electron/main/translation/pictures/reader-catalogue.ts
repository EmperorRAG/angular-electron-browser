/**
 * The picture readers Oriel offers: for each language, the four files that read its text in pictures. A detector
 * finds the regions of text, manga-ocr's picture encoder and text decoder read each region, and the decoder's
 * vocabulary turns its tokens into characters. Each file is pinned by the commit of the repository it is fetched
 * from, its size and its SHA-256. A file that does not match its pins is never used.
 *
 * Pure: a list, and the reader of the tests' catalogue, which is read as a stranger's file.
 */
import { isLanguageCode } from '@oriel/contract';
import { MAX_READER_FILE_BYTES } from '../../../engines/reader-protocol';
import { allowedAddress } from '../../ai/download-rules';
import type { ReaderPart, ReaderSpec } from './types';

/** The four files of a reader, in the order a reader lists them. */
export const READER_KINDS: readonly ReaderPart['kind'][] = [
  'detector',
  'encoder',
  'decoder',
  'vocab',
];

/** What each kind of file is: a model is ONNX, the vocabulary one token a line. */
const EXTENSIONS: Readonly<Record<ReaderPart['kind'], string>> = {
  detector: 'onnx',
  encoder: 'onnx',
  decoder: 'onnx',
  vocab: 'txt',
};

/** `ja.detector`: the language, and the kind of file. */
export const readerPartId = (from: string, kind: ReaderPart['kind']): string => `${from}.${kind}`;

/** The name a part's file has on the disk: `ja.detector.onnx`, `ja.vocab.txt`. */
export const readerFileName = (from: string, kind: ReaderPart['kind']): string =>
  `${readerPartId(from, kind)}.${EXTENSIONS[kind]}`;

const PART_ID = /^[a-z]{2,3}\.(?:detector|encoder|decoder|vocab)$/;
const FILE_NAME = /^[a-z]{2,3}\.(?:(?:detector|encoder|decoder)\.onnx|vocab\.txt)$/;

/** Whether `id` names one file of a reader: `ja.detector`, `ja.encoder`, `ja.decoder`, `ja.vocab`. */
export const isReaderPartId = (id: string): boolean => PART_ID.test(id);

/** Whether a name is one a reader's file may have: one part of a path, a part's id and its kind's ending. */
export const isReaderFileName = (name: string): boolean => FILE_NAME.test(name);

/**
 * The most a vocabulary may hold. The pipeline reads 6,144 lines of 32 characters at most, under 800 KB in UTF-8;
 * the one pinned is 24 KB.
 */
export const MAX_VOCAB_BYTES = 1024 * 1024;
/** The most readers a catalogue may list. */
export const MAX_READERS = 8;
const MAX_URL_LENGTH = 2048;
const SHA256 = /^[0-9a-f]{64}$/;

const HUGGING_FACE = 'https://huggingface.co/';

/**
 * The pins, as the files at these commits were on 10 December 2026, each fetched and hashed on that day. All four
 * are Apache 2.0 by their cards: the detector is ogkalu's (on RT-DETR), the reader is kha-white's manga-ocr, and
 * its two halves are onnx-community's conversion of it, in 8-bit numbers.
 *
 * The same repository as the detector has a small one, `detector-v4-s_int8.onnx` (11,120,765 bytes, SHA-256
 * `5fe9e4f576e49d4e7e8b0e029d6d3cdc252abd4694113e1cae120e62c931ea79`): to ship that, its entry takes the
 * detector's place, and the rest stays as it is.
 */
export const PICTURE_READERS: readonly ReaderSpec[] = [
  {
    from: 'ja',
    parts: [
      {
        kind: 'detector',
        id: 'ja.detector',
        file: 'ja.detector.onnx',
        url: `${HUGGING_FACE}ogkalu/comic-text-and-bubble-detector/resolve/16e8a622f91fabc6b5b65c96d32d1183f8843546/detector_int8.onnx`,
        sizeBytes: 43_838_857,
        sha256: 'b5022ad46416b6fe4f88b0cc082cfd2ff5b1cfc624088c2f19879485493f5913',
      },
      {
        kind: 'encoder',
        id: 'ja.encoder',
        file: 'ja.encoder.onnx',
        url: `${HUGGING_FACE}onnx-community/manga-ocr-base-ONNX/resolve/f9023406bb2f6b17df67bc4a327c56ecd20611f0/onnx/encoder_model_int8.onnx`,
        sizeBytes: 86_967_767,
        sha256: 'ddd1af56963093795705fa38da6ce7e6567d1658e7c7359db7e13fcd37dbf279',
      },
      {
        kind: 'decoder',
        id: 'ja.decoder',
        file: 'ja.decoder.onnx',
        url: `${HUGGING_FACE}onnx-community/manga-ocr-base-ONNX/resolve/f9023406bb2f6b17df67bc4a327c56ecd20611f0/onnx/decoder_model_int8.onnx`,
        sizeBytes: 29_627_936,
        sha256: '2e7177d2b0a59f1c612b694ed70c13971bee765cc2b2bc7bc9376e4753652f27',
      },
      {
        kind: 'vocab',
        id: 'ja.vocab',
        file: 'ja.vocab.txt',
        url: `${HUGGING_FACE}kha-white/manga-ocr-base/resolve/aa6573bd10b0d446cbf622e29c3e084914df9741/vocab.txt`,
        sizeBytes: 24_072,
        sha256: '344fbb6b8bf18c57839e924e2c9365434697e0227fac00b88bb4899b78aa594d',
      },
    ],
  },
];

/** What a reader's four files come to together: what Download fetches. */
export const readerSize = (spec: ReaderSpec): number =>
  spec.parts.reduce((sum, part) => sum + part.sizeBytes, 0);

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** `value` when it is an object with exactly these fields, whatever they hold. */
function exactly(
  value: unknown,
  fields: readonly string[],
): Readonly<Record<string, unknown>> | null {
  if (!isRecord(value)) {
    return null;
  }
  const keys = Object.keys(value);
  return keys.length === fields.length && fields.every((field) => Object.hasOwn(value, field))
    ? value
    : null;
}

const isCount = (value: unknown, most: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 1 && value <= most;

const isHash = (value: unknown): value is string => typeof value === 'string' && SHA256.test(value);

/**
 * An address the download may ask: the download's own rule, with plain http to this computer allowed, since only
 * an unpackaged Oriel reads a catalogue of the tests' (`reader-source.ts`) and they fetch from the fixture site.
 */
const isAddress = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length <= MAX_URL_LENGTH &&
  allowedAddress(value, { loopbackHttp: true }) !== null;

const PART_FIELDS = ['kind', 'id', 'file', 'url', 'sizeBytes', 'sha256'];
const READER_FIELDS = ['from', 'parts'];

function readPart(value: unknown, from: string, kind: ReaderPart['kind']): ReaderPart | null {
  const entry = exactly(value, PART_FIELDS);
  if (!entry) {
    return null;
  }
  const { id, file, url, sizeBytes, sha256 } = entry;
  if (
    entry['kind'] !== kind ||
    id !== readerPartId(from, kind) ||
    file !== readerFileName(from, kind) ||
    !isAddress(url) ||
    !isCount(sizeBytes, kind === 'vocab' ? MAX_VOCAB_BYTES : MAX_READER_FILE_BYTES) ||
    !isHash(sha256)
  ) {
    return null;
  }
  return { kind, id, file, url, sizeBytes, sha256 };
}

function readReader(value: unknown): ReaderSpec | null {
  const entry = exactly(value, READER_FIELDS);
  if (!entry) {
    return null;
  }
  const { from, parts } = entry;
  if (!isLanguageCode(from) || !Array.isArray(parts) || parts.length !== READER_KINDS.length) {
    return null;
  }
  const read: ReaderPart[] = [];
  for (const [at, kind] of READER_KINDS.entries()) {
    const part = readPart(parts[at], from, kind);
    if (!part) {
      return null;
    }
    read.push(part);
  }
  return { from, parts: read };
}

/**
 * The tests' catalogue, read as a stranger's file: a list of readers exactly as `PICTURE_READERS` is written, each
 * with its four files in the order detector, encoder, decoder, vocab, and nothing else. `null` when anything of
 * it is not so: a field too many or too few, an id or a file name that is not the reader's own, a size out of
 * bounds, a hash that is not 64 hex digits, an address the download may not ask, or two readers of one language.
 */
export function readReaderCatalogue(value: unknown): readonly ReaderSpec[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_READERS) {
    return null;
  }
  const readers: ReaderSpec[] = [];
  for (const each of value as readonly unknown[]) {
    const reader = readReader(each);
    if (!reader || readers.some((other) => other.from === reader.from)) {
      return null;
    }
    readers.push(reader);
  }
  return readers;
}
