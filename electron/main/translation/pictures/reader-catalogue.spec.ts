import { describe, expect, it } from 'vitest';
import { MAX_READER_FILE_BYTES } from '../../../engines/reader-protocol';
import { allowedAddress } from '../../ai/download-rules';
import {
  isReaderFileName,
  isReaderPartId,
  MAX_READERS,
  MAX_VOCAB_BYTES,
  PICTURE_READERS,
  READER_KINDS,
  readerFileName,
  readerPartId,
  readerSize,
  readReaderCatalogue,
} from './reader-catalogue';
import type { ReaderSpec } from './types';

const HASH = 'a'.repeat(64);
const ENDINGS: Readonly<Record<string, string>> = {
  detector: 'onnx',
  encoder: 'onnx',
  decoder: 'onnx',
  vocab: 'txt',
};

function part(from: string, kind: string, change: Record<string, unknown> = {}) {
  return {
    kind,
    id: `${from}.${kind}`,
    file: `${from}.${kind}.${ENDINGS[kind] ?? 'x'}`,
    url: `http://127.0.0.1:4100/readers/run/${from}.${kind}`,
    sizeBytes: 100,
    sha256: HASH,
    ...change,
  };
}

function reader(from = 'ja', change: Record<string, unknown> = {}) {
  return {
    from,
    parts: [
      part(from, 'detector'),
      part(from, 'encoder'),
      part(from, 'decoder'),
      part(from, 'vocab'),
    ],
    ...change,
  };
}

/** A catalogue of one reader whose part `at` is changed. */
const withPart = (at: number, change: Record<string, unknown>) => {
  const one = reader();
  return [
    {
      ...one,
      parts: one.parts.map((each, index) => (index === at ? { ...each, ...change } : each)),
    },
  ];
};

describe('PICTURE_READERS', () => {
  it('pins Japanese, four files, as Hugging Face gave them at the pinned commits', () => {
    expect(PICTURE_READERS.map((each) => each.from)).toEqual(['ja']);
    const japanese = PICTURE_READERS[0] as ReaderSpec;
    expect(japanese.parts.map((each) => each.kind)).toEqual(READER_KINDS);
    expect(japanese.parts).toEqual([
      {
        kind: 'detector',
        id: 'ja.detector',
        file: 'ja.detector.onnx',
        url: 'https://huggingface.co/ogkalu/comic-text-and-bubble-detector/resolve/16e8a622f91fabc6b5b65c96d32d1183f8843546/detector_int8.onnx',
        sizeBytes: 43_838_857,
        sha256: 'b5022ad46416b6fe4f88b0cc082cfd2ff5b1cfc624088c2f19879485493f5913',
      },
      {
        kind: 'encoder',
        id: 'ja.encoder',
        file: 'ja.encoder.onnx',
        url: 'https://huggingface.co/onnx-community/manga-ocr-base-ONNX/resolve/f9023406bb2f6b17df67bc4a327c56ecd20611f0/onnx/encoder_model_int8.onnx',
        sizeBytes: 86_967_767,
        sha256: 'ddd1af56963093795705fa38da6ce7e6567d1658e7c7359db7e13fcd37dbf279',
      },
      {
        kind: 'decoder',
        id: 'ja.decoder',
        file: 'ja.decoder.onnx',
        url: 'https://huggingface.co/onnx-community/manga-ocr-base-ONNX/resolve/f9023406bb2f6b17df67bc4a327c56ecd20611f0/onnx/decoder_model_int8.onnx',
        sizeBytes: 29_627_936,
        sha256: '2e7177d2b0a59f1c612b694ed70c13971bee765cc2b2bc7bc9376e4753652f27',
      },
      {
        kind: 'vocab',
        id: 'ja.vocab',
        file: 'ja.vocab.txt',
        url: 'https://huggingface.co/kha-white/manga-ocr-base/resolve/aa6573bd10b0d446cbf622e29c3e084914df9741/vocab.txt',
        sizeBytes: 24_072,
        sha256: '344fbb6b8bf18c57839e924e2c9365434697e0227fac00b88bb4899b78aa594d',
      },
    ]);
  });

  it('keeps to its own reader, and fetches from Hugging Face over https alone, each file at a commit', () => {
    expect(readReaderCatalogue(JSON.parse(JSON.stringify(PICTURE_READERS)))).toEqual(
      PICTURE_READERS,
    );
    for (const each of PICTURE_READERS.flatMap((one) => one.parts)) {
      expect(allowedAddress(each.url, { loopbackHttp: false })).toBe(each.url);
      expect(each.url).toMatch(
        /^https:\/\/huggingface\.co\/[\w-]+\/[\w-]+\/resolve\/[0-9a-f]{40}\//,
      );
    }
  });

  it('says what a download of a reader fetches: 160 MB for Japanese', () => {
    expect(readerSize(PICTURE_READERS[0] as ReaderSpec)).toBe(160_458_632);
  });
});

describe('the names of a reader’s files', () => {
  it('are its language, its kind and the kind’s ending, one part of a path', () => {
    expect(readerPartId('ja', 'detector')).toBe('ja.detector');
    expect(readerFileName('ja', 'detector')).toBe('ja.detector.onnx');
    expect(readerFileName('ja', 'vocab')).toBe('ja.vocab.txt');
    for (const kind of READER_KINDS) {
      expect(isReaderPartId(readerPartId('ko', kind))).toBe(true);
      expect(isReaderFileName(readerFileName('ko', kind))).toBe(true);
    }
    for (const name of [
      'ja.detector',
      'ja.vocab.onnx',
      'ja.detector.txt',
      'ja.detector.onnx.part',
      '../ja.detector.onnx',
      'x/ja.detector.onnx',
      'JA.detector.onnx',
      'ja.other.onnx',
      'ja-en.model.zst',
      '.onnx',
    ]) {
      expect(isReaderFileName(name)).toBe(false);
    }
    expect(isReaderPartId('ja.vocab.txt')).toBe(false);
    expect(isReaderPartId('ja-en.vocab')).toBe(false);
    expect(isReaderPartId('../ja.vocab')).toBe(false);
  });
});

describe('readReaderCatalogue', () => {
  it('reads a catalogue as the tests write it', () => {
    expect(readReaderCatalogue([reader('ja'), reader('ko')])).toEqual([reader('ja'), reader('ko')]);
  });

  it('takes nothing but a list of readers, and not too many', () => {
    for (const value of [undefined, null, 'x', 1, {}, { readers: [reader()] }, []]) {
      expect(readReaderCatalogue(value)).toBeNull();
    }
    const many = Array.from({ length: MAX_READERS + 1 }, (_, at) =>
      reader(`a${String.fromCharCode(97 + at)}`),
    );
    expect(readReaderCatalogue(many)).toBeNull();
    expect(readReaderCatalogue(many.slice(0, MAX_READERS))).toHaveLength(MAX_READERS);
  });

  it('refuses a reader with a field too many or too few, or two readers of one language', () => {
    expect(readReaderCatalogue([reader('ja', { to: 'en' })])).toBeNull();
    const { parts: _parts, ...noParts } = reader();
    expect(readReaderCatalogue([noParts])).toBeNull();
    expect(readReaderCatalogue([reader('ja'), reader('ja')])).toBeNull();
  });

  it('refuses a language that is not a code', () => {
    for (const from of ['JA', 'jpn-x', '', '../', 'j']) {
      expect(readReaderCatalogue([reader(from)])).toBeNull();
    }
  });

  it('refuses parts that are not the four, in their order', () => {
    const one = reader();
    const [detector, encoder, decoder, vocab] = one.parts;
    expect(readReaderCatalogue([{ ...one, parts: one.parts.slice(0, 3) }])).toBeNull();
    expect(readReaderCatalogue([{ ...one, parts: [...one.parts, vocab] }])).toBeNull();
    expect(
      readReaderCatalogue([{ ...one, parts: [encoder, detector, decoder, vocab] }]),
    ).toBeNull();
    expect(readReaderCatalogue([{ ...one, parts: 'detector' }])).toBeNull();
  });

  it('refuses a part whose id or file is not its reader’s, or names a path', () => {
    expect(readReaderCatalogue(withPart(0, { id: 'ko.detector' }))).toBeNull();
    expect(readReaderCatalogue(withPart(0, { id: '../ja.detector' }))).toBeNull();
    expect(readReaderCatalogue(withPart(0, { file: 'ja.encoder.onnx' }))).toBeNull();
    expect(readReaderCatalogue(withPart(0, { file: '../ja.detector.onnx' }))).toBeNull();
    expect(readReaderCatalogue(withPart(0, { file: 'ja.detector.onnx/../../x' }))).toBeNull();
    expect(readReaderCatalogue(withPart(3, { file: 'ja.vocab.onnx' }))).toBeNull();
    expect(readReaderCatalogue(withPart(1, { kind: 'detector' }))).toBeNull();
    expect(readReaderCatalogue(withPart(1, { extra: true }))).toBeNull();
    const { file: _file, ...noFile } = part('ja', 'decoder');
    const one = reader();
    expect(
      readReaderCatalogue([
        { ...one, parts: one.parts.map((each, at) => (at === 2 ? noFile : each)) },
      ]),
    ).toBeNull();
  });

  it('refuses sizes out of bounds, and a vocabulary larger than any the pipeline reads', () => {
    for (const sizeBytes of [
      0,
      -1,
      1.5,
      '100',
      MAX_READER_FILE_BYTES + 1,
      Number.MAX_SAFE_INTEGER + 2,
      NaN,
      null,
    ]) {
      expect(readReaderCatalogue(withPart(0, { sizeBytes }))).toBeNull();
    }
    expect(readReaderCatalogue(withPart(1, { sizeBytes: MAX_READER_FILE_BYTES }))).not.toBeNull();
    expect(readReaderCatalogue(withPart(3, { sizeBytes: MAX_VOCAB_BYTES }))).not.toBeNull();
    expect(readReaderCatalogue(withPart(3, { sizeBytes: MAX_VOCAB_BYTES + 1 }))).toBeNull();
  });

  it('refuses hashes that are not 64 lower-case hex digits', () => {
    for (const hash of [
      'a'.repeat(63),
      'a'.repeat(65),
      'A'.repeat(64),
      'g'.repeat(64),
      ` ${'a'.repeat(63)}`,
      1,
    ]) {
      expect(readReaderCatalogue(withPart(0, { sha256: hash }))).toBeNull();
    }
  });

  it('refuses addresses the download may not ask', () => {
    for (const url of [
      'http://files.example/ja.detector.onnx',
      'https://user:secret@files.example/ja.detector.onnx',
      'file:///etc/passwd',
      'https://localhost/x.onnx',
      'https://192.168.1.4/x.onnx',
      'http://192.168.1.4/x.onnx',
      'https://nas.lan/x.onnx',
      'javascript:alert(1)',
      `https://files.example/${'x'.repeat(2100)}`,
      'not an address',
      42,
    ]) {
      expect(readReaderCatalogue(withPart(0, { url }))).toBeNull();
    }
    expect(
      readReaderCatalogue(withPart(0, { url: 'https://files.example/ja.detector.onnx' })),
    ).not.toBeNull();
    expect(
      readReaderCatalogue(withPart(0, { url: 'http://localhost:4100/x.onnx' })),
    ).not.toBeNull();
  });

  it('reads only its own fields, and keeps no reference to what it read', () => {
    const value = [reader()];
    const read = readReaderCatalogue(value);
    expect(read?.[0]).not.toBe(value[0]);
    expect(read?.[0]?.parts[0]).not.toBe(value[0]?.parts[0]);
  });
});
