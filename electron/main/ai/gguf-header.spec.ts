import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ggufFile,
  type GgufSpec,
  type GgufValue,
  int32s,
  joined,
  lengthAnd,
  text,
  texts,
  u32,
  u64,
  uint32,
} from '../../testing/gguf';
import { seededRandom } from '../../testing/random';
import {
  GGUF_LIMITS,
  GGUF_TYPE,
  type GgufHeader,
  type GgufProblem,
  int32sOf,
  integerOf,
  readGgufHeader,
  TENSOR_BLOCKS,
  textOf,
  textRanges,
} from './gguf-header';

/** The tests' own model: a real file, of 1.2 MB. */
const STORIES = path.resolve(__dirname, '../../../e2e/fixtures/models/stories260K.gguf');

/** The header of a file that has a good one. */
function headerOf(file: Uint8Array, fileBytes = file.byteLength): GgufHeader {
  const read = readGgufHeader(file, fileBytes);
  if (!read.ok) {
    throw new Error(`no header: ${read.problem} at ${read.at}`);
  }
  return read.header;
}

/** Why a file's header is not read, or `read` when it is. */
function problemOf(file: Uint8Array, fileBytes = file.byteLength): GgufProblem | 'read' {
  const read = readGgufHeader(file, fileBytes);
  return read.ok ? 'read' : read.problem;
}

/** One tensor of 32 plain numbers: 128 bytes. */
const SMALL = { name: 'weights', dimensions: [32], type: 0 } as const;

/** A file with these entries and one small tensor. */
const withEntries = (entries: NonNullable<GgufSpec['entries']>): Uint8Array =>
  ggufFile({ entries, tensors: [SMALL] });

/** A file with one entry whose value is these bytes, written as they are after the key. */
const withValue = (bytes: Uint8Array): Uint8Array =>
  withEntries([['some.key', { type: 'raw', bytes }]]);

const EVERY_KIND: NonNullable<GgufSpec['entries']> = [
  ['general.architecture', text('llama')],
  ['a.uint8', { type: 'uint8', value: 200 }],
  ['a.int8', { type: 'int8', value: -100 }],
  ['a.uint16', { type: 'uint16', value: 60_000 }],
  ['a.int16', { type: 'int16', value: -30_000 }],
  ['a.uint32', { type: 'uint32', value: 4_000_000_000 }],
  ['a.int32', { type: 'int32', value: -2_000_000_000 }],
  ['a.float32', { type: 'float32', value: 0.5 }],
  ['a.yes', { type: 'bool', value: true }],
  ['a.no', { type: 'bool', value: false }],
  ['a.uint64', { type: 'uint64', value: 2 ** 40 }],
  ['a.int64', { type: 'int64', value: -(2 ** 40) }],
  ['a.float64', { type: 'float64', value: 0.1 }],
  ['a.round', { type: 'float32', value: 4096 }],
  ['a.even', { type: 'float64', value: 8 }],
  ['a.huge', { type: 'uint64', value: 2n ** 63n }],
  ['a.deep', { type: 'int64', value: -(2n ** 62n) }],
  ['a.words', texts(['one', '', 'drei', 'quatre‑vingts'])],
  ['a.numbers', int32s([1, -2, 3])],
  ['a.counts', { type: 'array', of: 'uint32', values: [7, 4_000_000_000] }],
  ['a.bytes', { type: 'array', of: 'uint8', values: [1, 2, 3] }],
  ['a.none', texts([])],
];

describe('a model file’s header', () => {
  it('is read as the file has it: every kind of value, and where the tensors lie', () => {
    const file = ggufFile({
      entries: EVERY_KIND,
      tensors: [
        { name: 'first', dimensions: [32, 3], type: 0 },
        { name: 'second', dimensions: [64], type: 2 },
      ],
    });
    const header = headerOf(file);
    expect(header.version).toBe(3);
    expect([...header.entries.keys()]).toEqual(EVERY_KIND.map(([key]) => key));

    const scalar = (key: string): unknown => {
      const entry = header.entries.get(key);
      return entry?.kind === 'scalar' ? [entry.type, entry.value] : entry;
    };
    expect(scalar('a.uint8')).toEqual([GGUF_TYPE.uint8, 200]);
    expect(scalar('a.int8')).toEqual([GGUF_TYPE.int8, -100]);
    expect(scalar('a.uint16')).toEqual([GGUF_TYPE.uint16, 60_000]);
    expect(scalar('a.int16')).toEqual([GGUF_TYPE.int16, -30_000]);
    expect(scalar('a.uint32')).toEqual([GGUF_TYPE.uint32, 4_000_000_000]);
    expect(scalar('a.int32')).toEqual([GGUF_TYPE.int32, -2_000_000_000]);
    expect(scalar('a.float32')).toEqual([GGUF_TYPE.float32, 0.5]);
    expect(scalar('a.yes')).toEqual([GGUF_TYPE.bool, true]);
    expect(scalar('a.no')).toEqual([GGUF_TYPE.bool, false]);
    expect(scalar('a.uint64')).toEqual([GGUF_TYPE.uint64, 2 ** 40]);
    expect(scalar('a.int64')).toEqual([GGUF_TYPE.int64, -(2 ** 40)]);
    expect(scalar('a.float64')).toEqual([GGUF_TYPE.float64, 0.1]);
    // A number that no double holds exactly stays what the file said.
    expect(scalar('a.huge')).toEqual([GGUF_TYPE.uint64, 2n ** 63n]);
    expect(scalar('a.deep')).toEqual([GGUF_TYPE.int64, -(2n ** 62n)]);

    // The first tensor is 96 numbers of 4 bytes. The second is 64 numbers in blocks of 32, 18 bytes a block.
    expect(header.tensors).toEqual([
      { name: 'first', dimensions: [32, 3], type: 0, offset: 0, bytes: 384 },
      { name: 'second', dimensions: [64], type: 2, offset: 384, bytes: 36 },
    ]);
    expect(header.alignment).toBe(32);
    expect(header.dataStart % 32).toBe(0);
    expect(header.dataStart - header.headerEnd).toBeGreaterThanOrEqual(0);
    expect(header.dataStart - header.headerEnd).toBeLessThan(32);
    expect(header.dataEnd).toBe(header.dataStart + 384 + 36);
    expect(header.dataEnd).toBe(file.byteLength);
  });

  it('hands out a text, a whole number and a list only for a key that holds one', () => {
    const file = withEntries(EVERY_KIND);
    const header = headerOf(file);
    expect(textOf(file, header, 'general.architecture')).toBe('llama');
    expect(textOf(file, header, 'a.uint32')).toBeNull();
    expect(textOf(file, header, 'a.words')).toBeNull();
    expect(textOf(file, header, 'not.there')).toBeNull();

    expect(integerOf(header, 'a.uint8')).toBe(200);
    expect(integerOf(header, 'a.int32')).toBe(-2_000_000_000);
    expect(integerOf(header, 'a.uint64')).toBe(2 ** 40);
    expect(integerOf(header, 'a.int64')).toBe(-(2 ** 40));
    // A number written as a fraction is none to count with, also when it has no fraction.
    for (const key of ['a.float32', 'a.float64', 'a.round', 'a.even']) {
      expect(integerOf(header, key), key).toBeNull();
    }
    for (const key of ['a.huge', 'a.deep', 'a.yes', 'a.words']) {
      expect(integerOf(header, key), key).toBeNull();
    }
    expect(integerOf(header, 'general.architecture')).toBeNull();
    expect(integerOf(header, 'not.there')).toBeNull();

    const places = textRanges(file, header, 'a.words');
    const decoder = new TextDecoder();
    const words: string[] = [];
    for (let index = 0; index < (places?.length ?? 0); index += 2) {
      words.push(decoder.decode(file.subarray(places?.[index], places?.[index + 1])));
    }
    expect(words).toEqual(['one', '', 'drei', 'quatre‑vingts']);
    expect(textRanges(file, header, 'a.none')).toEqual(new Uint32Array(0));
    expect(textRanges(file, header, 'a.numbers')).toBeNull();
    expect(textRanges(file, header, 'general.architecture')).toBeNull();
    expect(textRanges(file, header, 'not.there')).toBeNull();

    expect(int32sOf(file, header, 'a.numbers')).toEqual(new Int32Array([1, -2, 3]));
    // An unsigned list is read as the signed numbers its bytes make: a token's type is small either way.
    expect(int32sOf(file, header, 'a.counts')).toEqual(new Int32Array([7, -294_967_296]));
    expect(int32sOf(file, header, 'a.bytes')).toBeNull();
    expect(int32sOf(file, header, 'a.words')).toBeNull();
    expect(int32sOf(file, header, 'not.there')).toBeNull();
  });

  it('gives no text for bytes that are not UTF-8', () => {
    const file = withEntries([
      ['general.name', text(new Uint8Array([0x48, 0x66, 0xff]))],
      ['general.author', text('Hf')],
    ]);
    const header = headerOf(file);
    expect(textOf(file, header, 'general.name')).toBeNull();
    expect(textOf(file, header, 'general.author')).toBe('Hf');
  });

  it('reads a text as its bytes say, with a byte-order mark it begins with', () => {
    // A decoder left to itself drops the mark: `llama` would be read where the engine reads something else.
    const marked = (word: string): Uint8Array =>
      joined([new Uint8Array([0xef, 0xbb, 0xbf]), new TextEncoder().encode(word)]);
    const file = withEntries([['general.architecture', text(marked('llama'))]]);
    expect(textOf(file, headerOf(file), 'general.architecture')).toBe('\ufeffllama');
    // A key with the mark is no key, and so is never taken for the key without it.
    expect(problemOf(withEntries([[marked('general.architecture'), text('llama')]]))).toBe('key');
    // A tensor's name keeps it, and is another name than the one without.
    const tensors = headerOf(
      ggufFile({
        tensors: [
          { name: 'weights', dimensions: [8], type: 0 },
          { name: marked('weights'), dimensions: [8], type: 0 },
        ],
      }),
    ).tensors;
    expect(tensors.map((tensor) => tensor.name)).toEqual(['weights', '\ufeffweights']);
  });

  it('reads the tests’ own model, to its last byte', () => {
    const file = readFileSync(STORIES);
    const header = headerOf(file);
    expect(header.entries.size).toBe(19);
    expect(header.tensors).toHaveLength(48);
    expect(header.alignment).toBe(32);
    expect(header.dataEnd).toBe(file.byteLength);
    expect(textOf(file, header, 'general.architecture')).toBe('llama');
    expect(textOf(file, header, 'tokenizer.ggml.model')).toBe('llama');
    expect(integerOf(header, 'llama.context_length')).toBe(2048);
    expect(header.entries.has('tokenizer.chat_template')).toBe(false);
    expect((textRanges(file, header, 'tokenizer.ggml.tokens')?.length ?? 0) / 2).toBe(512);
    expect(int32sOf(file, header, 'tokenizer.ggml.token_type')).toHaveLength(512);
    // Every tensor begins where the one before it ended, padded.
    let expected = 0;
    for (const tensor of header.tensors) {
      expect(tensor.offset, tensor.name).toBe(expected);
      expected = Math.ceil((tensor.offset + tensor.bytes) / 32) * 32;
    }
  });

  describe('of which only a part was given', () => {
    const file = ggufFile({
      entries: EVERY_KIND,
      tensors: [
        { name: 'first', dimensions: [32, 3], type: 0 },
        { name: 'second', dimensions: [64], type: 2 },
      ],
    });
    const { headerEnd } = headerOf(file);

    it('asks for more at every length short of the header, and never reads past what it was given', () => {
      // The bytes after the part given are not noughts: a reader that went on would read a wrong number there,
      // or fall off the end of the part.
      const within = new Uint8Array(file.byteLength).fill(0xff);
      for (let length = 0; length < headerEnd; length += 1) {
        within.set(file.subarray(0, length));
        const read = readGgufHeader(within.subarray(0, length), file.byteLength);
        expect(read.ok, `${length} bytes`).toBe(false);
        if (!read.ok) {
          expect(read.problem, `${length} bytes`).toBe('cut-off');
          expect(read.at, `${length} bytes`).toBeLessThanOrEqual(length);
        }
      }
    });

    it('reads the header once all of it is there, without the tensors’ data', () => {
      expect(headerOf(file.subarray(0, headerEnd), file.byteLength)).toEqual(headerOf(file));
      expect(headerOf(file.subarray(0, headerEnd + 1), file.byteLength)).toEqual(headerOf(file));
    });

    it('does not ask for more of a file that has no more', () => {
      for (let length = 0; length < file.byteLength; length += 1) {
        // The file itself ends here: nothing more can come.
        expect(problemOf(file.subarray(0, length), length), `${length} bytes`).toBe('beyond-file');
      }
      expect(problemOf(file)).toBe('read');
    });

    it('says that a header is too long once it runs past its limit, and does not ask for more', () => {
      // A list of a million texts, which is as many as a list may have.
      const endless = joined([
        ggufFile({ entryCount: 1, data: false }),
        lengthAnd('endless.list'),
        u32(GGUF_TYPE.array),
        u32(GGUF_TYPE.string),
        u64(GGUF_LIMITS.listEntries),
      ]);
      // As long as a header may be, and noughts after the list's beginning: a million texts of no bytes, which
      // is a header of 8 MiB.
      const empty = new Uint8Array(GGUF_LIMITS.headerBytes);
      empty.set(endless);
      expect(headerOf(empty, 2 ** 40).headerEnd).toBe(
        endless.byteLength + 8 * GGUF_LIMITS.listEntries,
      );
      // With every text a megabyte long, the header runs past its limit at the sixty-fourth.
      const long = new Uint8Array(GGUF_LIMITS.headerBytes);
      long.set(endless);
      const view = new DataView(long.buffer);
      for (
        let at = endless.byteLength;
        at + 8 <= long.byteLength;
        at += 8 + GGUF_LIMITS.stringBytes
      ) {
        view.setUint32(at, GGUF_LIMITS.stringBytes, true);
      }
      expect(problemOf(long, 2 ** 40)).toBe('too-long');
      // Short of that, more of the file may help.
      expect(problemOf(long.subarray(0, 4096), 2 ** 40)).toBe('cut-off');
      expect(problemOf(long.subarray(0, 32 * 1024 * 1024), 2 ** 40)).toBe('cut-off');
      // A file that ends before the limit does not hold such a header at all.
      const half = long.subarray(0, 32 * 1024 * 1024);
      expect(problemOf(half, half.byteLength)).toBe('beyond-file');
      // One that ends at the limit has both faults, and the limit is named first: it holds for every file.
      expect(problemOf(long, long.byteLength)).toBe('too-long');
    });
  });

  it('takes no file length that is no length', () => {
    const file = withEntries([]);
    for (const length of [Number.NaN, -1, 1.5, Number.POSITIVE_INFINITY, 2 ** 53]) {
      expect(readGgufHeader(file, length), String(length)).toEqual({
        ok: false,
        problem: 'beyond-file',
        at: 0,
      });
    }
  });

  it('reads only a file that begins as version 3 of the format does', () => {
    expect(problemOf(ggufFile({ tensors: [SMALL] }))).toBe('read');
    for (const magic of ['GGML', 'gguf', 'FUGG', '\u0000\u0000\u0000\u0000', 'PK\u0003\u0004']) {
      expect(problemOf(ggufFile({ magic, tensors: [SMALL] })), magic).toBe('not-gguf');
    }
    // 50331648 is 3 as a file of the other byte order writes it.
    for (const version of [0, 1, 2, 4, 50_331_648]) {
      expect(problemOf(ggufFile({ version, tensors: [SMALL] })), String(version)).toBe('version');
    }
    expect(problemOf(new TextEncoder().encode('These are words, not weights. '.repeat(8)))).toBe(
      'not-gguf',
    );
  });

  it('goes by no count before it has held it to its limit', () => {
    const counted = (given: Partial<GgufSpec>): Uint8Array => ggufFile({ data: false, ...given });
    // The counts alone decide: nothing is behind them, and nothing is read.
    expect(problemOf(counted({ entryCount: GGUF_LIMITS.keys + 1 }), 2 ** 40)).toBe('too-many-keys');
    expect(problemOf(counted({ entryCount: GGUF_LIMITS.keys }), 2 ** 40)).toBe('cut-off');
    expect(problemOf(counted({ tensorCount: GGUF_LIMITS.tensors + 1 }), 2 ** 40)).toBe(
      'too-many-tensors',
    );
    expect(problemOf(counted({ tensorCount: GGUF_LIMITS.tensors }), 2 ** 40)).toBe('cut-off');
    // A count that no double holds exactly is no count.
    expect(problemOf(counted({ entryCount: 2n ** 53n }), 2 ** 40)).toBe('number-too-large');
    expect(problemOf(counted({ tensorCount: 2n ** 64n - 1n }), 2 ** 40)).toBe('number-too-large');
    expect(problemOf(counted({ entryCount: 2n ** 53n - 1n }), 2 ** 40)).toBe('too-many-keys');
  });

  it('takes a key of letters, digits, dots, dashes and underscores, once, and of 256 bytes at most', () => {
    const keyed = (key: string | Uint8Array): Uint8Array => withEntries([[key, uint32(1)]]);
    expect(problemOf(keyed('general.file_type'))).toBe('read');
    expect(problemOf(keyed('Tokenizer.GGML-9'))).toBe('read');
    expect(problemOf(keyed('k'.repeat(GGUF_LIMITS.keyBytes)))).toBe('read');
    for (const key of [
      '',
      'k'.repeat(GGUF_LIMITS.keyBytes + 1),
      'general name',
      'general/name',
      'general.name\n',
      'général',
      '__proto__\u0000',
    ]) {
      expect(problemOf(keyed(key)), JSON.stringify(key.slice(0, 20))).toBe('key');
    }
    expect(problemOf(keyed(new Uint8Array([0x6b, 0xff, 0x6b])))).toBe('key');
    expect(
      problemOf(
        withEntries([
          ['general.name', uint32(1)],
          ['general.name', uint32(1)],
        ]),
      ),
    ).toBe('duplicate-key');
    // A name that an object would take for its own is a key like any other: entries are kept in a map.
    const file = withEntries([
      ['__proto__', uint32(1)],
      ['constructor', uint32(2)],
    ]);
    expect([...headerOf(file).entries.keys()]).toEqual(['__proto__', 'constructor']);
    // A key whose length is past the limit is refused by its length, with nothing behind it.
    const long = joined([ggufFile({ entryCount: 1, data: false }), u64(2 ** 40)]);
    expect(problemOf(long, 2 ** 41)).toBe('key');
  });

  it('takes the thirteen types of value, and a yes or no that is one of the two', () => {
    expect(problemOf(withValue(joined([u32(13), u32(0)])))).toBe('value-type');
    expect(problemOf(withValue(joined([u32(2 ** 32 - 1), u32(0)])))).toBe('value-type');
    expect(problemOf(withValue(joined([u32(GGUF_TYPE.bool), new Uint8Array([1])])))).toBe('read');
    expect(problemOf(withValue(joined([u32(GGUF_TYPE.bool), new Uint8Array([2])])))).toBe('bool');
    expect(problemOf(withValue(joined([u32(GGUF_TYPE.bool), new Uint8Array([255])])))).toBe('bool');
  });

  it('holds a text to a megabyte by what it says of its length', () => {
    const sized = (length: number | bigint): Uint8Array =>
      joined([
        ggufFile({ entryCount: 1, data: false }),
        lengthAnd('some.text'),
        u32(GGUF_TYPE.string),
        u64(length),
      ]);
    // Nothing is behind the length: one within the limit wants more of the file, one past it is refused.
    expect(problemOf(sized(GGUF_LIMITS.stringBytes), 2 ** 40)).toBe('cut-off');
    expect(problemOf(sized(GGUF_LIMITS.stringBytes + 1), 2 ** 40)).toBe('string-too-long');
    expect(problemOf(sized(2 ** 40), 2 ** 41)).toBe('string-too-long');
    expect(problemOf(sized(2n ** 53n), 2 ** 40)).toBe('number-too-large');
    // A text of exactly the limit is read.
    const whole = withEntries([['some.text', text('x'.repeat(GGUF_LIMITS.stringBytes))]]);
    expect(problemOf(whole)).toBe('read');
  });

  it('holds a list to 1,048,576 entries of one plain type', () => {
    const listed = (of: number, count: number | bigint): Uint8Array =>
      joined([
        ggufFile({ entryCount: 1, data: false }),
        lengthAnd('some.list'),
        u32(GGUF_TYPE.array),
        u32(of),
        u64(count),
      ]);
    expect(problemOf(listed(GGUF_TYPE.uint8, GGUF_LIMITS.listEntries), 2 ** 40)).toBe('cut-off');
    expect(problemOf(listed(GGUF_TYPE.uint8, GGUF_LIMITS.listEntries + 1), 2 ** 40)).toBe(
      'list-too-long',
    );
    expect(problemOf(listed(GGUF_TYPE.string, GGUF_LIMITS.listEntries + 1), 2 ** 40)).toBe(
      'list-too-long',
    );
    expect(problemOf(listed(GGUF_TYPE.float64, 2n ** 53n), 2 ** 40)).toBe('number-too-large');
    expect(problemOf(listed(GGUF_TYPE.array, 1), 2 ** 40)).toBe('nested-list');
    expect(problemOf(listed(13, 1), 2 ** 40)).toBe('value-type');
    // A list as long as the limit is read: a vocabulary of a million tokens' types.
    const types: GgufValue = {
      type: 'array',
      of: 'uint8',
      values: new Array<number>(GGUF_LIMITS.listEntries).fill(1),
    };
    const header = headerOf(withEntries([['some.list', types]]));
    expect(header.entries.get('some.list')).toMatchObject({
      kind: 'list',
      of: GGUF_TYPE.uint8,
      count: GGUF_LIMITS.listEntries,
    });
    // A text inside a list is held to the same megabyte as any other.
    const inner = joined([listed(GGUF_TYPE.string, 2), u64(0), u64(GGUF_LIMITS.stringBytes + 1)]);
    expect(problemOf(inner, 2 ** 40)).toBe('string-too-long');
  });

  it('takes an alignment that is a power of two up to 65,536, written as an unsigned 32-bit number', () => {
    const aligned = (value: GgufValue, alignment = 32): Uint8Array =>
      ggufFile({
        entries: [['general.alignment', value]],
        tensors: [
          { name: 'first', dimensions: [8], type: 0 },
          { name: 'second', dimensions: [8], type: 0 },
        ],
        alignment,
      });
    for (const alignment of [1, 2, 64, 4096, GGUF_LIMITS.alignment]) {
      const file = aligned(uint32(alignment), alignment);
      const header = headerOf(file);
      expect(header.alignment).toBe(alignment);
      expect(header.dataStart % alignment).toBe(0);
      // Each tensor is 32 bytes, and the second begins at the first aligned byte after the first.
      expect(header.tensors.map((tensor) => tensor.offset)).toEqual([0, Math.max(32, alignment)]);
      expect(header.dataEnd).toBe(file.byteLength);
    }
    for (const wrong of [0, 3, 48, 2 * GGUF_LIMITS.alignment, 2 ** 31]) {
      expect(problemOf(aligned(uint32(wrong))), String(wrong)).toBe('alignment');
    }
    // llama.cpp takes no other type there, so neither does Oriel.
    const others: GgufValue[] = [
      { type: 'int32', value: 32 },
      { type: 'uint64', value: 32 },
      { type: 'uint16', value: 32 },
      { type: 'float32', value: 32 },
      { type: 'float64', value: 32 },
      { type: 'bool', value: true },
      text('32'),
      int32s([32]),
    ];
    for (const other of others) {
      expect(problemOf(aligned(other)), other.type).toBe('alignment');
    }
  });

  describe('with tensors', () => {
    /** `data: false` leaves the tensors' data out: for tensors that say they are larger than a test's memory. */
    const tensored = (tensors: NonNullable<GgufSpec['tensors']>, data = true): Uint8Array =>
      ggufFile({ tensors, data });
    const one = (
      tensor: Partial<NonNullable<GgufSpec['tensors']>[number]>,
      data = true,
    ): Uint8Array => tensored([{ ...SMALL, ...tensor }], data);

    it('takes a name of 1 to 256 bytes of UTF-8, once', () => {
      expect(problemOf(one({ name: 'n'.repeat(GGUF_LIMITS.tensorNameBytes) }))).toBe('read');
      expect(problemOf(one({ name: 'blk.0.attn_q.weight' }))).toBe('read');
      expect(problemOf(one({ name: '' }))).toBe('tensor-name');
      expect(problemOf(one({ name: 'n'.repeat(GGUF_LIMITS.tensorNameBytes + 1) }))).toBe(
        'tensor-name',
      );
      expect(problemOf(one({ name: new Uint8Array([0x6e, 0xff]) }))).toBe('tensor-name');
      expect(problemOf(tensored([SMALL, SMALL]))).toBe('duplicate-tensor');
    });

    it('takes one to four dimensions, each of one or more, whose product is a number of bytes', () => {
      expect(problemOf(one({ dimensions: [2, 2, 2, 4] }))).toBe('read');
      expect(problemOf(one({ dimensions: [] }))).toBe('dimensions');
      expect(problemOf(one({ dimensions: [2, 2, 2, 2, 2] }))).toBe('dimensions');
      expect(problemOf(one({ dimensions: [0] }))).toBe('tensor-shape');
      expect(problemOf(one({ dimensions: [4, 0, 4] }))).toBe('tensor-shape');
      const shaped = (dimensions: (number | bigint)[]): GgufProblem | 'read' =>
        problemOf(one({ dimensions }, false), 2 ** 52);
      expect(shaped([2n ** 53n])).toBe('number-too-large');
      // Four tebibytes of numbers, in a file that says it is long enough.
      expect(shaped([2 ** 20, 2 ** 20])).toBe('read');
      // Each dimension is a count that a double holds. Their product is not, or its bytes are not.
      expect(shaped([2 ** 31, 2 ** 31])).toBe('tensor-shape');
      expect(shaped([2 ** 26, 2 ** 26])).toBe('tensor-shape');
      expect(shaped([2 ** 26, 2 ** 25])).toBe('tensor-shape');
      expect(shaped([2 ** 30, 2 ** 20, 2 ** 20, 2 ** 20])).toBe('tensor-shape');
      // Stored 128 numbers to 18 bytes, the bytes are a number a double holds and the count is not.
      expect(problemOf(one({ type: 41, dimensions: [2 ** 27, 2 ** 27] }, false), 2 ** 52)).toBe(
        'tensor-shape',
      );
      expect(problemOf(one({ type: 41, dimensions: [2 ** 27, 2 ** 25] }, false), 2 ** 52)).toBe(
        'read',
      );
      // A shape is judged before the place: such a tensor is none, wherever it says its data begins.
      expect(problemOf(one({ dimensions: [2 ** 26, 2 ** 25], offset: 64 }, false), 2 ** 52)).toBe(
        'tensor-shape',
      );
      expect(problemOf(one({ dimensions: [2 ** 20, 2 ** 20], offset: 64 }, false), 2 ** 52)).toBe(
        'tensor-offset',
      );
    });

    it('knows how many bytes a tensor of each common type takes', () => {
      const bytesOf = (type: number, dimensions: number[]): number | undefined =>
        headerOf(one({ type, dimensions })).tensors[0]?.bytes;
      expect(bytesOf(0, [3, 5])).toBe(60); // F32
      expect(bytesOf(1, [3, 5])).toBe(30); // F16
      expect(bytesOf(2, [64, 2])).toBe(72); // Q4_0: 4 blocks of 18 bytes
      expect(bytesOf(8, [32])).toBe(34); // Q8_0
      expect(bytesOf(12, [256, 2])).toBe(288); // Q4_K
      expect(bytesOf(13, [256])).toBe(176); // Q5_K
      expect(bytesOf(14, [512])).toBe(420); // Q6_K
      expect(bytesOf(24, [7])).toBe(7); // I8
      expect(bytesOf(26, [7])).toBe(28); // I32
      expect(bytesOf(30, [4])).toBe(8); // BF16
      // A row is stored in whole blocks.
      expect(problemOf(one({ type: 2, dimensions: [33] }))).toBe('tensor-shape');
      expect(problemOf(one({ type: 2, dimensions: [16, 2] }))).toBe('tensor-shape');
      expect(problemOf(one({ type: 12, dimensions: [128, 2] }))).toBe('tensor-shape');
    });

    it('refuses a type of tensor that the engine does not name, or no longer reads', () => {
      for (const type of [4, 5, 31, 32, 33, 36, 37, 38, 43, 44, 255, 2 ** 32 - 1]) {
        expect(problemOf(one({ type })), String(type)).toBe('tensor-type');
      }
    });

    it('has the engine library’s own list of types, without those ggml has dropped', async () => {
      const library: Readonly<Record<string, unknown>> = await import('node-llama-cpp');
      const named = library['GgmlType'] as Readonly<Record<string, string | number>>;
      const dropped = [
        'Q4_2',
        'Q4_3',
        'Q4_0_4_4',
        'Q4_0_4_8',
        'Q4_0_8_8',
        'IQ4_NL_4_4',
        'IQ4_NL_4_8',
        'IQ4_NL_8_8',
      ];
      const theirs = Object.entries(named)
        .filter(([name, value]) => typeof value === 'number' && !dropped.includes(name))
        .map(([, value]) => value)
        .sort((a, b) => Number(a) - Number(b));
      expect(theirs.length).toBeGreaterThan(30);
      expect([...TENSOR_BLOCKS.keys()].sort((a, b) => a - b)).toEqual(theirs);
      // And the dropped ones are names the library still has: a name that goes from its list is looked at here.
      expect(dropped.filter((name) => typeof named[name] !== 'number')).toEqual([]);
    });

    it('takes tensors that lie one after another, each padded, and nothing else', () => {
      const pair = (second: number | bigint, first: number | bigint = 0): Uint8Array =>
        tensored(
          [
            { name: 'first', dimensions: [40], type: 0, offset: first },
            { name: 'second', dimensions: [8], type: 0, offset: second },
          ],
          false,
        );
      // The first is 160 bytes: the second begins at 160, which is aligned.
      expect(problemOf(pair(160), 2 ** 41)).toBe('read');
      for (const offset of [0, 128, 159, 161, 192, 2 ** 40]) {
        expect(problemOf(pair(offset), 2 ** 41), String(offset)).toBe('tensor-offset');
      }
      expect(problemOf(pair(160 + 32, 32), 2 ** 41)).toBe('tensor-offset');
      expect(problemOf(pair(2n ** 53n), 2 ** 41)).toBe('number-too-large');
      // Two tensors of 2^52 bytes each: where a third would begin is no number that a double holds exactly.
      const vast = (count: number): Uint8Array =>
        tensored(
          ['first', 'second'].slice(0, count).map((name, index) => ({
            name,
            dimensions: [2 ** 26, 2 ** 26],
            type: 24,
            offset: index * 2 ** 52,
          })),
          false,
        );
      expect(problemOf(vast(1), 2 ** 53 - 1)).toBe('read');
      expect(problemOf(vast(2), 2 ** 53 - 1)).toBe('tensor-shape');
      // 36 bytes are padded to 64 before the next begins.
      const padded = tensored([
        { name: 'first', dimensions: [64], type: 2 },
        { name: 'second', dimensions: [8], type: 0 },
      ]);
      expect(headerOf(padded).tensors.map((tensor) => tensor.offset)).toEqual([0, 64]);
      expect(
        problemOf(
          tensored([
            { name: 'first', dimensions: [64], type: 2 },
            { name: 'second', dimensions: [8], type: 0, offset: 36 },
          ]),
        ),
      ).toBe('tensor-offset');
    });

    it('wants every tensor’s data inside the file', () => {
      const file = tensored([
        { name: 'first', dimensions: [40], type: 0 },
        { name: 'second', dimensions: [8], type: 0 },
      ]);
      expect(problemOf(file)).toBe('read');
      expect(problemOf(file, file.byteLength + 1)).toBe('read');
      expect(problemOf(file, file.byteLength - 1)).toBe('beyond-file');
      // A tensor that says it is 64 GiB in a file of a few hundred bytes.
      expect(problemOf(one({ dimensions: [2 ** 34] }, false))).toBe('beyond-file');
      expect(problemOf(one({ dimensions: [2 ** 34] }, false), 2 ** 36 - 1)).toBe('beyond-file');
      expect(problemOf(one({ dimensions: [2 ** 34] }, false), 2 ** 37)).toBe('read');
    });

    it('reads a file without any tensor as ending with its header, padded', () => {
      const file = ggufFile({ entries: [['general.type', text('model')]] });
      const header = headerOf(file);
      expect(header.tensors).toEqual([]);
      expect(header.dataStart).toBe(Math.ceil(header.headerEnd / 32) * 32);
      expect(header.dataEnd).toBe(header.dataStart);
      // The padding after the header is a part of such a file too, as its writers leave it: one that ends
      // before it was cut short.
      expect(problemOf(file.subarray(0, header.headerEnd), header.headerEnd)).toBe('beyond-file');
      expect(problemOf(file.subarray(0, header.dataStart), header.dataStart)).toBe('read');
    });
  });

  it('answers every broken copy of a header, and none with something that is not there', () => {
    const real = readFileSync(STORIES);
    const made = ggufFile({
      entries: EVERY_KIND,
      tensors: [
        { name: 'first', dimensions: [32, 3], type: 0 },
        { name: 'second', dimensions: [64], type: 2 },
      ],
    });
    const next = seededRandom(20261209);
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let read = 0;
    for (const original of [made, real.subarray(0, headerOf(real).headerEnd + 64)]) {
      for (let round = 0; round < 1500; round += 1) {
        const copy = original.slice();
        const changes = 1 + Math.floor(next() * 4);
        for (let change = 0; change < changes; change += 1) {
          // Half of them in the first 512 bytes, where the counts and the first keys are.
          const span = round % 2 === 0 ? Math.min(512, copy.byteLength) : copy.byteLength;
          copy[Math.floor(next() * span)] = Math.floor(next() * 256);
        }
        const answer = readGgufHeader(copy, original === made ? made.byteLength : real.byteLength);
        if (!answer.ok) {
          expect(answer.at).toBeLessThanOrEqual(copy.byteLength);
          continue;
        }
        read += 1;
        // What was read lies within what was given, and every key is a text.
        const { header } = answer;
        expect(header.headerEnd).toBeLessThanOrEqual(copy.byteLength);
        for (const [key, entry] of header.entries) {
          expect(typeof key).toBe('string');
          if (entry.kind !== 'scalar') {
            expect(entry.start).toBeLessThanOrEqual(entry.end);
            expect(entry.end).toBeLessThanOrEqual(header.headerEnd);
          }
          if (entry.kind === 'text') {
            const said = textOf(copy, header, key);
            expect(
              said === null || said === decoder.decode(copy.subarray(entry.start, entry.end)),
            ).toBe(true);
          }
        }
      }
    }
    // Some changes touch nothing that matters: a value, a letter of a text.
    expect(read).toBeGreaterThan(100);
  });
});
