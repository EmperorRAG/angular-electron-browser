import { describe, expect, it } from 'vitest';
import { HOST_LIMITS } from '../../extension-host/ext-protocol';
import { createApiCalls } from './api-calls';
import type { Answer, ApiHandlers, CheckedCall } from './types';

const SIGNAL = new AbortController().signal;
const CALLER = { id: 'sample' };

/** Handlers for the table, each answering `answer` unless a test gives `setView` its own. */
function handlers(
  setView: (args: unknown, caller: { id: string; signal: AbortSignal }) => unknown,
) {
  const refuse = (): Answer => ({ ok: false, error: 'failed' });
  return {
    action: { setView },
    automation: new Proxy({}, { get: () => refuse }),
    endpoint: { send: refuse, end: refuse },
  } as unknown as ApiHandlers;
}

const SET_VIEW: CheckedCall = { api: 'action', op: 'setView', args: { lines: [] } };

describe('createApiCalls', () => {
  it('runs the handler with the arguments, the caller and the signal', async () => {
    const seen: unknown[] = [];
    const calls = createApiCalls({
      handlers: () =>
        handlers((args, caller) => {
          seen.push(args, caller);
          return { ok: true, value: { done: true } };
        }),
    });
    await expect(calls(CALLER, SET_VIEW, SIGNAL)).resolves.toEqual({
      ok: true,
      value: { done: true },
    });
    expect(seen).toEqual([{ lines: [] }, { id: 'sample', signal: SIGNAL }]);
  });

  it('takes a promised answer and an error answer with a detail', async () => {
    const calls = createApiCalls({
      handlers: () =>
        handlers(() => Promise.resolve({ ok: false, error: 'quota', detail: { left: 0 } })),
    });
    await expect(calls(CALLER, SET_VIEW, SIGNAL)).resolves.toEqual({
      ok: false,
      error: 'quota',
      detail: { left: 0 },
    });
  });

  it('reads the handlers late, at each call', async () => {
    let made = 0;
    const calls = createApiCalls({
      handlers: () => {
        made += 1;
        return handlers(() => ({ ok: true, value: null }));
      },
    });
    expect(made).toBe(0);
    await calls(CALLER, SET_VIEW, SIGNAL);
    expect(made).toBe(1);
  });

  it.each([
    ['an unknown namespace', 'nope', 'setView'],
    ['an unknown operation', 'action', 'nope'],
    ['__proto__', 'action', '__proto__'],
    ['toString', 'action', 'toString'],
    ['an inherited namespace', 'constructor', 'name'],
    ['__proto__ as a namespace', '__proto__', 'toString'],
    ['hasOwnProperty', 'hasOwnProperty', 'call'],
  ])('answers unknown for %s', async (_, api, op) => {
    const calls = createApiCalls({ handlers: () => handlers(() => ({ ok: true, value: null })) });
    await expect(calls(CALLER, { api, op, args: null }, SIGNAL)).resolves.toEqual({
      ok: false,
      error: 'unknown',
    });
  });

  it('answers failed for a handler that throws, without its text', async () => {
    const calls = createApiCalls({
      handlers: () =>
        handlers(() => {
          throw new Error('/Users/someone/secret');
        }),
    });
    const answer = await calls(CALLER, SET_VIEW, SIGNAL);
    expect(answer).toEqual({ ok: false, error: 'failed' });
    expect(JSON.stringify(answer)).not.toContain('secret');
  });

  it('answers failed for a handler that rejects, without its text', async () => {
    const calls = createApiCalls({
      handlers: () => handlers(() => Promise.reject(new Error('secret'))),
    });
    await expect(calls(CALLER, SET_VIEW, SIGNAL)).resolves.toEqual({ ok: false, error: 'failed' });
  });

  it('answers failed when the handlers cannot be had', async () => {
    const calls = createApiCalls({
      handlers: () => {
        throw new Error('not yet');
      },
    });
    await expect(calls(CALLER, SET_VIEW, SIGNAL)).resolves.toEqual({ ok: false, error: 'failed' });
  });

  it.each<[string, unknown]>([
    ['a value too large', { ok: true, value: 'x'.repeat(HOST_LIMITS.message.units + 1) }],
    ['a value that is not JSON', { ok: true, value: new Date(0) }],
    ['a value that is undefined', { ok: true, value: undefined }],
    ['no value', { ok: true }],
    ['a detail too large', { ok: false, error: 'failed', detail: 'x'.repeat(9_000_001) }],
    ['a detail that is not JSON', { ok: false, error: 'failed', detail: () => 1 }],
    ['an unknown error word', { ok: false, error: 'nope' }],
    ['an inherited error word', { ok: false, error: 'toString' }],
    ['ok of another kind', { ok: 'yes', value: null }],
    ['nothing', undefined],
    ['a string', 'done'],
  ])('answers failed for %s', async (_, answer) => {
    const calls = createApiCalls({ handlers: () => handlers(() => answer) });
    await expect(calls(CALLER, SET_VIEW, SIGNAL)).resolves.toEqual({ ok: false, error: 'failed' });
  });

  it('hands on a fresh answer without keys of its own', async () => {
    const calls = createApiCalls({
      handlers: () => handlers(() => ({ ok: true, value: 1, secret: 'x' })),
    });
    await expect(calls(CALLER, SET_VIEW, SIGNAL)).resolves.toEqual({ ok: true, value: 1 });
  });
});
