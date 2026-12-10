import { describe, expect, it, vi } from 'vitest';
import { EVENT_TABLE } from './api-table';
import { HOST_LIMITS, isFromHost, isToHost } from './ext-protocol';

/** A string whose cost alone passes one message's units. */
const OVERSIZED = 'x'.repeat(HOST_LIMITS.message.units + 1);

const EXTENSION = {
  id: 'claude',
  name: 'Claude for Oriel',
  version: '1.0.0',
  granted: ['automation', 'endpoint'],
  background: 'background.js',
  commands: ['open-panel'],
};

function without(record: Readonly<Record<string, unknown>>, key: string): Record<string, unknown> {
  const copy = { ...record };
  delete copy[key];
  return copy;
}

describe('isToHost', () => {
  describe('start', () => {
    const start = { type: 'start', extension: EXTENSION };

    it('takes a valid start', () => {
      expect(isToHost(start)).toBe(true);
      expect(isToHost({ ...start, extension: { ...EXTENSION, granted: [], commands: [] } })).toBe(
        true,
      );
    });

    it.each<[string, unknown]>([
      ['an extra key', { ...start, more: 1 }],
      ['no extension', without(start, 'extension')],
      ['an extension of the wrong type', { ...start, extension: [] }],
      ['an extra key in the extension', { ...start, extension: { ...EXTENSION, more: 1 } }],
      ['no id', { ...start, extension: without(EXTENSION, 'id') }],
      ['an id off its pattern', { ...start, extension: { ...EXTENSION, id: 'Claude' } }],
      ['an id of one letter', { ...start, extension: { ...EXTENSION, id: 'c' } }],
      ['an id of 33', { ...start, extension: { ...EXTENSION, id: 'c'.repeat(33) } }],
      ['an empty name', { ...start, extension: { ...EXTENSION, name: '' } }],
      ['a name of 41', { ...start, extension: { ...EXTENSION, name: 'n'.repeat(41) } }],
      ['a name not ASCII', { ...start, extension: { ...EXTENSION, name: 'Clаude' } }],
      ['a name with a control', { ...start, extension: { ...EXTENSION, name: 'a\nb' } }],
      ['a version off its pattern', { ...start, extension: { ...EXTENSION, version: '1.0' } }],
      ['a version with a zero first', { ...start, extension: { ...EXTENSION, version: '01.0.0' } }],
      ['an unknown permission', { ...start, extension: { ...EXTENSION, granted: ['storage'] } }],
      [
        'a permission twice',
        { ...start, extension: { ...EXTENSION, granted: ['endpoint', 'endpoint'] } },
      ],
      ['granted not an array', { ...start, extension: { ...EXTENSION, granted: 'endpoint' } }],
      [
        'a background off its pattern',
        { ...start, extension: { ...EXTENSION, background: 'a.mjs' } },
      ],
      [
        'a background with a folder',
        { ...start, extension: { ...EXTENSION, background: 'ext/a.js' } },
      ],
      ['a command off its pattern', { ...start, extension: { ...EXTENSION, commands: ['Open'] } }],
      ['a command twice', { ...start, extension: { ...EXTENSION, commands: ['a', 'a'] } }],
      [
        'nine commands',
        {
          ...start,
          extension: { ...EXTENSION, commands: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'] },
        },
      ],
    ])('refuses %s', (_, value) => {
      expect(isToHost(value)).toBe(false);
    });

    it('takes eight commands', () => {
      const commands = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
      expect(isToHost({ ...start, extension: { ...EXTENSION, commands } })).toBe(true);
    });
  });

  describe('result', () => {
    const ok = { type: 'result', n: 1, ok: true, value: { a: [1, 'b', null] } };
    const failed = { type: 'result', n: 7, ok: false, error: 'permission' };

    it('takes a valid result, either way', () => {
      expect(isToHost(ok)).toBe(true);
      expect(isToHost({ ...ok, value: null })).toBe(true);
      expect(isToHost(failed)).toBe(true);
    });

    it.each([
      'unknown',
      'permission',
      'arguments',
      'failed',
      'timeout',
      'stopped',
      'quota',
      'busy',
    ])('takes the error %s', (error) => {
      expect(isToHost({ ...failed, error })).toBe(true);
    });

    it.each<[string, unknown]>([
      ['an extra key', { ...ok, more: 1 }],
      ['no value', without(ok, 'value')],
      ['n 0', { ...ok, n: 0 }],
      ['n 1.5', { ...ok, n: 1.5 }],
      ['n unsafe', { ...ok, n: Number.MAX_SAFE_INTEGER + 1 }],
      ['n a string', { ...ok, n: '1' }],
      ['ok not a boolean', { ...ok, ok: 1 }],
      ['ok true with an error', { type: 'result', n: 1, ok: true, error: 'failed' }],
      ['ok false with a value', { type: 'result', n: 1, ok: false, value: null }],
      ['an unknown error word', { ...failed, error: 'nope' }],
      ['a value that is not JSON', { ...ok, value: undefined }],
      ['an oversized value', { ...ok, value: OVERSIZED }],
    ])('refuses %s', (_, value) => {
      expect(isToHost(value)).toBe(false);
    });

    it.each<[string, unknown]>([
      ['null', null],
      ['true', true],
      ['a number', 0],
      ['a string', 'site-asked'],
      ['an array', [1, 'two', null, [false]]],
      ['an object', { code: 'stale-ref', more: { left: 0 } }],
    ])('takes a failed result with a detail that is %s', (_, detail) => {
      expect(isToHost({ ...failed, detail })).toBe(true);
    });

    it.each<[string, unknown]>([
      ['an oversized detail', { ...failed, detail: OVERSIZED }],
      ['a detail that is a function', { ...failed, detail: () => 'site-asked' }],
      ['a detail that is undefined', { ...failed, detail: undefined }],
      ['a detail that holds a function', { ...failed, detail: { code: () => 1 } }],
      ['a detail and an extra key', { ...failed, detail: 'site-asked', more: 1 }],
      ['a detail with ok true', { ...ok, detail: 'site-asked' }],
      ['a detail and an unknown error word', { ...failed, error: 'nope', detail: 'gone' }],
      ['a detail without n', without({ ...failed, detail: 'gone' }, 'n')],
    ])('refuses %s', (_, value) => {
      expect(isToHost(value)).toBe(false);
    });

    it('measures a detail with the rest of its message', () => {
      // `type`, `n`, `ok`, `error` and `detail`, keys and values, and the message itself, beside the detail.
      const rest = 8 + 4 + 6 + 1 + 8 + 2 + 8 + 5 + 'permission'.length + 6;
      const fits = 'x'.repeat(HOST_LIMITS.message.units - rest);
      expect(isToHost({ ...failed, detail: fits })).toBe(true);
      expect(isToHost({ ...failed, detail: `${fits}x` })).toBe(false);
      const deep = (levels: number): unknown => (levels === 0 ? null : [deep(levels - 1)]);
      expect(isToHost({ ...failed, detail: deep(HOST_LIMITS.message.depth - 1) })).toBe(true);
      expect(isToHost({ ...failed, detail: deep(HOST_LIMITS.message.depth) })).toBe(false);
    });

    it('reads a detail through no getter', () => {
      const read = vi.fn(() => 'site-asked');
      const message = { ...failed };
      Object.defineProperty(message, 'detail', { get: read, enumerable: true });
      expect(isToHost(message)).toBe(false);
      expect(read).not.toHaveBeenCalled();
    });
  });

  describe('event', () => {
    const event = { type: 'event', e: 3, name: 'commands.command', data: { id: 'open-panel' } };

    it('takes a valid event', () => {
      expect(isToHost(event)).toBe(true);
      expect(isToHost({ ...event, name: 'endpoint.message' })).toBe(true);
    });

    it('takes exactly the names of the table of events', () => {
      for (const name of Object.keys(EVENT_TABLE)) {
        expect(isToHost({ ...event, name })).toBe(true);
      }
      expect(Object.keys(EVENT_TABLE).sort()).toEqual([
        'automation.changed',
        'commands.command',
        'endpoint.connected',
        'endpoint.gone',
        'endpoint.message',
      ]);
    });

    it.each<[string, unknown]>([
      ['an extra key', { ...event, more: 1 }],
      ['no data', without(event, 'data')],
      ['e 0', { ...event, e: 0 }],
      ['e 1.5', { ...event, e: 1.5 }],
      ['an unknown event name', { ...event, name: 'commands.other' }],
      ['an inherited name', { ...event, name: 'toString' }],
      ['an oversized data', { ...event, data: OVERSIZED }],
    ])('refuses %s', (_, value) => {
      expect(isToHost(value)).toBe(false);
    });
  });

  it.each<[string, unknown]>([
    ['null', null],
    ['a string', 'start'],
    ['an array', [{ type: 'start', extension: EXTENSION }]],
    ['an unknown type', { type: 'ready' }],
    ['no type', {}],
  ])('refuses %s', (_, value) => {
    expect(isToHost(value)).toBe(false);
  });
});

describe('the order the host folder loads in', () => {
  // A cycle of value imports through this file (`api-endpoint` -> `ext-protocol` -> `api-table` -> `api-endpoint`)
  // would leave the table without the namespace of whichever module a program imports first.
  it.each([
    ['./api-endpoint'],
    ['./api-automation'],
    ['./api-core'],
    ['./ext-protocol'],
    ['./json-value'],
  ])('keeps every namespace and event when %s is imported first', async (first) => {
    vi.resetModules();
    await import(first);
    const table = await import('./api-table');
    expect(table.operationOf('endpoint', 'send')).not.toBeNull();
    expect(table.operationOf('action', 'setView')).not.toBeNull();
    expect(Object.keys(table.API_TABLE.automation).length).toBeGreaterThan(0);
    expect(Object.keys(table.EVENT_TABLE)).toHaveLength(5);
  });
});

describe('isFromHost', () => {
  describe('ready', () => {
    it('takes ready alone', () => {
      expect(isFromHost({ type: 'ready' })).toBe(true);
      expect(isFromHost({ type: 'ready', more: 1 })).toBe(false);
    });
  });

  describe('call', () => {
    const call = { type: 'call', n: 1, api: 'action', op: 'setView', args: { lines: [] } };

    it('takes a valid call, a name that is no operation too', () => {
      expect(isFromHost(call)).toBe(true);
      expect(isFromHost({ ...call, api: 'nope', op: 'nope' })).toBe(true);
      expect(isFromHost({ ...call, args: null })).toBe(true);
    });

    it.each<[string, unknown]>([
      ['an extra key', { ...call, more: 1 }],
      ['no args', without(call, 'args')],
      ['no n', without(call, 'n')],
      ['n 0', { ...call, n: 0 }],
      ['n 1.5', { ...call, n: 1.5 }],
      ['n negative', { ...call, n: -1 }],
      ['n unsafe', { ...call, n: 2 ** 53 }],
      ['n a string', { ...call, n: '1' }],
      ['an api off its pattern', { ...call, api: 'Action' }],
      ['an api with a dot', { ...call, api: 'action.x' }],
      ['an empty op', { ...call, op: '' }],
      ['an op of 33', { ...call, op: 'o'.repeat(33) }],
      ['an op not a string', { ...call, op: 1 }],
      ['args that are not JSON', { ...call, args: { a: undefined } }],
      ['oversized args', { ...call, args: OVERSIZED }],
      ['args too deep', { ...call, args: JSON.parse('['.repeat(17) + ']'.repeat(17)) as unknown }],
    ])('refuses %s', (_, value) => {
      expect(isFromHost(value)).toBe(false);
    });

    it('takes args at the depth limit', () => {
      const args: unknown = JSON.parse('['.repeat(16) + ']'.repeat(16));
      expect(isFromHost({ ...call, args })).toBe(true);
    });
  });

  describe('done', () => {
    it('takes a valid done', () => {
      expect(isFromHost({ type: 'done', e: 1 })).toBe(true);
    });

    it.each<[string, unknown]>([
      ['an extra key', { type: 'done', e: 1, more: 1 }],
      ['no e', { type: 'done' }],
      ['e 0', { type: 'done', e: 0 }],
      ['e 1.5', { type: 'done', e: 1.5 }],
    ])('refuses %s', (_, value) => {
      expect(isFromHost(value)).toBe(false);
    });
  });

  describe('failed', () => {
    it.each(['script', 'shape', 'size', 'ports', 'rate'])('takes %s', (what) => {
      expect(isFromHost({ type: 'failed', what })).toBe(true);
    });

    it.each<[string, unknown]>([
      ['an unknown word', { type: 'failed', what: 'other' }],
      ['an inherited word', { type: 'failed', what: 'toString' }],
      ['no what', { type: 'failed' }],
      ['an extra key', { type: 'failed', what: 'script', more: 1 }],
    ])('refuses %s', (_, value) => {
      expect(isFromHost(value)).toBe(false);
    });
  });

  it.each<[string, unknown]>([
    ['null', null],
    ['undefined', undefined],
    ['a number', 1],
    ['an array', [{ type: 'ready' }]],
    ['what main sends', { type: 'start', extension: EXTENSION }],
    ['a class instance', Object.assign(Object.create({ x: 1 }) as object, { type: 'ready' })],
    ['a symbol key', { type: 'ready', [Symbol('s')]: 1 }],
  ])('refuses %s', (_, value) => {
    expect(isFromHost(value)).toBe(false);
  });

  it('never runs a getter of a message', () => {
    let ran = false;
    const message = {
      type: 'call',
      n: 1,
      api: 'action',
      op: 'setView',
      get args(): unknown {
        ran = true;
        return null;
      },
    };
    expect(isFromHost(message)).toBe(false);
    const typed = {
      get type(): string {
        ran = true;
        return 'ready';
      },
    };
    expect(isFromHost(typed)).toBe(false);
    expect(ran).toBe(false);
  });
});
