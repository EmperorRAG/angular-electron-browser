import { describe, expect, it } from 'vitest';
import { AUTOMATION_LIMITS as SERVICE_LIMITS } from '../main/automation/automation';
import {
  AUTOMATION,
  AUTOMATION_EVENTS,
  AUTOMATION_LIMITS,
  GUARD_LIMITS,
  isAt,
  isTarget,
} from './api-automation';

const TAB = { tab: 'tab-1' };
const WINDOW = { window: 'w_1' };

/** The smallest valid argument of each operation. */
const SMALLEST: Readonly<Record<keyof typeof AUTOMATION, Readonly<Record<string, unknown>>>> = {
  targets: {},
  // `{}` passes too (the person's own new tab): `url` is kept here so that its type is tried with the rest.
  open: { url: 'https://example.com/' },
  close: { tab: 'a' },
  release: { tab: 'a' },
  navigate: { tab: 'a', step: 'back' },
  capture: { target: TAB, fit: { maxEdge: 200, maxTokens: 100 }, format: 'jpeg' },
  pointer: { target: TAB, action: 'click', at: { x: 0, y: 0 } },
  keys: { target: TAB, chords: ['a'] },
  text: { target: TAB, text: 'a' },
  scroll: { target: TAB, at: { x: 0, y: 0 }, dx: 0, dy: 0 },
  reveal: { target: TAB, ref: 'ref_1' },
  tree: { target: TAB, filter: 'all', depth: 1, maxChars: 1_000 },
  pageText: { tab: 'a', maxChars: 1_000 },
  setValue: { target: TAB, ref: 'ref_1', value: '' },
  evaluate: { tab: 'a', code: '1', timeoutMs: 1 },
  console: { target: TAB, clear: false },
  requests: { tab: 'a', clear: false },
  dialog: { tab: 'a' },
  menu: { target: TAB },
  command: { window: 'w', id: 'find.open' },
  resize: { window: 'w', width: 480, height: 360 },
};

function passes(op: keyof typeof AUTOMATION, value: unknown): boolean {
  return AUTOMATION[op].args(value);
}

function without(value: Readonly<Record<string, unknown>>, key: string): Record<string, unknown> {
  const copy = { ...value };
  delete copy[key];
  return copy;
}

describe('the automation table', () => {
  it('holds exactly the 21 operations, each with its permission and time limit', () => {
    const rows = Object.fromEntries(
      Object.entries(AUTOMATION).map(([op, spec]) => [op, [spec.permission, spec.ms]]),
    );
    expect(rows).toEqual({
      targets: ['automation', 1_000],
      open: ['automation', 30_000],
      close: ['automation', 5_000],
      release: ['automation', 5_000],
      navigate: ['automation', 35_000],
      capture: ['automation', 10_000],
      pointer: ['automation', 10_000],
      keys: ['automation', 10_000],
      text: ['automation', 10_000],
      scroll: ['automation', 5_000],
      reveal: ['automation', 5_000],
      tree: ['automation', 15_000],
      pageText: ['automation', 10_000],
      setValue: ['automation', 5_000],
      evaluate: ['automation', 30_000],
      console: ['automation', 1_000],
      requests: ['automation', 1_000],
      dialog: ['automation', 5_000],
      menu: ['automation', 5_000],
      command: ['interface', 5_000],
      resize: ['automation', 5_000],
    });
  });

  it("holds the host's numbers equal to the service's limits", () => {
    expect(AUTOMATION_LIMITS).toBe(SERVICE_LIMITS);
    expect(AUTOMATION_LIMITS).toEqual({
      url: 2_048,
      text: 10_000,
      code: 20_000,
      result: 50_000,
      chords: 50,
      chord: 40,
      treeDepth: 100,
      treeNodes: 50_000,
      treeChars: 50_000,
      pageText: 60_000,
      refs: 10_000,
      logEntries: 500,
      logEntry: 2_000,
      edge: [200, 2_576],
      tokens: [100, 4_784],
      dragSteps: 50,
      coordinate: 16_384,
      callsOpen: 4,
      capturesPerSecond: 2,
      window: { min: { width: 480, height: 360 }, max: { width: 3_840, height: 2_160 } },
      menuMs: 30_000,
      windowIdleMs: 300_000,
    });
    expect(GUARD_LIMITS.treeChars[1]).toBe(AUTOMATION_LIMITS.treeChars);
    expect(GUARD_LIMITS.pageTextChars[1]).toBe(AUTOMATION_LIMITS.pageText);
  });

  it('takes `{}` alone as the data of automation.changed', () => {
    const spec = AUTOMATION_EVENTS['automation.changed'];
    expect(spec.permission).toBe('automation');
    expect(spec.data({})).toBe(true);
    expect(spec.data({ a: 1 })).toBe(false);
    expect(spec.data([])).toBe(false);
    expect(spec.data(null)).toBe(false);
    expect(spec.data(Object.create({ inherited: 1 }) as unknown)).toBe(false);
  });
});

describe('each guard', () => {
  const ops = Object.keys(SMALLEST) as (keyof typeof AUTOMATION)[];

  it.each(ops)('%s accepts its smallest valid argument', (op) => {
    expect(passes(op, SMALLEST[op])).toBe(true);
  });

  it.each(ops)('%s refuses an extra key', (op) => {
    expect(passes(op, { ...SMALLEST[op], extra: 1 })).toBe(false);
  });

  it.each(ops.filter((op) => Object.keys(SMALLEST[op]).length > 0))(
    '%s refuses a missing key',
    (op) => {
      for (const key of Object.keys(SMALLEST[op])) {
        if (op === 'navigate' && key === 'step') {
          continue; // exactly one of url and step: tried below
        }
        if (op === 'open' && key === 'url') {
          continue; // open without an address: tried below
        }
        expect(passes(op, without(SMALLEST[op], key))).toBe(false);
      }
    },
  );

  it.each(ops)('%s refuses an array, null, a string and an object that is not plain', (op) => {
    expect(passes(op, [])).toBe(false);
    expect(passes(op, [SMALLEST[op]])).toBe(false);
    expect(passes(op, null)).toBe(false);
    expect(passes(op, 'x')).toBe(false);
    const proto = Object.create({ inherited: true }) as Record<string, unknown>;
    Object.assign(proto, SMALLEST[op]);
    expect(passes(op, proto)).toBe(false);
  });

  it.each(ops.filter((op) => Object.keys(SMALLEST[op]).length > 0))(
    '%s refuses a wrong type for each key',
    (op) => {
      for (const key of Object.keys(SMALLEST[op])) {
        const value = SMALLEST[op][key];
        const wrong = typeof value === 'string' ? 12 : typeof value === 'number' ? '12' : 'x';
        if (op === 'setValue' && key === 'value') {
          expect(passes(op, { ...SMALLEST[op], value: { a: 1 } })).toBe(false);
          continue;
        }
        expect(passes(op, { ...SMALLEST[op], [key]: wrong })).toBe(false);
      }
    },
  );

  it('refuses a getter and a symbol key', () => {
    const getter = {};
    Object.defineProperty(getter, 'tab', { get: () => 'a', enumerable: true });
    expect(passes('close', getter)).toBe(false);
    expect(passes('close', { tab: 'a', [Symbol('x')]: 1 })).toBe(false);
  });

  it('reads a target as a tab or a window, exactly one key', () => {
    expect(isTarget({ tab: 'a' })).toBe(true);
    expect(isTarget({ window: 'a' })).toBe(true);
    expect(isTarget({ tab: 'a', window: 'b' })).toBe(false);
    expect(isTarget({})).toBe(false);
    expect(isTarget({ tab: '' })).toBe(false);
    expect(isTarget({ tab: 'a'.repeat(64) })).toBe(true);
    expect(isTarget({ tab: 'a'.repeat(65) })).toBe(false);
    expect(isTarget({ tab: 'a b' })).toBe(false);
  });

  it('reads a point from 0 to the coordinate limit, or a reference', () => {
    expect(isAt({ x: 0, y: 16_384 })).toBe(true);
    expect(isAt({ x: -1, y: 0 })).toBe(false);
    expect(isAt({ x: 16_385, y: 0 })).toBe(false);
    expect(isAt({ x: Number.NaN, y: 0 })).toBe(false);
    expect(isAt({ x: Number.POSITIVE_INFINITY, y: 0 })).toBe(false);
    expect(isAt({ ref: 'ref_1' })).toBe(true);
    expect(isAt({ ref: 'ref_999999' })).toBe(true);
    expect(isAt({ ref: 'ref_1000000' })).toBe(false);
    expect(isAt({ ref: 'ref_0' })).toBe(false);
    expect(isAt({ ref: 'ref_01' })).toBe(false);
    expect(isAt({ x: 1, y: 1, ref: 'ref_1' })).toBe(false);
  });
});

describe('each bound, by one', () => {
  const at = (n: number): string => 'a'.repeat(n);

  it('open: a url, when there is one, of 1 to 2,048 characters without a control character; window and background', () => {
    expect(passes('open', { url: at(2_048) })).toBe(true);
    expect(passes('open', { url: at(2_049) })).toBe(false);
    expect(passes('open', { url: '' })).toBe(false);
    expect(passes('open', { url: 3 })).toBe(false);
    expect(passes('open', { url: null })).toBe(false);
    expect(passes('open', { url: undefined })).toBe(false);
    expect(passes('open', { url: 'https://a/\n' })).toBe(false);
    expect(passes('open', { url: 'https://a/', window: 'w', background: true })).toBe(true);
    expect(passes('open', { url: 'https://a/', background: 'yes' })).toBe(false);
    // Without an address: the person's own new tab, in a window and in the background as with one.
    expect(passes('open', {})).toBe(true);
    expect(passes('open', { window: 'w', background: true })).toBe(true);
    expect(passes('open', { window: 'w/1' })).toBe(false);
    expect(passes('open', { background: 1 })).toBe(false);
    expect(passes('open', { href: 'https://a/' })).toBe(false);
  });

  it('navigate: exactly one of url and step', () => {
    expect(passes('navigate', { tab: 'a', url: 'https://a/' })).toBe(true);
    expect(passes('navigate', { tab: 'a', step: 'reload' })).toBe(true);
    expect(passes('navigate', { tab: 'a', step: 'forward' })).toBe(true);
    expect(passes('navigate', { tab: 'a', url: 'https://a/', step: 'back' })).toBe(false);
    expect(passes('navigate', { tab: 'a' })).toBe(false);
    expect(passes('navigate', { tab: 'a', step: 'up' })).toBe(false);
  });

  it('capture: the fit, the region, the format and the quality', () => {
    const base = SMALLEST.capture;
    expect(passes('capture', { ...base, fit: { maxEdge: 199, maxTokens: 100 } })).toBe(false);
    expect(passes('capture', { ...base, fit: { maxEdge: 2_576, maxTokens: 4_784 } })).toBe(true);
    expect(passes('capture', { ...base, fit: { maxEdge: 2_577, maxTokens: 100 } })).toBe(false);
    expect(passes('capture', { ...base, fit: { maxEdge: 200, maxTokens: 99 } })).toBe(false);
    expect(passes('capture', { ...base, fit: { maxEdge: 200, maxTokens: 4_785 } })).toBe(false);
    expect(passes('capture', { ...base, fit: { maxEdge: 200.5, maxTokens: 100 } })).toBe(false);
    expect(passes('capture', { ...base, format: 'png' })).toBe(true);
    expect(passes('capture', { ...base, format: 'gif' })).toBe(false);
    expect(passes('capture', { ...base, quality: 1 })).toBe(true);
    expect(passes('capture', { ...base, quality: 100 })).toBe(true);
    expect(passes('capture', { ...base, quality: 0 })).toBe(false);
    expect(passes('capture', { ...base, quality: 101 })).toBe(false);
    expect(passes('capture', { ...base, quality: 50.5 })).toBe(false);
    const region = { x: 0, y: 0, width: 1, height: 1 };
    expect(passes('capture', { ...base, region })).toBe(true);
    expect(passes('capture', { ...base, region: { ...region, width: 0 } })).toBe(false);
    expect(passes('capture', { ...base, region: { ...region, x: -1 } })).toBe(false);
    expect(passes('capture', { ...base, region: { ...region, height: 16_385 } })).toBe(false);
    expect(passes('capture', { ...base, region: { ...region, extra: 1 } })).toBe(false);
  });

  it('pointer: from exactly with drag, buttons, clicks and modifiers', () => {
    const base = SMALLEST.pointer;
    expect(passes('pointer', { ...base, action: 'drag' })).toBe(false);
    expect(passes('pointer', { ...base, action: 'drag', from: { x: 1, y: 1 } })).toBe(true);
    expect(passes('pointer', { ...base, from: { x: 1, y: 1 } })).toBe(false);
    expect(passes('pointer', { ...base, button: 'middle', clicks: 3 })).toBe(true);
    expect(passes('pointer', { ...base, clicks: 4 })).toBe(false);
    expect(passes('pointer', { ...base, clicks: 0 })).toBe(false);
    expect(passes('pointer', { ...base, button: 'back' })).toBe(false);
    expect(passes('pointer', { ...base, modifiers: ['shift', 'control', 'alt', 'meta'] })).toBe(
      true,
    );
    expect(passes('pointer', { ...base, modifiers: ['shift', 'shift'] })).toBe(false);
    expect(passes('pointer', { ...base, modifiers: ['hyper'] })).toBe(false);
    expect(passes('pointer', { ...base, action: 'tap' })).toBe(false);
  });

  it('keys: 1 to 50 chords of 1 to 40 characters', () => {
    const target = TAB;
    expect(passes('keys', { target, chords: Array.from({ length: 50 }, () => 'a') })).toBe(true);
    expect(passes('keys', { target, chords: Array.from({ length: 51 }, () => 'a') })).toBe(false);
    expect(passes('keys', { target, chords: [] })).toBe(false);
    expect(passes('keys', { target, chords: [at(40)] })).toBe(true);
    expect(passes('keys', { target, chords: [at(41)] })).toBe(false);
    expect(passes('keys', { target, chords: [''] })).toBe(false);
    expect(passes('keys', { target, chords: ['\u0007'] })).toBe(false);
  });

  it('text: 1 to 10,000 characters, a line break and a tab allowed, no other control', () => {
    expect(passes('text', { target: TAB, text: at(10_000) })).toBe(true);
    expect(passes('text', { target: TAB, text: at(10_001) })).toBe(false);
    expect(passes('text', { target: TAB, text: '' })).toBe(false);
    expect(passes('text', { target: TAB, text: 'a\nb\tc' })).toBe(true);
    expect(passes('text', { target: TAB, text: 'a\u0000' })).toBe(false);
    expect(passes('text', { target: TAB, text: 'a\r' })).toBe(false);
    expect(passes('text', { target: TAB, text: 'a\u0085' })).toBe(false);
  });

  it('scroll: dx and dy finite, at most 16,384 either way', () => {
    const base = SMALLEST.scroll;
    expect(passes('scroll', { ...base, dx: -16_384, dy: 16_384 })).toBe(true);
    expect(passes('scroll', { ...base, dx: -16_385 })).toBe(false);
    expect(passes('scroll', { ...base, dy: 16_385 })).toBe(false);
    expect(passes('scroll', { ...base, dy: Number.NaN })).toBe(false);
  });

  it('tree: filter, depth 1 to 100, maxChars 1,000 to 50,000, from a reference', () => {
    const base = SMALLEST.tree;
    expect(passes('tree', { ...base, filter: 'interactive', depth: 100, maxChars: 50_000 })).toBe(
      true,
    );
    expect(passes('tree', { ...base, depth: 0 })).toBe(false);
    expect(passes('tree', { ...base, depth: 101 })).toBe(false);
    expect(passes('tree', { ...base, maxChars: 999 })).toBe(false);
    expect(passes('tree', { ...base, maxChars: 50_001 })).toBe(false);
    expect(passes('tree', { ...base, filter: 'some' })).toBe(false);
    expect(passes('tree', { ...base, from: 'ref_2' })).toBe(true);
    expect(passes('tree', { ...base, from: 'two' })).toBe(false);
  });

  it('pageText: maxChars 1,000 to 60,000, a tab alone', () => {
    expect(passes('pageText', { tab: 'a', maxChars: 60_000 })).toBe(true);
    expect(passes('pageText', { tab: 'a', maxChars: 60_001 })).toBe(false);
    expect(passes('pageText', { tab: 'a', maxChars: 999 })).toBe(false);
    expect(passes('pageText', { target: TAB, maxChars: 1_000 })).toBe(false);
  });

  it('setValue: a string of at most 10,000, a finite number or a boolean', () => {
    const base = SMALLEST.setValue;
    expect(passes('setValue', { ...base, value: at(10_000) })).toBe(true);
    expect(passes('setValue', { ...base, value: at(10_001) })).toBe(false);
    expect(passes('setValue', { ...base, value: 3.5 })).toBe(true);
    expect(passes('setValue', { ...base, value: Number.POSITIVE_INFINITY })).toBe(false);
    expect(passes('setValue', { ...base, value: true })).toBe(true);
    expect(passes('setValue', { ...base, value: null })).toBe(false);
  });

  it('evaluate: code 1 to 20,000, timeoutMs 1 to 30,000, a tab alone', () => {
    const base = SMALLEST.evaluate;
    expect(passes('evaluate', { ...base, code: at(20_000), timeoutMs: 30_000 })).toBe(true);
    expect(passes('evaluate', { ...base, code: at(20_001) })).toBe(false);
    expect(passes('evaluate', { ...base, code: '' })).toBe(false);
    expect(passes('evaluate', { ...base, code: 'a;\n\tb' })).toBe(true);
    expect(passes('evaluate', { ...base, timeoutMs: 0 })).toBe(false);
    expect(passes('evaluate', { ...base, timeoutMs: 30_001 })).toBe(false);
    expect(passes('evaluate', { tab: undefined, target: TAB, code: '1', timeoutMs: 1 })).toBe(
      false,
    );
  });

  it('console and requests: a target or a tab, and clear', () => {
    expect(passes('console', { target: WINDOW, clear: true })).toBe(true);
    expect(passes('requests', { tab: 'a', clear: true })).toBe(true);
    expect(passes('console', { target: TAB, tab: 'a', clear: true })).toBe(false);
    expect(passes('console', { target: TAB, clear: 'yes' })).toBe(false);
  });

  it('dialog: a tab alone, no answer (AM-2)', () => {
    expect(passes('dialog', { tab: 'a', answer: { accept: true } })).toBe(false);
  });

  it('menu: at or choose, never both; choose 0 to 50', () => {
    expect(passes('menu', { target: TAB, at: { x: 1, y: 1 } })).toBe(true);
    expect(passes('menu', { target: TAB, choose: 0 })).toBe(true);
    expect(passes('menu', { target: TAB, choose: 50 })).toBe(true);
    expect(passes('menu', { target: TAB, choose: 51 })).toBe(false);
    expect(passes('menu', { target: TAB, choose: -1 })).toBe(false);
    expect(passes('menu', { target: TAB, at: { x: 1, y: 1 }, choose: 1 })).toBe(false);
  });

  it("command: an id of the command table's form", () => {
    expect(passes('command', { window: 'w', id: 'tab.new' })).toBe(true);
    expect(passes('command', { window: 'w', id: 'tab' })).toBe(false);
    expect(passes('command', { window: 'w', id: 'Tab.new' })).toBe(false);
    expect(passes('command', { window: 'w', id: `a${'b'.repeat(23)}.c` })).toBe(true);
    expect(passes('command', { window: 'w', id: `a${'b'.repeat(24)}.c` })).toBe(false);
  });

  it('resize: width 480 to 3,840 and height 360 to 2,160, integers', () => {
    expect(passes('resize', { window: 'w', width: 3_840, height: 2_160 })).toBe(true);
    expect(passes('resize', { window: 'w', width: 479, height: 360 })).toBe(false);
    expect(passes('resize', { window: 'w', width: 3_841, height: 360 })).toBe(false);
    expect(passes('resize', { window: 'w', width: 480, height: 359 })).toBe(false);
    expect(passes('resize', { window: 'w', width: 480, height: 2_161 })).toBe(false);
    expect(passes('resize', { window: 'w', width: 480.5, height: 360 })).toBe(false);
  });
});
