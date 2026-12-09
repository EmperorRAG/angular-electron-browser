/**
 * Reads the beginning of a model file: the header of a GGUF file, version 3, which is what llama.cpp runs.
 *
 * A person may hand Oriel any file as a model. Before the engine's native code sees it, the main process reads
 * its header here, to say what the file is and to refuse what Oriel does not run. The reader is Oriel's own
 * because the engine library's has no limits: it believes every count, and builds a value for every token of
 * a vocabulary. This one
 * - reads only the bytes it is given, and says `cut-off` when it needs more of the file;
 * - holds every count and every length to a limit before it goes by it (`GGUF_LIMITS`);
 * - keeps where a text or a list lies instead of copying it, so that one is read only when it is asked for;
 * - never throws for what a file holds: a file that is not as it should be is an answer, with the place.
 *
 * The layout it asks for is the one llama.cpp asks for (`gguf.cpp`): little-endian, version 3, the tensors one
 * after another from the first aligned byte after the header, each padded to the alignment, all inside the file.
 *
 * Pure: this file imports nothing.
 */

/** What a header may hold. Gemma 4's own: 15 MB, 49 keys, 666 tensors, 262,144 tokens. */
export const GGUF_LIMITS = {
  /** The header's length. The largest seen in a model is 16 MB. */
  headerBytes: 64 * 1024 * 1024,
  keys: 1024,
  keyBytes: 256,
  /** One text: a chat template is some ten thousand bytes. */
  stringBytes: 1024 * 1024,
  /** The entries of one list: a vocabulary is a list of its tokens. */
  listEntries: 1 << 20,
  tensors: 65_536,
  tensorNameBytes: 256,
  dimensions: 4,
  alignment: 1 << 16,
} as const;

/** The types a value may have, by the number a file writes for each. */
export const GGUF_TYPE = {
  uint8: 0,
  int8: 1,
  uint16: 2,
  int16: 3,
  uint32: 4,
  int32: 5,
  float32: 6,
  bool: 7,
  string: 8,
  array: 9,
  uint64: 10,
  int64: 11,
  float64: 12,
} as const;

/** The bytes of one value of each type, by the type's number; 0 for a text and a list, which say their own. */
const FIXED_BYTES: readonly number[] = [1, 1, 2, 2, 4, 4, 4, 1, 0, 0, 8, 8, 8];

/**
 * The types a tensor's numbers may be stored in, by the number a file writes for each: how many numbers one
 * block holds, and how many bytes a block takes. They are ggml's own (`ggml.c`), and the ones the engine
 * library names (`GgmlType`), without those ggml has dropped: a test reads the library's list, so that an
 * engine that brings a new type fails it until the type is here. A type that is not here is not known to Oriel.
 */
export const TENSOR_BLOCKS: ReadonlyMap<number, readonly [elements: number, bytes: number]> =
  new Map([
    [0, [1, 4]], // F32
    [1, [1, 2]], // F16
    [2, [32, 18]], // Q4_0
    [3, [32, 20]], // Q4_1
    [6, [32, 22]], // Q5_0
    [7, [32, 24]], // Q5_1
    [8, [32, 34]], // Q8_0
    [9, [32, 36]], // Q8_1
    [10, [256, 84]], // Q2_K
    [11, [256, 110]], // Q3_K
    [12, [256, 144]], // Q4_K
    [13, [256, 176]], // Q5_K
    [14, [256, 210]], // Q6_K
    [15, [256, 292]], // Q8_K
    [16, [256, 66]], // IQ2_XXS
    [17, [256, 74]], // IQ2_XS
    [18, [256, 98]], // IQ3_XXS
    [19, [256, 50]], // IQ1_S
    [20, [32, 18]], // IQ4_NL
    [21, [256, 110]], // IQ3_S
    [22, [256, 82]], // IQ2_S
    [23, [256, 136]], // IQ4_XS
    [24, [1, 1]], // I8
    [25, [1, 2]], // I16
    [26, [1, 4]], // I32
    [27, [1, 8]], // I64
    [28, [1, 8]], // F64
    [29, [256, 56]], // IQ1_M
    [30, [1, 2]], // BF16
    [34, [256, 54]], // TQ1_0
    [35, [256, 66]], // TQ2_0
    [39, [32, 17]], // MXFP4
    [40, [64, 36]], // NVFP4
    [41, [128, 18]], // Q1_0
    [42, [64, 18]], // Q2_0
  ]);

/**
 * Why a header was not read:
 * - `cut-off`: the bytes given end inside the header, and the file has more. Whoever asked reads more of it.
 * - `too-long`: the header is longer than `GGUF_LIMITS.headerBytes`.
 * - `beyond-file`: the header, or the tensors it lists, do not fit in the file.
 * - `not-gguf`, `version`: the file does not begin as a GGUF file does, or is of a version Oriel does not read.
 * - `tensor-type`: a tensor is stored in a way that is not in `TENSOR_BLOCKS`.
 * - every other one: something in the header is not as a GGUF file has it.
 */
export type GgufProblem =
  | 'cut-off'
  | 'too-long'
  | 'beyond-file'
  | 'not-gguf'
  | 'version'
  | 'too-many-keys'
  | 'too-many-tensors'
  | 'key'
  | 'duplicate-key'
  | 'value-type'
  | 'string-too-long'
  | 'list-too-long'
  | 'nested-list'
  | 'bool'
  | 'number-too-large'
  | 'tensor-name'
  | 'duplicate-tensor'
  | 'dimensions'
  | 'tensor-type'
  | 'tensor-shape'
  | 'alignment'
  | 'tensor-offset';

/** A value of the header. A text and a list are kept by where their bytes lie. */
export type GgufEntry =
  /** A number or a yes or no. A 64-bit number that no double holds exactly stays a `bigint`. */
  | { readonly kind: 'scalar'; readonly type: number; readonly value: number | bigint | boolean }
  /** A text: its bytes, from `start` up to `end`. */
  | { readonly kind: 'text'; readonly start: number; readonly end: number }
  /** A list of `count` values of the type `of`: its entries' bytes, from `start` up to `end`. */
  | {
      readonly kind: 'list';
      readonly of: number;
      readonly count: number;
      readonly start: number;
      readonly end: number;
    };

export interface GgufTensor {
  readonly name: string;
  readonly dimensions: readonly number[];
  readonly type: number;
  /** Where its data begins, counted from where the tensors' data begins. */
  readonly offset: number;
  /** How many bytes its data takes, without padding. */
  readonly bytes: number;
}

export interface GgufHeader {
  readonly version: 3;
  readonly entries: ReadonlyMap<string, GgufEntry>;
  readonly tensors: readonly GgufTensor[];
  /** The first byte after the list of tensors. */
  readonly headerEnd: number;
  readonly alignment: number;
  /** Where the tensors' data begins. */
  readonly dataStart: number;
  /** The byte after the last tensor's data, without padding. */
  readonly dataEnd: number;
}

export type GgufResult =
  | { readonly ok: true; readonly header: GgufHeader }
  /** `at`: the byte the reader stood at. */
  | { readonly ok: false; readonly problem: GgufProblem; readonly at: number };

/** What ends a reading. It is thrown and caught inside this file, and nobody outside sees it. */
interface Stop {
  readonly stopped: GgufProblem;
  readonly at: number;
}

const isStop = (value: unknown): value is Stop =>
  typeof value === 'object' && value !== null && 'stopped' in value;

const KEY = /^[a-z0-9_.-]+$/i;
/**
 * How a text of a file is read: as its bytes say, or not at all. A decoder left to itself drops a byte-order
 * mark that a text begins with, and a key would then read as another key than the engine sees there.
 */
const EXACT: TextDecoderOptions = { fatal: true, ignoreBOM: true };
const TWO_32 = 2 ** 32;
/** "GGUF": the number the four bytes a file begins with make. */
const MAGIC = 0x46554747;
const ALIGNMENT_KEY = 'general.alignment';
const DEFAULT_ALIGNMENT = 32;

const padded = (size: number, alignment: number): number => Math.ceil(size / alignment) * alignment;

/**
 * Reads a header from the first bytes of a file. `fileBytes` is the whole file's length: the header and the
 * tensors it lists must fit in it. With `cut-off` the same call is made again with more of the file.
 */
export function readGgufHeader(bytes: Uint8Array, fileBytes: number): GgufResult {
  // A length that is no length holds nothing. Every comparison below would let it pass.
  if (!Number.isSafeInteger(fileBytes) || fileBytes < 0) {
    return { ok: false, problem: 'beyond-file', at: 0 };
  }
  try {
    return { ok: true, header: read(bytes, fileBytes) };
  } catch (thrown) {
    if (isStop(thrown)) {
      return { ok: false, problem: thrown.stopped, at: thrown.at };
    }
    throw thrown;
  }
}

function read(bytes: Uint8Array, fileBytes: number): GgufHeader {
  const cursor = cursorOver(bytes, fileBytes);
  if (cursor.u32() !== MAGIC) {
    throw cursor.stop('not-gguf');
  }
  if (cursor.u32() !== 3) {
    throw cursor.stop('version');
  }
  const tensorCount = cursor.u64();
  const entryCount = cursor.u64();
  if (tensorCount > GGUF_LIMITS.tensors) {
    throw cursor.stop('too-many-tensors');
  }
  if (entryCount > GGUF_LIMITS.keys) {
    throw cursor.stop('too-many-keys');
  }
  const entries = readEntries(cursor, entryCount);
  const alignment = alignmentOf(entries.get(ALIGNMENT_KEY));
  if (alignment === null) {
    throw cursor.stop('alignment');
  }
  const tensors = readTensors(cursor, tensorCount, alignment);
  const headerEnd = cursor.at();
  const dataStart = padded(headerEnd, alignment);
  const last = tensors.at(-1);
  const dataEnd = dataStart + (last === undefined ? 0 : last.offset + last.bytes);
  if (dataEnd > fileBytes) {
    throw cursor.stop('beyond-file');
  }
  return { version: 3, entries, tensors, headerEnd, alignment, dataStart, dataEnd };
}

/** A place in a header's bytes, and the ways to read on from it. Each one asks before it reads. */
interface Cursor {
  /** Where the next reading begins. */
  readonly at: () => number;
  /** What ends the reading at this place, for this reason: to be thrown. */
  readonly stop: (stopped: GgufProblem) => Stop;
  readonly u32: () => number;
  /** A 64-bit count, length or offset. One that no double holds exactly is no count of anything real. */
  readonly u64: () => number;
  /** A number of 1, 2, 4 or 8 bytes, or a yes or no, of the type with this number. */
  readonly scalar: (type: number) => number | bigint | boolean;
  /** A key or a tensor's name: a text of 1 to `limit` bytes of UTF-8, which is read. */
  readonly name: (limit: number, problem: GgufProblem) => string;
  /** A text value: its length is held to the limit, and its bytes are stepped over. Returns where they began. */
  readonly text: () => number;
  /** Steps over this many bytes. */
  readonly skip: (count: number) => void;
}

function cursorOver(bytes: Uint8Array, fileBytes: number): Cursor {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const names = new TextDecoder('utf-8', EXACT);
  let at = 0;

  const stop = (stopped: GgufProblem): Stop => ({ stopped, at });
  /** The next `count` bytes are read next: they must be in the header's limit, in the file, and given. */
  const need = (count: number): void => {
    const end = at + count;
    if (end > GGUF_LIMITS.headerBytes) {
      throw stop('too-long');
    }
    if (end > fileBytes) {
      throw stop('beyond-file');
    }
    if (end > bytes.byteLength) {
      throw stop('cut-off');
    }
  };
  const u32 = (): number => {
    need(4);
    const value = view.getUint32(at, true);
    at += 4;
    return value;
  };
  const u64 = (): number => {
    need(8);
    const low = view.getUint32(at, true);
    const high = view.getUint32(at + 4, true);
    if (high >= 1 << 21) {
      throw stop('number-too-large');
    }
    at += 8;
    return high * TWO_32 + low;
  };
  const scalar = (type: number): number | bigint | boolean => {
    const size = FIXED_BYTES[type] ?? 0;
    need(size);
    const value = scalarAt(view, at, type);
    if (value === undefined) {
      throw stop('bool');
    }
    at += size;
    return value;
  };
  const name = (limit: number, problem: GgufProblem): string => {
    const size = u64();
    if (size === 0 || size > limit) {
      throw stop(problem);
    }
    need(size);
    let read: string;
    try {
      read = names.decode(bytes.subarray(at, at + size));
    } catch {
      throw stop(problem);
    }
    at += size;
    return read;
  };
  const text = (): number => {
    const size = u64();
    if (size > GGUF_LIMITS.stringBytes) {
      throw stop('string-too-long');
    }
    need(size);
    const start = at;
    at += size;
    return start;
  };
  const skip = (count: number): void => {
    need(count);
    at += count;
  };
  return { at: () => at, stop, u32, u64, scalar, name, text, skip };
}

/** A number of 1, 2, 4 or 8 bytes, or a yes or no, at `at`. `undefined` for a yes or no that is neither. */
function scalarAt(view: DataView, at: number, type: number): number | bigint | boolean | undefined {
  switch (type) {
    case GGUF_TYPE.uint8:
      return view.getUint8(at);
    case GGUF_TYPE.int8:
      return view.getInt8(at);
    case GGUF_TYPE.uint16:
      return view.getUint16(at, true);
    case GGUF_TYPE.int16:
      return view.getInt16(at, true);
    case GGUF_TYPE.uint32:
      return view.getUint32(at, true);
    case GGUF_TYPE.int32:
      return view.getInt32(at, true);
    case GGUF_TYPE.float32:
      return view.getFloat32(at, true);
    case GGUF_TYPE.bool: {
      const byte = view.getUint8(at);
      if (byte > 1) {
        return undefined;
      }
      return byte === 1;
    }
    case GGUF_TYPE.uint64: {
      const value = view.getBigUint64(at, true);
      return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value;
    }
    case GGUF_TYPE.int64: {
      const value = view.getBigInt64(at, true);
      return value <= BigInt(Number.MAX_SAFE_INTEGER) && value >= BigInt(Number.MIN_SAFE_INTEGER)
        ? Number(value)
        : value;
    }
    default:
      return view.getFloat64(at, true);
  }
}

function readEntries(cursor: Cursor, count: number): Map<string, GgufEntry> {
  const entries = new Map<string, GgufEntry>();
  for (let index = 0; index < count; index += 1) {
    const key = cursor.name(GGUF_LIMITS.keyBytes, 'key');
    if (!KEY.test(key)) {
      throw cursor.stop('key');
    }
    if (entries.has(key)) {
      throw cursor.stop('duplicate-key');
    }
    entries.set(key, readValue(cursor));
  }
  return entries;
}

function readValue(cursor: Cursor): GgufEntry {
  const type = cursor.u32();
  if (type > GGUF_TYPE.float64) {
    throw cursor.stop('value-type');
  }
  if (type === GGUF_TYPE.string) {
    const start = cursor.text();
    return { kind: 'text', start, end: cursor.at() };
  }
  if (type !== GGUF_TYPE.array) {
    return { kind: 'scalar', type, value: cursor.scalar(type) };
  }
  const of = cursor.u32();
  if (of === GGUF_TYPE.array) {
    throw cursor.stop('nested-list');
  }
  if (of > GGUF_TYPE.float64) {
    throw cursor.stop('value-type');
  }
  const count = cursor.u64();
  if (count > GGUF_LIMITS.listEntries) {
    throw cursor.stop('list-too-long');
  }
  const start = cursor.at();
  if (of === GGUF_TYPE.string) {
    for (let each = 0; each < count; each += 1) {
      cursor.text();
    }
  } else {
    cursor.skip(count * (FIXED_BYTES[of] ?? 0));
  }
  return { kind: 'list', of, count, start, end: cursor.at() };
}

function readTensors(cursor: Cursor, count: number, alignment: number): GgufTensor[] {
  const tensors: GgufTensor[] = [];
  const names = new Set<string>();
  /** Where the next tensor's data must begin: llama.cpp lays them out one after another, and so must a file. */
  let expected = 0;
  for (let index = 0; index < count; index += 1) {
    const name = cursor.name(GGUF_LIMITS.tensorNameBytes, 'tensor-name');
    if (names.has(name)) {
      throw cursor.stop('duplicate-tensor');
    }
    names.add(name);
    const dimensions = readShape(cursor);
    const type = cursor.u32();
    const bytes = dataBytes(dimensions, type);
    if (typeof bytes === 'string') {
      throw cursor.stop(bytes);
    }
    const offset = cursor.u64();
    if (offset !== expected) {
      throw cursor.stop('tensor-offset');
    }
    expected = offset + padded(bytes, alignment);
    if (!Number.isSafeInteger(expected)) {
      throw cursor.stop('tensor-shape');
    }
    tensors.push({ name, dimensions, type, offset, bytes });
  }
  return tensors;
}

/** A tensor's shape: 1 to 4 dimensions, each of 1 or more. */
function readShape(cursor: Cursor): number[] {
  const count = cursor.u32();
  if (count < 1 || count > GGUF_LIMITS.dimensions) {
    throw cursor.stop('dimensions');
  }
  const dimensions: number[] = [];
  for (let each = 0; each < count; each += 1) {
    const dimension = cursor.u64();
    if (dimension < 1) {
      throw cursor.stop('tensor-shape');
    }
    dimensions.push(dimension);
  }
  return dimensions;
}

/** How many bytes the data of a tensor of this shape and type takes, or why there is no such tensor. */
function dataBytes(
  dimensions: readonly number[],
  type: number,
): number | 'tensor-type' | 'tensor-shape' {
  const block = TENSOR_BLOCKS.get(type);
  if (block === undefined) {
    return 'tensor-type';
  }
  const [perBlock, blockBytes] = block;
  const elements = dimensions.reduce((all, each) => all * each, 1);
  const bytes = (elements / perBlock) * blockBytes;
  // A row is stored in whole blocks, and no count here may be one that a double holds only roughly.
  return (dimensions[0] ?? 0) % perBlock === 0 &&
    Number.isSafeInteger(elements) &&
    Number.isSafeInteger(bytes)
    ? bytes
    : 'tensor-shape';
}

/**
 * What the tensors' data is aligned to: 32 unless the header says another power of two, up to the limit, as
 * an unsigned 32-bit number. `null` for anything else it says: llama.cpp takes no other type there.
 */
function alignmentOf(entry: GgufEntry | undefined): number | null {
  if (entry === undefined) {
    return DEFAULT_ALIGNMENT;
  }
  if (entry.kind !== 'scalar' || entry.type !== GGUF_TYPE.uint32) {
    return null;
  }
  const { value } = entry;
  return typeof value === 'number' &&
    value >= 1 &&
    value <= GGUF_LIMITS.alignment &&
    (value & (value - 1)) === 0
    ? value
    : null;
}

const TEXT = new TextDecoder('utf-8', EXACT);

/** A text of the header, or `null` when the key is missing, is no text, or is not UTF-8. */
export function textOf(bytes: Uint8Array, header: GgufHeader, key: string): string | null {
  const entry = header.entries.get(key);
  if (entry?.kind !== 'text') {
    return null;
  }
  try {
    return TEXT.decode(bytes.subarray(entry.start, entry.end));
  } catch {
    return null;
  }
}

/** A whole number of the header, of any of its whole-number types, or `null`. */
export function integerOf(header: GgufHeader, key: string): number | null {
  const entry = header.entries.get(key);
  if (
    entry?.kind !== 'scalar' ||
    entry.type === GGUF_TYPE.float32 ||
    entry.type === GGUF_TYPE.float64
  ) {
    return null;
  }
  return typeof entry.value === 'number' && Number.isInteger(entry.value) ? entry.value : null;
}

/**
 * Where each text of a list of texts lies, in order: the place of its first byte and the place after its last,
 * one pair for each. `null` when the key is no such list. A vocabulary is one: its tokens stay where they are.
 */
export function textRanges(bytes: Uint8Array, header: GgufHeader, key: string): Uint32Array | null {
  const entry = header.entries.get(key);
  if (entry?.kind !== 'list' || entry.of !== GGUF_TYPE.string) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ranges = new Uint32Array(entry.count * 2);
  let at = entry.start;
  for (let index = 0; index < entry.count; index += 1) {
    // Its upper half is nought: the reader held the length to the limit.
    const size = view.getUint32(at, true);
    ranges[index * 2] = at + 8;
    ranges[index * 2 + 1] = at + 8 + size;
    at += 8 + size;
  }
  return ranges;
}

/** A list of 32-bit whole numbers of the header, or `null` when the key is no such list. */
export function int32sOf(bytes: Uint8Array, header: GgufHeader, key: string): Int32Array | null {
  const entry = header.entries.get(key);
  if (entry?.kind !== 'list' || (entry.of !== GGUF_TYPE.int32 && entry.of !== GGUF_TYPE.uint32)) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const values = new Int32Array(entry.count);
  for (let index = 0; index < entry.count; index += 1) {
    values[index] = view.getInt32(entry.start + index * 4, true);
  }
  return values;
}
