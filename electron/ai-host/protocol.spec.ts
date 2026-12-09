import { describe, expect, it } from 'vitest';
import {
  type FromHost,
  type FromMain,
  isCheckLanguage,
  isCheckText,
  isFromHost,
  isFromMain,
  MAX_CHECK_LENGTH,
  MAX_CHECKS,
  MAX_ORIGIN_LENGTH,
  MAX_PATH_LENGTH,
  MAX_REVOKED,
} from './protocol';

/** The line and the paragraph separator, made from their numbers so that no editor writes them raw. */
const LINE_SEPARATOR = String.fromCodePoint(0x2028);
const PARAGRAPH_SEPARATOR = String.fromCodePoint(0x2029);

const CALLER = {
  webContentsId: 7,
  renderProcessId: 12,
  frameToken: '07FEAE4D846CFCC4D9A84271FF3555C0',
  origin: 'https://notes.example',
} as const;

const FROM_HOST: readonly FromHost[] = [
  { type: 'ready' },
  { type: 'engine', state: 'ready', device: 'metal' },
  { type: 'engine', state: 'failed', problem: 'native' },
  { type: 'engine', state: 'failed', problem: 'model' },
  { type: 'ask', id: 0, op: 'availability', caller: CALLER },
  { type: 'ask', id: 41, op: 'create', caller: CALLER },
  { type: 'cancel', id: 41 },
  { type: 'load', id: 42 },
  { type: 'busy', id: 43, origin: 'https://notes.example' },
  { type: 'idle' },
  { type: 'pong', progress: 0 },
  { type: 'pong', progress: 8192 },
  { type: 'warmed', ok: true },
  { type: 'warmed', ok: false },
  { type: 'phase', phase: 'load', done: false },
  { type: 'phase', phase: 'load', done: true },
  { type: 'phase', phase: 'unload', done: false },
  { type: 'phase', phase: 'unload', done: true },
  { type: 'done', id: 0, ok: true },
  { type: 'done', id: 3, ok: false, better: 'The house is small.' },
  { type: 'failed', id: 4, why: 'screened' },
  { type: 'failed', id: 5, why: 'unavailable' },
  { type: 'failed', id: 6, why: 'busy' },
  { type: 'failed', id: 7, why: 'stopped' },
  { type: 'failed', id: 8, why: 'failed' },
  { type: 'failed', id: 9, why: 'answer' },
];

const TASK = {
  id: 3,
  origin: 'https://notes.example',
  from: 'de',
  to: 'en',
  source: 'Das Haus ist klein.',
  translation: 'The house is small.',
} as const;

const MODEL = { path: '/data/oriel/models/small.gguf', format: 'gemma4', contextTokens: 8192 };

const FROM_MAIN: readonly FromMain[] = [
  { type: 'config', model: null },
  { type: 'config', model: MODEL },
  { type: 'answer', id: 41, allowed: true },
  { type: 'answer', id: 0, allowed: false },
  { type: 'revoke', origin: 'https://notes.example', webContentsIds: [] },
  { type: 'revoke', origin: 'https://notes.example', webContentsIds: [7, 9] },
  { type: 'unload' },
  { type: 'ping' },
  { type: 'warm' },
  { type: 'task', ...TASK },
  { type: 'task', ...TASK, id: 0, from: 'zh-Hant', to: 'en-GB', source: 'x', translation: 'y' },
  { type: 'drop', ids: [] },
  { type: 'drop', ids: [0, 3, 9] },
];

/** Things that are no message at all, whoever sends them. */
const NONSENSE: readonly unknown[] = [
  undefined,
  null,
  7,
  'ready',
  [],
  [{ type: 'ready' }],
  {},
  { type: 7 },
  { type: 'toString' },
  { type: '__proto__' },
  { kind: 'ready' },
];

describe('isFromHost', () => {
  it('takes every message the host sends', () => {
    for (const message of FROM_HOST) {
      expect(isFromHost(message), JSON.stringify(message)).toBe(true);
      // A message survives the journey between the processes as it is.
      expect(isFromHost(structuredClone(message)), JSON.stringify(message)).toBe(true);
    }
  });

  it('takes nothing that is no message, and nothing that is main’s to send', () => {
    for (const value of [...NONSENSE, ...FROM_MAIN]) {
      expect(isFromHost(value), JSON.stringify(value)).toBe(false);
    }
  });

  it('takes no message that carries more than it should', () => {
    for (const message of FROM_HOST) {
      expect(isFromHost({ ...message, path: '/etc/passwd' }), JSON.stringify(message)).toBe(false);
    }
    expect(isFromHost({ type: 'ask', id: 1, op: 'create', caller: { ...CALLER, url: 'x' } })).toBe(
      false,
    );
  });

  it('holds every field to its kind and its size', () => {
    const refused: readonly unknown[] = [
      { type: 'engine', state: 'ready' },
      { type: 'engine', state: 'ready', device: '' },
      { type: 'engine', state: 'ready', device: 'x'.repeat(65) },
      { type: 'engine', state: 'loading' },
      { type: 'engine', state: 'failed', problem: 'whatever' },
      { type: 'engine', state: 'failed' },
      { type: 'ask', id: -1, op: 'create', caller: CALLER },
      { type: 'ask', id: 1.5, op: 'create', caller: CALLER },
      { type: 'ask', id: '1', op: 'create', caller: CALLER },
      { type: 'ask', id: Number.MAX_SAFE_INTEGER + 1, op: 'create', caller: CALLER },
      { type: 'ask', id: 1, op: 'prompt', caller: CALLER },
      { type: 'ask', id: 1, op: 'create' },
      { type: 'ask', id: 1, op: 'create', caller: null },
      { type: 'ask', id: 1, op: 'create', caller: [7, 12, CALLER.frameToken, CALLER.origin] },
      { type: 'ask', id: 1, op: 'create', caller: { ...CALLER, webContentsId: -7 } },
      { type: 'ask', id: 1, op: 'create', caller: { ...CALLER, webContentsId: '7' } },
      { type: 'ask', id: 1, op: 'create', caller: { ...CALLER, renderProcessId: Number.NaN } },
      { type: 'ask', id: 1, op: 'create', caller: { ...CALLER, frameToken: 'not a token' } },
      { type: 'ask', id: 1, op: 'create', caller: { ...CALLER, frameToken: 'A'.repeat(33) } },
      { type: 'ask', id: 1, op: 'create', caller: { ...CALLER, frameToken: 7 } },
      { type: 'ask', id: 1, op: 'create', caller: { ...CALLER, origin: '' } },
      {
        type: 'ask',
        id: 1,
        op: 'create',
        caller: { ...CALLER, origin: `https://${'a'.repeat(MAX_ORIGIN_LENGTH)}` },
      },
      { type: 'cancel' },
      { type: 'cancel', id: null },
      { type: 'load' },
      { type: 'load', id: '42' },
      { type: 'load', id: -1 },
      { type: 'busy' },
      // Without an id main could not say that it has heard.
      { type: 'busy', origin: 'https://notes.example' },
      { type: 'busy', id: 1.5, origin: 'https://notes.example' },
      { type: 'busy', id: 1 },
      { type: 'busy', id: 1, origin: 7 },
      { type: 'busy', id: 1, origin: '' },
      { type: 'busy', id: 1, origin: 'x'.repeat(MAX_ORIGIN_LENGTH + 1) },
      // Without how far the engine has got, main could not tell a host that is slow from one that is stuck.
      { type: 'pong' },
      { type: 'pong', progress: -1 },
      { type: 'pong', progress: 1.5 },
      { type: 'pong', progress: '7' },
      { type: 'pong', progress: Number.NaN },
      { type: 'pong', progress: Number.MAX_SAFE_INTEGER + 1 },
      // A yes or a no, and nothing that could be taken for either.
      { type: 'warmed' },
      { type: 'warmed', ok: 1 },
      { type: 'warmed', ok: 'true' },
      { type: 'warmed', ok: null },
      // One of the two things an engine does to a model's file, begun or done.
      { type: 'phase' },
      { type: 'phase', phase: 'load' },
      { type: 'phase', done: true },
      { type: 'phase', phase: 'start', done: false },
      { type: 'phase', phase: '', done: false },
      { type: 'phase', phase: ['load'], done: false },
      { type: 'phase', phase: 'unload', done: 1 },
      { type: 'phase', phase: 'unload', done: 'false' },
      { type: 'phase', phase: 'unload', done: null },
      // A verdict says yes, or no with the better sentence, and nothing between.
      { type: 'done', ok: true },
      { type: 'done', id: -1, ok: true },
      { type: 'done', id: 1 },
      { type: 'done', id: 1, ok: 'true' },
      { type: 'done', id: 1, ok: 1 },
      { type: 'done', id: 1, ok: true, better: 'The house is small.' },
      { type: 'done', id: 1, ok: false },
      { type: 'done', id: 1, ok: false, better: '' },
      { type: 'done', id: 1, ok: false, better: '   ' },
      { type: 'done', id: 1, ok: false, better: 7 },
      { type: 'done', id: 1, ok: false, better: 'x'.repeat(MAX_CHECK_LENGTH + 1) },
      { type: 'done', id: 1, ok: false, better: 'The house\nis small.' },
      { type: 'done', id: 1, ok: false, better: `The house${LINE_SEPARATOR}is small.` },
      // A failure is told by a code alone, never by a text.
      { type: 'failed', id: 1 },
      { type: 'failed', why: 'busy' },
      { type: 'failed', id: 1.5, why: 'busy' },
      { type: 'failed', id: 1, why: 'The engine said: out of memory' },
      { type: 'failed', id: 1, why: '' },
      { type: 'failed', id: 1, why: ['busy'] },
      { type: 'failed', id: 1, why: 'toString' },
      { type: 'failed', id: 1, why: 'busy', text: 'x' },
    ];
    for (const value of refused) {
      expect(isFromHost(value), JSON.stringify(value)).toBe(false);
    }
  });

  it('is not fooled by a message that only inherits its fields', () => {
    const inherited: unknown = Object.create({ type: 'cancel', id: 4 });
    expect(isFromHost(inherited)).toBe(false);
    const half: unknown = Object.assign(Object.create({ id: 4 }) as object, { type: 'cancel' });
    expect(isFromHost(half)).toBe(false);
  });
});

describe('isFromMain', () => {
  it('takes every message main sends', () => {
    for (const message of FROM_MAIN) {
      expect(isFromMain(message), JSON.stringify(message)).toBe(true);
      expect(isFromMain(structuredClone(message)), JSON.stringify(message)).toBe(true);
    }
  });

  it('takes nothing that is no message, and nothing that is the host’s to send', () => {
    for (const value of [...NONSENSE, ...FROM_HOST]) {
      expect(isFromMain(value), JSON.stringify(value)).toBe(false);
    }
  });

  it('takes no message that carries more than it should', () => {
    for (const message of FROM_MAIN) {
      expect(isFromMain({ ...message, extra: 1 }), JSON.stringify(message)).toBe(false);
    }
    expect(isFromMain({ type: 'config', model: { ...MODEL, gpu: 'cuda' } })).toBe(false);
  });

  it('holds every field to its kind and its size', () => {
    const refused: readonly unknown[] = [
      { type: 'config' },
      { type: 'config', model: undefined },
      { type: 'config', model: 'small.gguf' },
      { type: 'config', model: { ...MODEL, path: '' } },
      { type: 'config', model: { ...MODEL, path: 'x'.repeat(MAX_PATH_LENGTH + 1) } },
      { type: 'config', model: { ...MODEL, path: ['/a', '/b'] } },
      { type: 'config', model: { ...MODEL, format: '' } },
      { type: 'config', model: { ...MODEL, format: 7 } },
      { type: 'config', model: { ...MODEL, contextTokens: 0 } },
      { type: 'config', model: { ...MODEL, contextTokens: 8192.5 } },
      { type: 'config', model: { ...MODEL, contextTokens: '8192' } },
      { type: 'answer', id: 1 },
      { type: 'answer', id: 1, allowed: 'yes' },
      { type: 'answer', id: -1, allowed: true },
      { type: 'revoke', origin: 'https://notes.example' },
      { type: 'revoke', origin: 'https://notes.example', webContentsIds: 7 },
      { type: 'revoke', origin: 'https://notes.example', webContentsIds: ['7'] },
      { type: 'revoke', origin: 'https://notes.example', webContentsIds: [7, -1] },
      { type: 'revoke', origin: '', webContentsIds: [7] },
      {
        type: 'revoke',
        origin: 'https://notes.example',
        webContentsIds: Array.from({ length: MAX_REVOKED + 1 }, (_, at) => at),
      },
      { type: 'task' },
      { type: 'task', ...TASK, id: -1 },
      { type: 'task', ...TASK, id: '3' },
      { type: 'task', ...TASK, id: Number.MAX_SAFE_INTEGER + 1 },
      { type: 'task', ...TASK, origin: '' },
      { type: 'task', ...TASK, origin: 7 },
      { type: 'task', ...TASK, origin: `https://${'a'.repeat(MAX_ORIGIN_LENGTH)}` },
      { type: 'task', ...TASK, from: 'German' },
      { type: 'task', ...TASK, from: 'DE' },
      { type: 'task', ...TASK, from: 'd' },
      { type: 'task', ...TASK, to: 'en_GB' },
      { type: 'task', ...TASK, to: 'en-' },
      { type: 'task', ...TASK, to: 'zh-Hant-TW-x1' },
      { type: 'task', ...TASK, to: 'de\n' },
      { type: 'task', ...TASK, source: '' },
      { type: 'task', ...TASK, source: ' \t ' },
      { type: 'task', ...TASK, source: 7 },
      { type: 'task', ...TASK, translation: 'x'.repeat(MAX_CHECK_LENGTH + 1) },
      { type: 'task', ...TASK, translation: null },
      { type: 'task', id: 3, origin: TASK.origin, from: 'de', to: 'en', source: TASK.source },
      { type: 'drop' },
      { type: 'drop', ids: 3 },
      { type: 'drop', ids: ['3'] },
      { type: 'drop', ids: [3, -1] },
      { type: 'drop', ids: [1.5] },
      { type: 'drop', ids: Array.from({ length: MAX_CHECKS + 1 }, (_, at) => at) },
      // A hole is no id.
      { type: 'drop', ids: [1, , 3] },
    ];
    for (const value of refused) {
      expect(isFromMain(value), JSON.stringify(value)).toBe(false);
    }
  });
});

describe('isCheckText', () => {
  it('takes a sentence of one line, within the limit', () => {
    for (const text of [
      'x',
      'Das Haus ist klein.',
      '  Spaces around are text too.  ',
      'こんにちは、世界。',
      'Tab\u{A0}no-break space is no control.',
      'x'.repeat(MAX_CHECK_LENGTH),
      '<|turn> is text here: the screen is the model’s, not the guard’s.',
    ]) {
      expect(isCheckText(text), JSON.stringify(text)).toBe(true);
    }
  });

  it('refuses a text that is empty, blank, too long or not on one line', () => {
    const refused: readonly unknown[] = [
      undefined,
      null,
      7,
      ['x'],
      '',
      ' ',
      '\u{3000}',
      'x'.repeat(MAX_CHECK_LENGTH + 1),
      'one\ntwo',
      'one\rtwo',
      'one\ttwo',
      'nul\u{0}',
      'escape\u{1B}[31m',
      'unit separator\u{1F}',
      'delete\u{7F}',
      'next line\u{85}',
      'last C1\u{9F}',
      `line${LINE_SEPARATOR}separator`,
      `paragraph${PARAGRAPH_SEPARATOR}separator`,
    ];
    for (const value of refused) {
      expect(isCheckText(value), JSON.stringify(value)).toBe(false);
    }
  });

  it('takes the first character past each range', () => {
    expect(isCheckText('space\u{20}')).toBe(true);
    expect(isCheckText('no-break\u{A0}')).toBe(true);
    expect(isCheckText('before\u{2027}')).toBe(true);
    expect(isCheckText('after\u{202A}')).toBe(true);
  });
});

describe('isCheckLanguage', () => {
  it('takes a primary subtag with up to two more', () => {
    for (const code of ['de', 'en', 'ast', 'zh-Hant', 'en-GB', 'zh-Hant-TW', 'sr-Latn-RS']) {
      expect(isCheckLanguage(code), code).toBe(true);
    }
  });

  it('refuses what is not written so', () => {
    for (const code of [
      undefined,
      7,
      '',
      'd',
      'deut',
      'DE',
      'en_GB',
      'en-',
      'en-G',
      'zh-Hant-TW-x1',
      ' de',
      'de\n',
      'en-abcdefghi',
    ]) {
      expect(isCheckLanguage(code), JSON.stringify(code)).toBe(false);
    }
  });
});
