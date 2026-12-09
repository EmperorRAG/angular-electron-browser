import { describe, expect, it } from 'vitest';
import {
  ENGINE_BATCH_MS,
  ENGINE_IDLE_MS,
  ENGINE_LOAD_MS,
  ENGINE_START_MS,
  type FromEngine,
  isFromEngine,
  isToEngine,
  MAX_BATCH_LENGTH,
  MAX_BATCH_TEXTS,
  MAX_TEXT_LENGTH,
  maxAnswerLength,
  type ToEngine,
} from './engine-protocol';

const bytes = (length = 4): Uint8Array => new Uint8Array(length).fill(7);

const TO_ENGINE: readonly ToEngine[] = [
  { type: 'start', wasm: bytes() },
  { type: 'start', wasm: null },
  { type: 'start', wasm: new Uint8Array(0) },
  {
    type: 'load',
    pair: 'de-en',
    from: 'de',
    to: 'en',
    model: bytes(),
    lex: bytes(),
    vocab: bytes(),
  },
  {
    type: 'load',
    pair: 'gsw-eng',
    from: 'gsw',
    to: 'eng',
    model: bytes(),
    lex: bytes(),
    vocab: bytes(),
  },
  { type: 'translate', id: 0, pair: 'de-en', html: false, texts: ['Hallo Welt'] },
  { type: 'translate', id: 41, pair: 'ja-en', html: true, texts: ['<span x="1">猫</span>', ''] },
  {
    type: 'translate',
    id: Number.MAX_SAFE_INTEGER,
    pair: 'de-en',
    html: false,
    texts: Array.from({ length: MAX_BATCH_TEXTS }, () => 'x'),
  },
  { type: 'translate', id: 1, pair: 'de-en', html: false, texts: [] },
  { type: 'translate', id: 1, pair: 'de-en', html: false, texts: ['a'.repeat(MAX_TEXT_LENGTH)] },
  {
    type: 'translate',
    id: 1,
    pair: 'de-en',
    html: false,
    texts: ['a'.repeat(MAX_BATCH_LENGTH - 10), 'b'.repeat(10)],
  },
  { type: 'drop', pair: 'de-en' },
];

const FROM_ENGINE: readonly FromEngine[] = [
  { type: 'ready' },
  { type: 'loaded', pair: 'de-en' },
  { type: 'translated', id: 0, texts: ['Hello world'] },
  { type: 'translated', id: 9, texts: [] },
  { type: 'translated', id: 9, texts: ['a'.repeat(maxAnswerLength(MAX_TEXT_LENGTH)), ''] },
  {
    type: 'translated',
    id: 3,
    texts: Array.from({ length: MAX_BATCH_TEXTS }, () =>
      'y'.repeat(maxAnswerLength(MAX_TEXT_LENGTH)),
    ),
  },
  { type: 'failed', what: 'start', id: null, pair: null },
  { type: 'failed', what: 'load', id: null, pair: 'de-en' },
  { type: 'failed', what: 'translate', id: 12, pair: 'de-en' },
  { type: 'failed', what: 'translate', id: 12, pair: null },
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

const BAD_PAIRS: readonly unknown[] = [
  '',
  'de',
  'DE-EN',
  'de-EN',
  'de_en',
  'de-en-',
  'd-en',
  'deut-en',
  'de-e',
  ' de-en',
  'de-en\n',
  'de-en ',
  '\nde-en',
  'de--en',
  'de-en-gb',
  'dé-en',
  null,
  7,
  ['de-en'],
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

describe('the limits and the waits', () => {
  it('are the ones the plan names', () => {
    expect(MAX_BATCH_TEXTS).toBe(16);
    expect(MAX_BATCH_LENGTH).toBe(6_000);
    expect(MAX_TEXT_LENGTH).toBe(6_000);
    expect(maxAnswerLength(0)).toBe(256);
    expect(maxAnswerLength(100)).toBe(1_056);
    expect(ENGINE_START_MS).toBe(30_000);
    expect(ENGINE_LOAD_MS).toBe(60_000);
    expect(ENGINE_BATCH_MS).toBe(60_000);
    expect(ENGINE_IDLE_MS).toBe(5 * 60_000);
  });
});

describe('isToEngine', () => {
  it('takes every message main sends', () => {
    for (const message of TO_ENGINE) {
      expect(isToEngine(message), JSON.stringify(message.type)).toBe(true);
    }
  });

  it('takes a Node Buffer as bytes, since it is a Uint8Array', () => {
    expect(isToEngine({ type: 'start', wasm: Buffer.from([1, 2, 3]) })).toBe(true);
  });

  it('refuses what is no message', () => {
    for (const value of NOT_MESSAGES) {
      expect(isToEngine(value)).toBe(false);
    }
  });

  it("refuses the engine's own messages", () => {
    for (const message of FROM_ENGINE) {
      expect(isToEngine(message)).toBe(false);
    }
  });

  it('refuses a message with a key more or a key less', () => {
    for (const message of TO_ENGINE) {
      expect(isToEngine(withKey(message, 'extra', 1))).toBe(false);
      expect(isToEngine(withKey(message, '__proto__', {}))).toBe(false);
      expect(isToEngine({ ...message, [Symbol('hidden')]: 1 })).toBe(false);
      for (const key of Object.keys(message)) {
        expect(isToEngine(without(message, key)), key).toBe(false);
      }
    }
  });

  it('refuses a key set to undefined in place of its value', () => {
    expect(isToEngine({ type: 'start', wasm: undefined })).toBe(false);
  });

  it('refuses a key whose value only an inherited property gives', () => {
    const inherited = Object.create({ wasm: null }) as Record<string, unknown>;
    inherited['type'] = 'start';
    expect(isToEngine(inherited)).toBe(false);
    // As many own keys as a start has, but not its own `wasm`: every key must be there itself.
    const counted = Object.create({ wasm: null }) as Record<string, unknown>;
    counted['type'] = 'start';
    counted['other'] = null;
    expect(isToEngine(counted)).toBe(false);
  });

  it('takes bytes only as a Uint8Array', () => {
    for (const value of NOT_BYTES) {
      expect(isToEngine({ type: 'start', wasm: value })).toBe(false);
      for (const key of ['model', 'lex', 'vocab']) {
        expect(isToEngine(withKey(TO_ENGINE[3]!, key, value)), key).toBe(false);
      }
    }
  });

  it('refuses a load whose pair is not its two languages', () => {
    const load = TO_ENGINE[3]!;
    expect(isToEngine(withKey(load, 'pair', 'ja-en'))).toBe(false);
    expect(isToEngine(withKey(load, 'pair', 'en-de'))).toBe(false);
    for (const bad of ['DE', 'd', 'deut', 'de ', '', null, 1]) {
      expect(isToEngine({ ...load, from: bad, pair: `${String(bad)}-en` })).toBe(false);
      expect(isToEngine({ ...load, to: bad, pair: `de-${String(bad)}` })).toBe(false);
    }
  });

  it('refuses a pair of the wrong form', () => {
    for (const pair of BAD_PAIRS) {
      expect(isToEngine({ type: 'drop', pair })).toBe(false);
      expect(isToEngine(withKey(TO_ENGINE[5]!, 'pair', pair))).toBe(false);
    }
  });

  it('refuses an id that is not a safe whole number of at least 0', () => {
    for (const id of BAD_IDS) {
      expect(isToEngine(withKey(TO_ENGINE[5]!, 'id', id))).toBe(false);
    }
  });

  it('refuses html that is not a boolean', () => {
    for (const html of [0, 1, 'true', null, undefined]) {
      expect(isToEngine(withKey(TO_ENGINE[5]!, 'html', html))).toBe(false);
    }
  });

  it('refuses a batch past its limits', () => {
    const translate = TO_ENGINE[5]!;
    const tooMany = Array.from({ length: MAX_BATCH_TEXTS + 1 }, () => 'x');
    expect(isToEngine(withKey(translate, 'texts', tooMany))).toBe(false);
    expect(isToEngine(withKey(translate, 'texts', ['a'.repeat(MAX_TEXT_LENGTH + 1)]))).toBe(false);
    const overTotal = ['a'.repeat(MAX_BATCH_LENGTH - 10), 'b'.repeat(11)];
    expect(isToEngine(withKey(translate, 'texts', overTotal))).toBe(false);
  });

  it('refuses texts that are not a plain array of strings', () => {
    const translate = TO_ENGINE[5]!;
    // A hole, which a structured clone keeps.
    const sparse: string[] = [];
    sparse[1] = 'x';
    const decorated = Object.assign(['x'], { extra: 1 });
    for (const texts of [
      'Hallo',
      { 0: 'Hallo', length: 1 },
      [1],
      [null],
      ['ok', undefined],
      [['nested']],
      [new String('boxed')],
      sparse,
      decorated,
      null,
    ]) {
      expect(isToEngine(withKey(translate, 'texts', texts))).toBe(false);
    }
  });

  it('refuses a hole, even one that the count of keys and a string from the prototype would hide', () => {
    // Index 0 is a hole that its prototype fills with a string, and an extra key makes up the count of own
    // keys: only the look at each index itself finds the hole.
    const hidden: string[] = [];
    hidden[1] = 'b';
    Object.assign(hidden, { extra: 'x' });
    Object.setPrototypeOf(
      hidden,
      Object.assign(Object.create(Array.prototype) as object, { 0: 'a' }),
    );
    expect(Array.isArray(hidden) && hidden[0]).toBe('a');
    expect(Reflect.ownKeys(hidden)).toHaveLength(hidden.length + 1);
    expect(isToEngine(withKey(TO_ENGINE[5]!, 'texts', hidden))).toBe(false);
  });

  it('does not take a type the union does not have', () => {
    for (const type of ['ready', 'loaded', 'translated', 'failed', 'START', 'start ']) {
      expect(isToEngine({ type, wasm: null })).toBe(false);
    }
  });
});

describe('isFromEngine', () => {
  it('takes every message the engine sends', () => {
    for (const message of FROM_ENGINE) {
      expect(isFromEngine(message), JSON.stringify(message)).toBe(true);
    }
  });

  it('refuses what is no message', () => {
    for (const value of NOT_MESSAGES) {
      expect(isFromEngine(value)).toBe(false);
    }
  });

  it("refuses main's own messages", () => {
    for (const message of TO_ENGINE) {
      expect(isFromEngine(message)).toBe(false);
    }
  });

  it('refuses a message with a key more or a key less', () => {
    for (const message of FROM_ENGINE) {
      expect(isFromEngine(withKey(message, 'extra', 1))).toBe(false);
      expect(isFromEngine(withKey(message, 'text', 'what the page said'))).toBe(false);
      expect(isFromEngine({ ...message, [Symbol('hidden')]: 1 })).toBe(false);
      for (const key of Object.keys(message).filter((name) => name !== 'type')) {
        expect(isFromEngine(without(message, key)), key).toBe(false);
      }
    }
  });

  it('refuses a pair of the wrong form', () => {
    for (const pair of BAD_PAIRS) {
      expect(isFromEngine({ type: 'loaded', pair })).toBe(false);
      if (pair !== null) {
        expect(isFromEngine({ type: 'failed', what: 'load', id: null, pair })).toBe(false);
      }
    }
  });

  it('refuses an id that is not a safe whole number of at least 0', () => {
    for (const id of BAD_IDS) {
      expect(isFromEngine({ type: 'translated', id, texts: [] })).toBe(false);
      if (id !== null) {
        expect(isFromEngine({ type: 'failed', what: 'translate', id, pair: null })).toBe(false);
      }
    }
  });

  it('refuses a failure of an unknown kind', () => {
    for (const what of ['drop', 'ready', '', null, 1, 'START']) {
      expect(isFromEngine({ type: 'failed', what, id: null, pair: null })).toBe(false);
    }
  });

  it('bounds an answer in its count and in the longest text any answer may have', () => {
    const tooMany = Array.from({ length: MAX_BATCH_TEXTS + 1 }, () => 'x');
    expect(isFromEngine({ type: 'translated', id: 1, texts: tooMany })).toBe(false);
    const tooLong = 'a'.repeat(maxAnswerLength(MAX_TEXT_LENGTH) + 1);
    expect(isFromEngine({ type: 'translated', id: 1, texts: [tooLong] })).toBe(false);
  });

  it('refuses answers that are not a plain array of strings', () => {
    const sparse: string[] = [];
    sparse[2] = 'x';
    for (const texts of [
      'Hello',
      [1],
      [null],
      [{ toString: () => 'Hello' }],
      sparse,
      Object.assign(['x'], { extra: 1 }),
      { length: 0 },
      null,
      undefined,
    ]) {
      expect(isFromEngine({ type: 'translated', id: 1, texts })).toBe(false);
    }
  });
});
