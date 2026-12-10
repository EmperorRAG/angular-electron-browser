import { describe, expect, it } from 'vitest';
import {
  type FromReader,
  isFromReader,
  isToReader,
  MAX_PICTURE_BYTES,
  MAX_PICTURE_PIXELS,
  MAX_PICTURE_SIDE,
  MAX_READ_LINE_LENGTH,
  MAX_READ_LINES,
  MAX_READER_BINARY_BYTES,
  MAX_READER_FILE_BYTES,
  READER_IDLE_MS,
  READER_LOAD_MS,
  READER_READ_MS,
  READER_SIDE,
  READER_START_MS,
  readingSize,
  type ReadLine,
  type ToReader,
} from './reader-protocol';

const bytes = (length = 4): Uint8Array => new Uint8Array(length).fill(7);

/**
 * A `Uint8Array` that says it has `length` bytes without holding them, so that a limit of hundreds of megabytes
 * is tried without allocating it. Only `byteLength` is read by the guards.
 */
const sized = (length: number): Uint8Array => {
  const view = new Uint8Array(1);
  Object.defineProperty(view, 'byteLength', { value: length });
  return view;
};

const line = (x: number, y: number, w: number, h: number, text = '猫'): ReadLine => ({
  x,
  y,
  w,
  h,
  text,
});

const TO_READER: readonly ToReader[] = [
  { type: 'start', wasm: bytes() },
  { type: 'start', wasm: null },
  { type: 'start', wasm: new Uint8Array(0) },
  {
    type: 'load',
    from: 'ja',
    detector: bytes(),
    encoder: bytes(),
    decoder: bytes(),
    vocab: bytes(),
  },
  { type: 'read', id: 0, from: 'ja', mime: 'image/png', bytes: bytes() },
  { type: 'read', id: 7, from: 'ja', mime: 'image/jpeg', bytes: bytes() },
  { type: 'read', id: 8, from: 'kor', mime: 'image/webp', bytes: new Uint8Array(0) },
  { type: 'read', id: Number.MAX_SAFE_INTEGER, from: 'ja', mime: 'image/gif', bytes: bytes() },
  { type: 'drop', from: 'ja' },
];

const FROM_READER: readonly FromReader[] = [
  { type: 'ready' },
  { type: 'loaded', from: 'ja' },
  { type: 'read', id: 0, width: 1, height: 1, lines: [] },
  {
    type: 'read',
    id: 3,
    width: 100,
    height: 50,
    lines: [line(0, 0, 100, 50), line(10, 20, 5, 5, '')],
  },
  {
    type: 'read',
    id: 4,
    width: READER_SIDE,
    height: READER_SIDE,
    lines: Array.from({ length: MAX_READ_LINES }, (_, i) =>
      line(i, i, READER_SIDE - i, 1, 'あ'.repeat(MAX_READ_LINE_LENGTH)),
    ),
  },
  { type: 'unreadable', id: 9 },
  { type: 'failed', what: 'start', id: null, from: null },
  { type: 'failed', what: 'load', id: null, from: 'ja' },
  { type: 'failed', what: 'read', id: 12, from: 'ja' },
  { type: 'failed', what: 'read', id: 12, from: null },
];

/** Values that are no message at all, for either side. */
const NOT_MESSAGES: readonly unknown[] = [
  undefined,
  null,
  0,
  'ready',
  true,
  [],
  ['ready'],
  [{ type: 'ready' }],
  {},
  { type: 'nonsense' },
  { type: 7 },
  { type: null },
  () => undefined,
  new Map([['type', 'ready']]),
];

/** A copy of `message` with one key set to `value`. */
const withKey = <T extends object>(message: T, key: string, value: unknown): unknown => ({
  ...message,
  [key]: value,
});

/** A copy of `message` without `key`. */
const without = <T extends object>(message: T, key: string): unknown =>
  Object.fromEntries(Object.entries(message).filter(([name]) => name !== key));

const BAD_IDS: readonly unknown[] = [
  -1,
  1.5,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.MAX_SAFE_INTEGER + 1,
  '1',
  null,
  undefined,
  1n,
  -0.5,
];

const BAD_LANGUAGES: readonly unknown[] = [
  '',
  'j',
  'JA',
  'Ja',
  'japa',
  'ja-en',
  'ja ',
  ' ja',
  'ja\n',
  'jä',
  null,
  7,
  ['ja'],
];

/** Look-alikes of bytes that are not a `Uint8Array`. */
const NOT_BYTES: readonly unknown[] = [
  [1, 2, 3],
  { length: 3, 0: 1, 1: 2, 2: 3 },
  { [Symbol.toStringTag]: 'Uint8Array', length: 0 },
  new ArrayBuffer(4),
  new Uint8ClampedArray(4),
  new Int8Array(4),
  new Uint16Array(4),
  new DataView(new ArrayBuffer(4)),
  'AAAA',
  undefined,
];

const READ = TO_READER[4]!;
const LOAD = TO_READER[3]!;
const ANSWER = FROM_READER[3]!;

describe('the limits and the waits', () => {
  it('are the ones the plan names', () => {
    expect(MAX_PICTURE_BYTES).toBe(16 * 1024 * 1024);
    expect(MAX_PICTURE_SIDE).toBe(8_192);
    expect(MAX_PICTURE_PIXELS).toBe(16_000_000);
    expect(READER_SIDE).toBe(2_048);
    expect(MAX_READ_LINES).toBe(32);
    expect(MAX_READ_LINE_LENGTH).toBe(200);
    expect(MAX_READER_FILE_BYTES).toBe(256 * 1024 * 1024);
    expect(MAX_READER_BINARY_BYTES).toBe(64 * 1024 * 1024);
    expect(READER_START_MS).toBe(60_000);
    expect(READER_LOAD_MS).toBe(180_000);
    expect(READER_READ_MS).toBe(240_000);
    expect(READER_IDLE_MS).toBe(5 * 60_000);
  });
});

describe('readingSize', () => {
  it('reads a picture at its own size, or smaller so that its longer side is the reader’s', () => {
    expect(readingSize(100, 50)).toEqual({ width: 100, height: 50 });
    expect(readingSize(READER_SIDE, READER_SIDE)).toEqual({
      width: READER_SIDE,
      height: READER_SIDE,
    });
    expect(readingSize(4_096, 4_096)).toEqual({ width: READER_SIDE, height: READER_SIDE });
    expect(readingSize(8_192, 3)).toEqual({ width: READER_SIDE, height: 1 });
    expect(readingSize(3_000, 2_001)).toEqual({ width: READER_SIDE, height: 1_366 });
  });

  it('reads at a smaller side when one is given', () => {
    expect(readingSize(100, 50, 10)).toEqual({ width: 10, height: 5 });
  });
});

describe('isToReader', () => {
  it('takes every message main sends', () => {
    for (const message of TO_READER) {
      expect(isToReader(message), JSON.stringify(message.type)).toBe(true);
    }
  });

  it('takes a Node Buffer as bytes, since it is a Uint8Array', () => {
    expect(isToReader({ type: 'start', wasm: Buffer.from([1, 2, 3]) })).toBe(true);
    expect(isToReader(withKey(READ, 'bytes', Buffer.from([1])))).toBe(true);
  });

  it('refuses what is no message', () => {
    for (const value of NOT_MESSAGES) {
      expect(isToReader(value)).toBe(false);
    }
  });

  it("refuses the reader's own messages", () => {
    for (const message of FROM_READER) {
      expect(isToReader(message)).toBe(false);
    }
  });

  it('refuses a message with a key more or a key less', () => {
    for (const message of TO_READER) {
      expect(isToReader(withKey(message, 'extra', 1))).toBe(false);
      expect(isToReader(withKey(message, '__proto__', {}))).toBe(false);
      expect(isToReader({ ...message, [Symbol('hidden')]: 1 })).toBe(false);
      for (const key of Object.keys(message)) {
        expect(isToReader(without(message, key)), key).toBe(false);
      }
    }
  });

  it('refuses a key set to undefined in place of its value', () => {
    expect(isToReader({ type: 'start', wasm: undefined })).toBe(false);
  });

  it('refuses a key whose value only an inherited property gives', () => {
    const inherited = Object.create({ wasm: null }) as Record<string, unknown>;
    inherited['type'] = 'start';
    expect(isToReader(inherited)).toBe(false);
    const counted = Object.create({ wasm: null }) as Record<string, unknown>;
    counted['type'] = 'start';
    counted['other'] = null;
    expect(isToReader(counted)).toBe(false);
  });

  it('takes bytes only as a Uint8Array', () => {
    for (const value of NOT_BYTES) {
      expect(isToReader({ type: 'start', wasm: value })).toBe(false);
      for (const key of ['detector', 'encoder', 'decoder', 'vocab']) {
        expect(isToReader(withKey(LOAD, key, value)), key).toBe(false);
      }
      expect(isToReader(withKey(READ, 'bytes', value))).toBe(false);
    }
  });

  it('holds every bytes to its limit', () => {
    expect(isToReader({ type: 'start', wasm: sized(MAX_READER_BINARY_BYTES) })).toBe(true);
    expect(isToReader({ type: 'start', wasm: sized(MAX_READER_BINARY_BYTES + 1) })).toBe(false);
    for (const key of ['detector', 'encoder', 'decoder', 'vocab']) {
      expect(isToReader(withKey(LOAD, key, sized(MAX_READER_FILE_BYTES))), key).toBe(true);
      expect(isToReader(withKey(LOAD, key, sized(MAX_READER_FILE_BYTES + 1))), key).toBe(false);
    }
    expect(isToReader(withKey(READ, 'bytes', sized(MAX_PICTURE_BYTES)))).toBe(true);
    expect(isToReader(withKey(READ, 'bytes', sized(MAX_PICTURE_BYTES + 1)))).toBe(false);
  });

  it('refuses a language of the wrong form', () => {
    for (const from of BAD_LANGUAGES) {
      expect(isToReader(withKey(LOAD, 'from', from))).toBe(false);
      expect(isToReader(withKey(READ, 'from', from))).toBe(false);
      expect(isToReader({ type: 'drop', from })).toBe(false);
    }
  });

  it('refuses an id that is not a safe whole number of at least 0', () => {
    for (const id of BAD_IDS) {
      expect(isToReader(withKey(READ, 'id', id))).toBe(false);
    }
  });

  it('refuses a kind of picture the reader is not given', () => {
    for (const mime of [
      'image/svg+xml',
      'image/avif',
      'IMAGE/PNG',
      'image/png ',
      'text/html',
      '',
      null,
      1,
    ]) {
      expect(isToReader(withKey(READ, 'mime', mime))).toBe(false);
    }
  });

  it('does not take a type the union does not have', () => {
    for (const type of ['ready', 'loaded', 'unreadable', 'failed', 'START', 'start ']) {
      expect(isToReader({ type, wasm: null })).toBe(false);
    }
  });
});

describe('isFromReader', () => {
  it('takes every message the reader sends', () => {
    for (const message of FROM_READER) {
      expect(isFromReader(message), JSON.stringify(message).slice(0, 200)).toBe(true);
    }
  });

  it('refuses what is no message', () => {
    for (const value of NOT_MESSAGES) {
      expect(isFromReader(value)).toBe(false);
    }
  });

  it("refuses main's own messages", () => {
    for (const message of TO_READER) {
      expect(isFromReader(message)).toBe(false);
    }
  });

  it('refuses a message with a key more or a key less', () => {
    for (const message of FROM_READER) {
      expect(isFromReader(withKey(message, 'extra', 1))).toBe(false);
      expect(isFromReader(withKey(message, 'text', 'what the page said'))).toBe(false);
      expect(isFromReader({ ...message, [Symbol('hidden')]: 1 })).toBe(false);
      for (const key of Object.keys(message).filter((name) => name !== 'type')) {
        expect(isFromReader(without(message, key)), key).toBe(false);
      }
    }
  });

  it('refuses a language of the wrong form', () => {
    for (const from of BAD_LANGUAGES) {
      expect(isFromReader({ type: 'loaded', from })).toBe(false);
      if (from !== null) {
        expect(isFromReader({ type: 'failed', what: 'load', id: null, from })).toBe(false);
      }
    }
  });

  it('refuses an id that is not a safe whole number of at least 0', () => {
    for (const id of BAD_IDS) {
      expect(isFromReader(withKey(ANSWER, 'id', id))).toBe(false);
      expect(isFromReader({ type: 'unreadable', id })).toBe(false);
      if (id !== null) {
        expect(isFromReader({ type: 'failed', what: 'read', id, from: null })).toBe(false);
      }
    }
  });

  it('refuses a failure of an unknown kind', () => {
    for (const what of ['drop', 'ready', 'translate', '', null, 1, 'START']) {
      expect(isFromReader({ type: 'failed', what, id: null, from: null })).toBe(false);
    }
  });

  it('holds the sides of an answer to whole numbers from 1 to READER_SIDE', () => {
    for (const side of [
      0,
      -1,
      1.5,
      READER_SIDE + 1,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      '10',
      null,
    ]) {
      expect(isFromReader({ type: 'read', id: 1, width: side, height: 10, lines: [] })).toBe(false);
      expect(isFromReader({ type: 'read', id: 1, width: 10, height: side, lines: [] })).toBe(false);
    }
  });

  it('holds every box inside the answer, each side at least 1', () => {
    const answer = (lines: readonly unknown[]) => ({
      type: 'read',
      id: 1,
      width: 100,
      height: 50,
      lines,
    });
    expect(isFromReader(answer([line(99, 49, 1, 1)]))).toBe(true);
    for (const bad of [
      line(-1, 0, 1, 1),
      line(0, -1, 1, 1),
      line(0, 0, 0, 1),
      line(0, 0, 1, 0),
      line(0, 0, 101, 1),
      line(0, 0, 1, 51),
      line(100, 0, 1, 1),
      line(0, 50, 1, 1),
      line(50, 0, 51, 1),
      line(0, 25, 1, 26),
      line(0.5, 0, 1, 1),
      line(0, 0, 1.5, 1),
      line(0, 0, Number.NaN, 1),
      line(0, 0, Number.POSITIVE_INFINITY, 1),
    ]) {
      expect(isFromReader(answer([bad])), JSON.stringify(bad)).toBe(false);
    }
    for (const key of ['x', 'y', 'w', 'h']) {
      expect(isFromReader(answer([withKey(line(0, 0, 1, 1), key, '1')])), key).toBe(false);
    }
  });

  it('holds a line to its keys and its text to MAX_READ_LINE_LENGTH', () => {
    const answer = (lines: readonly unknown[]) => ({
      type: 'read',
      id: 1,
      width: 100,
      height: 50,
      lines,
    });
    const ok = line(0, 0, 10, 10);
    expect(isFromReader(answer([withKey(ok, 'extra', 1)]))).toBe(false);
    expect(isFromReader(answer([{ ...ok, [Symbol('hidden')]: 1 }]))).toBe(false);
    for (const key of Object.keys(ok)) {
      expect(isFromReader(answer([without(ok, key)])), key).toBe(false);
    }
    expect(isFromReader(answer([line(0, 0, 1, 1, 'a'.repeat(MAX_READ_LINE_LENGTH + 1))]))).toBe(
      false,
    );
    for (const text of [null, 1, ['猫'], new String('猫'), undefined]) {
      expect(isFromReader(answer([withKey(ok, 'text', text)]))).toBe(false);
    }
    for (const notLine of [null, 'line', [0, 0, 1, 1, 'a'], 7]) {
      expect(isFromReader(answer([notLine]))).toBe(false);
    }
  });

  it('holds the lines to a plain array of at most MAX_READ_LINES', () => {
    const answer = (lines: unknown) => ({ type: 'read', id: 1, width: 100, height: 50, lines });
    const ok = line(0, 0, 10, 10);
    expect(isFromReader(answer(Array.from({ length: MAX_READ_LINES + 1 }, () => ok)))).toBe(false);
    const sparse: ReadLine[] = [];
    sparse[1] = ok;
    for (const lines of [
      sparse,
      Object.assign([ok], { extra: 1 }),
      { 0: ok, length: 1 },
      ok,
      null,
      undefined,
    ]) {
      expect(isFromReader(answer(lines))).toBe(false);
    }
    // A hole that its prototype fills, with an extra key to make up the count of own keys.
    const hidden: ReadLine[] = [];
    hidden[1] = ok;
    Object.assign(hidden, { extra: ok });
    Object.setPrototypeOf(
      hidden,
      Object.assign(Object.create(Array.prototype) as object, { 0: ok }),
    );
    expect(Reflect.ownKeys(hidden)).toHaveLength(hidden.length + 1);
    expect(isFromReader(answer(hidden))).toBe(false);
  });
});
