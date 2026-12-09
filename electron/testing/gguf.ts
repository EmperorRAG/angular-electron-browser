/**
 * Model files for tests: GGUF files that say what a test needs them to say, right or wrong, and copies of a
 * real model whose vocabulary was given the markers of a way of writing turns.
 *
 * For tests only: nothing that ships imports this file. It writes what `electron/main/ai/gguf-header.ts` reads,
 * and takes from there only the numbers a file writes for its types.
 */
import {
  GGUF_TYPE,
  type GgufHeader,
  readGgufHeader,
  TENSOR_BLOCKS,
  textRanges,
} from '../main/ai/gguf-header';

type TypeName = keyof typeof GGUF_TYPE;
type NumberName = Exclude<TypeName, 'bool' | 'string' | 'array'>;

/** A value as a test writes it down. */
export type GgufValue =
  | { readonly type: NumberName; readonly value: number | bigint }
  | { readonly type: 'bool'; readonly value: boolean }
  /** A text, or the bytes that stand where a text should. */
  | { readonly type: 'string'; readonly value: string | Uint8Array }
  | {
      readonly type: 'array';
      readonly of: Exclude<TypeName, 'array'>;
      readonly values: readonly (number | bigint | boolean | string)[];
    }
  /** Bytes written as they are after the key: a type and a value as no writer makes them. */
  | { readonly type: 'raw'; readonly bytes: Uint8Array };

export interface GgufTensorSpec {
  readonly name: string | Uint8Array;
  readonly dimensions: readonly (number | bigint)[];
  /** The number of the type its data is stored in. */
  readonly type: number;
  /** Where the header says its data begins. Left out: after the tensor before it, as a real file has it. */
  readonly offset?: number | bigint;
}

export interface GgufSpec {
  /** The four bytes a file begins with. Left out: "GGUF". */
  readonly magic?: string;
  /** Left out: 3. */
  readonly version?: number;
  readonly entries?: readonly (readonly [key: string | Uint8Array, value: GgufValue])[];
  readonly tensors?: readonly GgufTensorSpec[];
  /** How many entries and tensors the header says it has, where that is not to be the truth. */
  readonly entryCount?: number | bigint;
  readonly tensorCount?: number | bigint;
  /** What the tensors' data is padded to. Left out: 32. It is not written into the header: an entry does that. */
  readonly alignment?: number;
  /** Whether the tensors' data follows the header, as noughts. Left out: it does. */
  readonly data?: boolean;
}

const encoder = new TextEncoder();

/** Bytes one after another. */
export function joined(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.byteLength;
  }
  return out;
}

/** A number as a file writes it: little-endian, in the bytes its type has. */
export function numberBytes(
  type: NumberName | 'bool',
  value: number | bigint | boolean,
): Uint8Array {
  const out = new Uint8Array(8);
  const view = new DataView(out.buffer);
  switch (type) {
    case 'uint8':
    case 'bool':
      view.setUint8(0, Number(value));
      return out.subarray(0, 1);
    case 'int8':
      view.setInt8(0, Number(value));
      return out.subarray(0, 1);
    case 'uint16':
      view.setUint16(0, Number(value), true);
      return out.subarray(0, 2);
    case 'int16':
      view.setInt16(0, Number(value), true);
      return out.subarray(0, 2);
    case 'uint32':
      view.setUint32(0, Number(value), true);
      return out.subarray(0, 4);
    case 'int32':
      view.setInt32(0, Number(value), true);
      return out.subarray(0, 4);
    case 'float32':
      view.setFloat32(0, Number(value), true);
      return out.subarray(0, 4);
    case 'uint64':
      view.setBigUint64(0, BigInt(value), true);
      return out;
    case 'int64':
      view.setBigInt64(0, BigInt(value), true);
      return out;
    case 'float64':
      view.setFloat64(0, Number(value), true);
      return out;
  }
}

export const u32 = (value: number): Uint8Array => numberBytes('uint32', value);
export const u64 = (value: number | bigint): Uint8Array => numberBytes('uint64', value);

/** A text as a file writes it: how many bytes it has, then the bytes. */
export function lengthAnd(text: string | Uint8Array): Uint8Array {
  const bytes = typeof text === 'string' ? encoder.encode(text) : text;
  return joined([u64(bytes.byteLength), bytes]);
}

function valueBytes(value: GgufValue): Uint8Array {
  switch (value.type) {
    case 'raw':
      return value.bytes;
    case 'string':
      return joined([u32(GGUF_TYPE.string), lengthAnd(value.value)]);
    case 'array':
      return joined([
        u32(GGUF_TYPE.array),
        u32(GGUF_TYPE[value.of]),
        u64(value.values.length),
        ...value.values.map((each) =>
          value.of === 'string'
            ? lengthAnd(String(each))
            : numberBytes(value.of, typeof each === 'string' ? Number(each) : each),
        ),
      ]);
    default:
      return joined([u32(GGUF_TYPE[value.type]), numberBytes(value.type, value.value)]);
  }
}

/** How many bytes a tensor's data takes, as far as its type and shape say: 0 for a type nobody knows. */
function dataBytes(tensor: GgufTensorSpec): number {
  const [perBlock, blockBytes] = TENSOR_BLOCKS.get(tensor.type) ?? [1, 0];
  const elements = tensor.dimensions.reduce<number>((all, each) => all * Number(each), 1);
  return Math.ceil(elements / perBlock) * blockBytes;
}

/**
 * The most data a test's file is written with. A tensor may say that it is as large as it likes: its file is
 * then written without the data (`data: false`), and the test says how long the file is to be taken for.
 */
const MOST_DATA_BYTES = 16 * 1024 * 1024;

/** A whole file: the header, and after it the tensors' data as noughts. */
export function ggufFile(spec: GgufSpec = {}): Uint8Array {
  const entries = spec.entries ?? [];
  const tensors = spec.tensors ?? [];
  const alignment = spec.alignment ?? 32;
  const padded = (size: number): number => Math.ceil(size / alignment) * alignment;
  let next = 0;
  /** The byte after the last tensor's data, counted from where the data begins. */
  let end = 0;
  const tensorParts = tensors.map((tensor) => {
    const offset = tensor.offset ?? next;
    end = Number(offset) + dataBytes(tensor);
    next = padded(end);
    return joined([
      lengthAnd(tensor.name),
      u32(tensor.dimensions.length),
      ...tensor.dimensions.map((each) => u64(each)),
      u32(tensor.type),
      u64(offset),
    ]);
  });
  const header = joined([
    encoder.encode(spec.magic ?? 'GGUF'),
    u32(spec.version ?? 3),
    u64(spec.tensorCount ?? tensors.length),
    u64(spec.entryCount ?? entries.length),
    ...entries.map(([key, value]) => joined([lengthAnd(key), valueBytes(value)])),
    ...tensorParts,
  ]);
  if (spec.data === false) {
    return header;
  }
  // Also for a size that is no number: `end` is then not below the limit either.
  if (!(end <= MOST_DATA_BYTES)) {
    throw new Error('testing: tensors of this size are written with `data: false`');
  }
  const file = new Uint8Array(padded(header.byteLength) + end);
  file.set(header);
  return file;
}

export const text = (value: string | Uint8Array): GgufValue => ({ type: 'string', value });
export const uint32 = (value: number): GgufValue => ({ type: 'uint32', value });
export const texts = (values: readonly string[]): GgufValue => ({
  type: 'array',
  of: 'string',
  values,
});
export const int32s = (values: readonly number[]): GgufValue => ({
  type: 'array',
  of: 'int32',
  values,
});

/** The types a vocabulary gives its tokens, by the number a file writes for each. */
export const TOKEN = {
  normal: 1,
  unknown: 2,
  control: 3,
  userDefined: 4,
  unused: 5,
  byte: 6,
} as const;

export interface ModelSpec {
  /** `null` leaves the entry out, here and below. */
  readonly type?: string | null;
  readonly architecture?: string | null;
  readonly tokenizer?: string | null;
  readonly contextLength?: number | null;
  readonly template?: string | null;
  /** The vocabulary: each token's text and its type. */
  readonly vocabulary?: readonly (readonly [token: string, type: number])[];
  /** More entries, after those above. */
  readonly more?: GgufSpec['entries'];
  readonly tensors?: readonly GgufTensorSpec[];
}

/** A vocabulary as small as one can be, and no marker in it. */
export const PLAIN_VOCABULARY: NonNullable<ModelSpec['vocabulary']> = [
  ['<unk>', TOKEN.unknown],
  ['<s>', TOKEN.control],
  ['</s>', TOKEN.control],
  ['a', TOKEN.normal],
];

/**
 * A small file that says it is a model, and is one as far as a header goes. Left to itself: a model named
 * `llama` with a context of 4,096 tokens, the tokenizer `llama`, no template and one tensor of 32 numbers.
 */
export function modelFile(spec: ModelSpec = {}): Uint8Array {
  const architecture = spec.architecture === undefined ? 'llama' : spec.architecture;
  const type = spec.type === undefined ? 'model' : spec.type;
  const tokenizer = spec.tokenizer === undefined ? 'llama' : spec.tokenizer;
  const contextLength = spec.contextLength === undefined ? 4096 : spec.contextLength;
  const vocabulary = spec.vocabulary ?? PLAIN_VOCABULARY;
  const entries: (readonly [string, GgufValue])[] = [];
  if (type !== null) {
    entries.push(['general.type', text(type)]);
  }
  if (architecture !== null) {
    entries.push(['general.architecture', text(architecture)]);
  }
  if (contextLength !== null) {
    entries.push([`${architecture ?? 'llama'}.context_length`, uint32(contextLength)]);
  }
  if (tokenizer !== null) {
    entries.push(['tokenizer.ggml.model', text(tokenizer)]);
  }
  entries.push(['tokenizer.ggml.tokens', texts(vocabulary.map(([token]) => token))]);
  entries.push(['tokenizer.ggml.token_type', int32s(vocabulary.map(([, kind]) => kind))]);
  if (spec.template !== undefined && spec.template !== null) {
    entries.push(['tokenizer.chat_template', text(spec.template)]);
  }
  return ggufFile({
    entries: [...entries, ...(spec.more ?? [])],
    tensors: spec.tensors ?? [{ name: 'token_embd.weight', dimensions: [32], type: 0 }],
  });
}

function headerOf(file: Uint8Array): GgufHeader {
  const read = readGgufHeader(file, file.byteLength);
  if (!read.ok) {
    throw new Error(`testing: no model file (${read.problem} at ${read.at})`);
  }
  return read.header;
}

/**
 * A copy of a real model file that was "taught" a way of writing turns, as far as its vocabulary and its
 * template go: the tokens at `places` are renamed to `markers` and given the type `kind`, and the file gets
 * `template` as its chat template. The weights are the same, so the model makes no more sense of the markers
 * than before: this is for tests of what the engine and Oriel do with such a file, not of what it answers.
 *
 * `pieces` renames more tokens and leaves them ordinary words. A vocabulary whose words are the beginnings of
 * a marker leads plain text to that marker, whatever type the marker's own token has: a tokenizer that joins
 * pieces by what the vocabulary lists ends up at the longest one.
 */
export function withMarkers(
  file: Uint8Array,
  given: {
    readonly markers: readonly string[];
    /** Which tokens take the markers' place, by their numbers. As many as there are markers. */
    readonly places: readonly number[];
    readonly template: string;
    /** The type the renamed tokens get. Left out: control. */
    readonly kind?: number;
    /** More tokens to rename, by their numbers, each an ordinary word afterwards. */
    readonly pieces?: readonly (readonly [place: number, word: string])[];
  },
): Uint8Array {
  const header = headerOf(file);
  const ranges = textRanges(file, header, 'tokenizer.ggml.tokens');
  const types = header.entries.get('tokenizer.ggml.token_type');
  if (
    ranges === null ||
    types?.kind !== 'list' ||
    header.entries.has('tokenizer.chat_template') ||
    given.markers.length !== given.places.length
  ) {
    throw new Error('testing: this file cannot be given markers');
  }
  const renamed: (readonly [place: number, word: string, kind: number])[] = [
    ...given.places.map(
      (place, index) => [place, given.markers[index] ?? '', given.kind ?? TOKEN.control] as const,
    ),
    ...(given.pieces ?? []).map(([place, word]) => [place, word, TOKEN.normal] as const),
  ];
  if (new Set(renamed.map(([place]) => place)).size !== renamed.length) {
    throw new Error('testing: a token is renamed twice');
  }
  // A copy: a file read from disk may share its memory with others.
  const patched = new Uint8Array(file.subarray(0, header.headerEnd));
  const view = new DataView(patched.buffer, patched.byteOffset, patched.byteLength);
  // One entry more: the template, put before every other.
  view.setBigUint64(16, view.getBigUint64(16, true) + 1n, true);
  const edits: { readonly at: number; readonly remove: number; readonly insert: Uint8Array }[] = [
    {
      at: 24,
      remove: 0,
      insert: joined([lengthAnd('tokenizer.chat_template'), valueBytes(text(given.template))]),
    },
  ];
  for (const [place, word, kind] of renamed) {
    const start = ranges[place * 2];
    const end = ranges[place * 2 + 1];
    if (start === undefined || end === undefined) {
      throw new Error(`testing: the vocabulary has no token ${place}`);
    }
    view.setInt32(types.start + place * 4, kind, true);
    edits.push({ at: start - 8, remove: end - start + 8, insert: lengthAnd(word) });
  }
  // From the file's end to its beginning, so that no edit moves the place of one still to be made.
  edits.sort((a, b) => b.at - a.at);
  let head: Uint8Array = patched;
  for (const edit of edits) {
    head = joined([head.subarray(0, edit.at), edit.insert, head.subarray(edit.at + edit.remove)]);
  }
  const padding = new Uint8Array(
    Math.ceil(head.byteLength / header.alignment) * header.alignment - head.byteLength,
  );
  return joined([head, padding, file.subarray(header.dataStart)]);
}
