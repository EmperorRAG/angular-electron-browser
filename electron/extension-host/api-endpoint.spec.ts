import { describe, expect, it, vi } from 'vitest';
import {
  ENDPOINT,
  ENDPOINT_EVENTS,
  isEndpointConnected,
  isEndpointEnd,
  isEndpointGone,
  isEndpointMessage,
  isEndpointSend,
} from './api-endpoint';
import { HOST_LIMITS } from './ext-protocol';

// The real `measureJson` is P3's; on this branch it is a stand-in that answers null for everything. This one
// measures plain JSON as A.4 says (strings and keys by UTF-16 units, 8 for any other value, depth and entries
// counted), so that the guards are tested against it. The merge must run this spec again against P3's.
const { measure } = vi.hoisted(() => {
  const measure = (
    value: unknown,
    limits: { units: number; depth: number; entries: number },
  ): number | null => {
    let units = 0;
    let entries = 0;
    const walk = (one: unknown, depth: number): boolean => {
      if (depth > limits.depth) {
        return false;
      }
      if (typeof one === 'string') {
        units += one.length;
      } else if (one === null || typeof one === 'boolean') {
        units += 8;
      } else if (typeof one === 'number') {
        if (!Number.isFinite(one)) {
          return false;
        }
        units += 8;
      } else if (Array.isArray(one)) {
        entries += one.length;
        units += 8;
        if (!one.every((item) => walk(item, depth + 1))) {
          return false;
        }
      } else if (typeof one === 'object' && Object.getPrototypeOf(one) === Object.prototype) {
        const keys = Object.keys(one);
        entries += keys.length;
        units += 8;
        for (const key of keys) {
          units += key.length;
          if (!walk((one as Record<string, unknown>)[key], depth + 1)) {
            return false;
          }
        }
      } else {
        return false;
      }
      return units <= limits.units && entries <= limits.entries;
    };
    return walk(value, 1) ? units : null;
  };
  return { measure };
});
// The stand-in replaces only the lead commit's, which answers null even for `null` itself: once P3's real
// `measureJson` is on the branch, this spec runs against it unchanged.
vi.mock('./json-value', async (importOriginal) => {
  const real = await importOriginal<typeof import('./json-value')>();
  const standIn = real.measureJson(null, { units: 8, depth: 1, entries: 1 }) === null;
  return { ...real, measureJson: standIn ? measure : real.measureJson };
});

let deep: unknown = 1;
for (let i = 0; i < HOST_LIMITS.message.depth + 1; i += 1) {
  deep = [deep];
}
const NOT_JSON: readonly unknown[] = [undefined, Number.NaN, () => 1, new Date(0), new Map(), deep];
const NOT_CLIENT: readonly unknown[] = ['', 'c'.repeat(17), 'c 1', 'c/1', 'c\u00e9', 1, null];

function without(value: Record<string, unknown>, key: string): Record<string, unknown> {
  const copy = { ...value };
  delete copy[key];
  return copy;
}

/** Each guard takes its good value, and refuses it with a key more, each key missing, or each bad value. */
const TABLE = [
  {
    name: 'send',
    guard: isEndpointSend,
    good: [
      { client: 'c1', data: { x: [1, 'two', null, true] } },
      { client: 'A-b_9', data: null },
      { client: 'c'.repeat(16), data: 'text' },
    ],
    bad: { client: NOT_CLIENT, data: NOT_JSON },
  },
  {
    name: 'end',
    guard: isEndpointEnd,
    good: [{ client: 'c1' }],
    bad: { client: NOT_CLIENT },
  },
  {
    name: 'endpoint.connected',
    guard: isEndpointConnected,
    good: [
      { client: 'c1', name: 'Claude Code', version: '2.1.0+b-1', session: 'abc.1_2-3' },
      { client: 'c1', name: 'a'.repeat(64), version: '', session: 's'.repeat(32) },
      { client: 'c1', name: ' ._-', version: 'v'.repeat(32), session: 's' },
    ],
    bad: {
      client: NOT_CLIENT,
      name: ['', 'a'.repeat(65), 'Cl\u0430ude', 'a\u202eb', 'a\tb', 'a/b', 1],
      version: ['v'.repeat(33), '1 0', '1_0', 1, null],
      session: ['', 's'.repeat(33), 's s', 's/s', 1],
    },
  },
  {
    name: 'endpoint.message',
    guard: isEndpointMessage,
    good: [
      { client: 'c1', data: { deep: [[['x']]] } },
      { client: 'c1', data: 0 },
    ],
    bad: { client: NOT_CLIENT, data: NOT_JSON },
  },
  {
    name: 'endpoint.gone',
    guard: isEndpointGone,
    good: [{ client: 'c1' }],
    bad: { client: NOT_CLIENT },
  },
] as const;

describe("the endpoint's guards", () => {
  for (const row of TABLE) {
    describe(row.name, () => {
      const guard = row.guard as (value: unknown) => boolean;
      const good = row.good as readonly Record<string, unknown>[];
      const bad = row.bad as Readonly<Record<string, readonly unknown[]>>;

      it('takes its shape', () => {
        for (const value of good) {
          expect(guard(value), JSON.stringify(value)).toBe(true);
        }
      });

      it('refuses a key more and a key missing', () => {
        const base = good[0] ?? {};
        expect(guard({ ...base, more: 1 })).toBe(false);
        for (const key of Object.keys(base)) {
          expect(guard(without(base, key)), key).toBe(false);
        }
      });

      it('refuses each bad value', () => {
        const base = good[0] ?? {};
        for (const [key, values] of Object.entries(bad)) {
          for (const value of values) {
            expect(guard({ ...base, [key]: value }), `${key} ${String(value)}`).toBe(false);
          }
        }
      });

      it('refuses what is not a plain object', () => {
        const base = good[0] ?? {};
        expect(guard(null)).toBe(false);
        expect(guard('x')).toBe(false);
        expect(guard([base])).toBe(false);
        expect(guard(Object.assign(Object.create({ inherited: 1 }) as object, base))).toBe(false);
        expect(guard(JSON.parse(`{"__proto__":1,${JSON.stringify(base).slice(1)}`))).toBe(false);
      });
    });
  }

  it('measures data against the host message limits', () => {
    expect(isEndpointSend({ client: 'c1', data: 'x'.repeat(HOST_LIMITS.message.units) })).toBe(
      true,
    );
    expect(isEndpointSend({ client: 'c1', data: 'x'.repeat(HOST_LIMITS.message.units + 1) })).toBe(
      false,
    );
    expect(
      isEndpointMessage({ client: 'c1', data: 'x'.repeat(HOST_LIMITS.message.units + 1) }),
    ).toBe(false);
  });

  it('are the ones of the API table', () => {
    expect(ENDPOINT.send).toEqual({ permission: 'endpoint', args: isEndpointSend, ms: 5_000 });
    expect(ENDPOINT.end).toEqual({ permission: 'endpoint', args: isEndpointEnd, ms: 1_000 });
    expect(ENDPOINT_EVENTS['endpoint.connected'].data).toBe(isEndpointConnected);
    expect(ENDPOINT_EVENTS['endpoint.message'].data).toBe(isEndpointMessage);
    expect(ENDPOINT_EVENTS['endpoint.gone'].data).toBe(isEndpointGone);
  });
});
