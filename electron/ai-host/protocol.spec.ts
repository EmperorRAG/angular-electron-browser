import { describe, expect, it } from 'vitest';
import {
  type FromHost,
  type FromMain,
  isFromHost,
  isFromMain,
  MAX_ORIGIN_LENGTH,
  MAX_PATH_LENGTH,
  MAX_REVOKED,
} from './protocol';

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
];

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
    ];
    for (const value of refused) {
      expect(isFromMain(value), JSON.stringify(value)).toBe(false);
    }
  });
});
