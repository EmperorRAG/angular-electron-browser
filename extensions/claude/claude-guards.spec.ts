import { describe, expect, it } from 'vitest';
import { isToClaude } from './claude-guards';

describe('isToClaude', () => {
  it('takes a call and a cancel', () => {
    expect(isToClaude({ op: 'call', id: 1, tool: 'navigate', args: { tabId: 1 } })).toBe(true);
    expect(isToClaude({ op: 'call', id: 7, tool: 'tabs_context_mcp', args: null })).toBe(true);
    expect(isToClaude({ op: 'call', id: Number.MAX_SAFE_INTEGER, tool: 'x', args: 0 })).toBe(true);
    expect(isToClaude({ op: 'call', id: 2, tool: 'a'.repeat(64), args: {} })).toBe(true);
    expect(isToClaude({ op: 'cancel', id: 3 })).toBe(true);
  });

  it('refuses a key more or a key missing', () => {
    expect(isToClaude({ op: 'call', id: 1, tool: 'navigate', args: {}, more: 1 })).toBe(false);
    expect(isToClaude({ op: 'call', id: 1, tool: 'navigate' })).toBe(false);
    expect(isToClaude({ op: 'cancel', id: 1, tool: 'navigate' })).toBe(false);
    expect(isToClaude({ op: 'cancel' })).toBe(false);
    expect(isToClaude({ id: 1 })).toBe(false);
  });

  it('refuses an id that is not a whole number from 1', () => {
    for (const id of [0, 1.5, -1, Number.MAX_SAFE_INTEGER + 1, '1', Number.NaN, Infinity, null]) {
      expect(isToClaude({ op: 'call', id, tool: 'navigate', args: {} }), String(id)).toBe(false);
      expect(isToClaude({ op: 'cancel', id }), String(id)).toBe(false);
    }
  });

  it('refuses an unknown op, and a call shaped as a cancel', () => {
    expect(isToClaude({ op: 'result', id: 1, tool: 'navigate', args: {} })).toBe(false);
    expect(isToClaude({ op: 'cancel', id: 1, tool: 'navigate', args: {} })).toBe(false);
    expect(isToClaude({ op: 'call', id: 1 })).toBe(false);
  });

  it('refuses a tool of 65 characters, an empty one, or one with a capital or a digit', () => {
    expect(isToClaude({ op: 'call', id: 1, tool: 'a'.repeat(65), args: {} })).toBe(false);
    expect(isToClaude({ op: 'call', id: 1, tool: '', args: {} })).toBe(false);
    expect(isToClaude({ op: 'call', id: 1, tool: 'Navigate', args: {} })).toBe(false);
    expect(isToClaude({ op: 'call', id: 1, tool: 'tool1', args: {} })).toBe(false);
    expect(isToClaude({ op: 'call', id: 1, tool: 7, args: {} })).toBe(false);
  });

  it('refuses __proto__, an inherited key and a symbol key', () => {
    expect(isToClaude(JSON.parse('{"op":"cancel","id":1,"__proto__":{"x":1}}'))).toBe(false);
    expect(isToClaude(JSON.parse('{"op":"call","id":1,"tool":"navigate","__proto__":{}}'))).toBe(
      false,
    );
    const inherited = Object.create({ op: 'cancel' }) as Record<string, unknown>;
    inherited['id'] = 1;
    expect(isToClaude(inherited)).toBe(false);
    const withSymbol = { op: 'cancel', id: 1, [Symbol('x')]: 1 };
    expect(isToClaude(withSymbol)).toBe(false);
  });

  it('refuses what is no object, and never throws', () => {
    for (const value of [null, undefined, 1, 'call', [], [{ op: 'cancel', id: 1 }]]) {
      expect(isToClaude(value)).toBe(false);
    }
    const hostile = new Proxy(
      {},
      {
        ownKeys() {
          throw new Error('no');
        },
      },
    );
    expect(isToClaude(hostile)).toBe(false);
  });
});
