import { describe, expect, it } from 'vitest';

import { PAGE_LIMITS } from '../../page-script/page-shapes';
import { readApplied, readCollected, readProbe, readRestored } from './page-answers';

/** Values a structured clone can bring back that are no shape of ours (spike 3). */
const STRANGERS: readonly unknown[] = [
  undefined,
  null,
  0,
  -1,
  1.5,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  10n,
  '',
  'text',
  true,
  [],
  {},
  new Date(0),
  new Map([['units', []]]),
  new Set([1]),
  new Uint8Array([1]),
  /x/,
  new Error('e'),
  new String('s'),
];

const unit = (id: number, ...parts: (string | number)[]) => ({ id, parts });
const collected = (units: unknown, done = false, partial = false) => ({ units, done, partial });

describe('readProbe', () => {
  it('takes a probe and rebuilds it', () => {
    const answer = { fresh: true, lang: 'de-DE', sample: 'Hallo Welt' };
    const probe = readProbe(answer);
    expect(probe).toEqual(answer);
    expect(probe).not.toBe(answer);
    expect(readProbe({ sample: '', lang: '', fresh: false })).toEqual({
      fresh: false,
      lang: '',
      sample: '',
    });
  });

  it('takes a null-prototype object, as a clone may bring one', () => {
    const answer = Object.assign(Object.create(null) as object, {
      fresh: true,
      lang: 'de',
      sample: 's',
    });
    expect(readProbe(answer)).toEqual({ fresh: true, lang: 'de', sample: 's' });
  });

  it('refuses what is not a probe', () => {
    for (const value of STRANGERS) {
      expect(readProbe(value), String(value)).toBeNull();
    }
    expect(readProbe([true, 'de', 'x'])).toBeNull();
  });

  it('refuses wrong types', () => {
    expect(readProbe({ fresh: 'true', lang: 'de', sample: '' })).toBeNull();
    expect(readProbe({ fresh: 1, lang: 'de', sample: '' })).toBeNull();
    expect(readProbe({ fresh: true, lang: null, sample: '' })).toBeNull();
    expect(readProbe({ fresh: true, lang: ['de'], sample: '' })).toBeNull();
    expect(readProbe({ fresh: true, lang: 'de', sample: 5 })).toBeNull();
    expect(readProbe({ fresh: true, lang: 'de', sample: new String('s') })).toBeNull();
  });

  it('refuses extra and missing keys', () => {
    expect(readProbe({ fresh: true, lang: 'de', sample: '', extra: 1 })).toBeNull();
    expect(readProbe({ fresh: true, lang: 'de' })).toBeNull();
    expect(readProbe({ fresh: true, lang: 'de', sample: '', [Symbol('x')]: 1 })).toBeNull();
    const hidden = { fresh: true, lang: 'de', sample: '' };
    Object.defineProperty(hidden, 'more', { value: 1, enumerable: false });
    expect(readProbe(hidden)).toBeNull();
  });

  it('refuses an object of another kind, and a key that is inherited', () => {
    expect(readProbe(Object.create({ fresh: true, lang: 'de', sample: '' }))).toBeNull();
    const withPrototype = Object.assign(Object.create({ inherited: 1 }) as object, {
      fresh: true,
      lang: 'de',
      sample: '',
    });
    expect(readProbe(withPrototype)).toBeNull();
  });

  it('runs no getter', () => {
    let ran = false;
    const answer = {
      fresh: true,
      sample: '',
      get lang() {
        ran = true;
        return 'de';
      },
    };
    expect(readProbe(answer)).toBeNull();
    expect(ran).toBe(false);
  });

  it('holds the language and the sample to their lengths', () => {
    const lang = 'x'.repeat(PAGE_LIMITS.langLength);
    const sample = 'y'.repeat(PAGE_LIMITS.sampleLength);
    expect(readProbe({ fresh: true, lang, sample })).toEqual({ fresh: true, lang, sample });
    expect(readProbe({ fresh: true, lang: `${lang}x`, sample })).toBeNull();
    expect(readProbe({ fresh: true, lang, sample: `${sample}y` })).toBeNull();
    expect(readProbe({ fresh: true, lang, sample: 'y'.repeat(50 * 1024 * 1024) })).toBeNull();
  });
});

describe('readCollected', () => {
  it('takes units of texts and inline elements, and rebuilds them', () => {
    const answer = collected(
      [
        unit(0, 'Hallo Welt'),
        unit(1, 'Das ist ', 1, 'ein', -1, ' Haus'),
        unit(7, 1, 2, 'x', -2, -1),
      ],
      true,
      false,
    );
    const read = readCollected(answer);
    expect(read).toEqual(answer);
    expect(read).not.toBe(answer);
    expect(read?.units[0]).not.toBe(answer.units[0]);
    expect(read?.units[0]?.parts).not.toBe(answer.units[0]?.parts);
  });

  it('takes an empty call, and every pair of flags', () => {
    for (const done of [true, false]) {
      for (const partial of [true, false]) {
        expect(readCollected(collected([], done, partial))).toEqual(collected([], done, partial));
      }
    }
  });

  it('refuses what is not a collection', () => {
    for (const value of STRANGERS) {
      expect(readCollected(value), String(value)).toBeNull();
    }
  });

  it('refuses wrong types and keys at the top', () => {
    expect(readCollected({ units: [], done: 'true', partial: false })).toBeNull();
    expect(readCollected({ units: [], done: true, partial: 0 })).toBeNull();
    expect(readCollected({ units: {}, done: true, partial: false })).toBeNull();
    expect(readCollected({ units: new Set(), done: true, partial: false })).toBeNull();
    expect(readCollected({ units: { length: 0 }, done: true, partial: false })).toBeNull();
    expect(readCollected({ units: [], done: true })).toBeNull();
    expect(readCollected({ units: [], done: true, partial: false, more: [] })).toBeNull();
  });

  it('refuses a unit of the wrong shape', () => {
    for (const bad of [
      null,
      'unit',
      [0, ['x']],
      { id: 0 },
      { parts: ['x'] },
      { id: 0, parts: ['x'], extra: true },
      { id: '0', parts: ['x'] },
      { id: 0, parts: 'x' },
      { id: 0, parts: { 0: 'x', length: 1 } },
    ]) {
      expect(readCollected(collected([bad])), JSON.stringify(bad)).toBeNull();
    }
  });

  it('takes an id only as a safe integer that is not negative', () => {
    expect(readCollected(collected([unit(Number.MAX_SAFE_INTEGER, 'x')]))).not.toBeNull();
    for (const id of [
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
      2 ** 64,
    ]) {
      expect(readCollected(collected([unit(id, 'x')])), String(id)).toBeNull();
    }
    expect(readCollected(collected([{ id: 1n, parts: ['x'] }]))).toBeNull();
  });

  it('refuses an id twice in one answer', () => {
    expect(readCollected(collected([unit(3, 'a'), unit(4, 'b'), unit(3, 'c')]))).toBeNull();
  });

  it('takes an element only as a non-zero integer within the limit of a unit', () => {
    const max = PAGE_LIMITS.elementsAUnit;
    expect(readCollected(collected([unit(0, max, 'x', -max)]))).not.toBeNull();
    for (const element of [0, -0, max + 1, -(max + 1), 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(readCollected(collected([unit(0, element, 'x')])), String(element)).toBeNull();
    }
  });

  it('refuses a part that is neither a text nor an element', () => {
    for (const part of [null, undefined, true, ['x'], { text: 'x' }, new String('x'), 1n]) {
      expect(readCollected(collected([{ id: 0, parts: [part] }])), String(part)).toBeNull();
    }
  });

  it('refuses a hole in a list', () => {
    expect(readCollected(collected([{ id: 0, parts: ['a', , 'b'] }]))).toBeNull();
    expect(readCollected(collected([unit(0, 'a'), , unit(2, 'b')]))).toBeNull();
  });

  it('holds a unit to its number of texts', () => {
    const texts = Array.from({ length: PAGE_LIMITS.textsAUnit }, () => 'x');
    expect(readCollected(collected([unit(0, ...texts)]))).not.toBeNull();
    expect(readCollected(collected([unit(0, ...texts, 'x')]))).toBeNull();
  });

  it('holds a unit to its number of parts, however they repeat', () => {
    const elements = Array.from({ length: 2 * PAGE_LIMITS.elementsAUnit }, (_, i) =>
      i % 2 === 0 ? 1 : -1,
    );
    const texts = Array.from({ length: PAGE_LIMITS.textsAUnit }, () => 'x');
    expect(readCollected(collected([unit(0, ...elements, ...texts)]))).not.toBeNull();
    expect(readCollected(collected([unit(0, ...elements, 1, ...texts)]))).toBeNull();
    expect(
      readCollected(collected([{ id: 0, parts: new Array<number>(1_000_000).fill(1) }])),
    ).toBeNull();
  });

  it('holds a unit to its characters, one text or several', () => {
    const all = 'x'.repeat(PAGE_LIMITS.charsAUnit);
    expect(readCollected(collected([unit(0, all)]))).not.toBeNull();
    expect(readCollected(collected([unit(0, `${all}x`)]))).toBeNull();
    const half = 'x'.repeat(PAGE_LIMITS.charsAUnit / 2);
    expect(readCollected(collected([unit(0, half, 1, half, -1)]))).not.toBeNull();
    expect(readCollected(collected([unit(0, half, 1, half, -1, 'x')]))).toBeNull();
    expect(readCollected(collected([unit(0, 'x'.repeat(50 * 1024 * 1024))]))).toBeNull();
  });

  it('holds a call to its number of units', () => {
    const units = Array.from({ length: PAGE_LIMITS.unitsACall }, (_, id) => unit(id, 'x'));
    expect(readCollected(collected(units))).not.toBeNull();
    expect(readCollected(collected([...units, unit(PAGE_LIMITS.unitsACall, 'x')]))).toBeNull();
    expect(readCollected(collected(new Array<number>(1_000_000).fill(0)))).toBeNull();
  });

  it('holds a call to its characters', () => {
    const per = PAGE_LIMITS.charsACall / 8;
    const units = Array.from({ length: 8 }, (_, id) => unit(id, 'x'.repeat(per)));
    expect(readCollected(collected(units))).not.toBeNull();
    expect(readCollected(collected([...units, unit(8, 'x')]))).toBeNull();
  });
});

describe('readApplied', () => {
  it('takes counts within what was sent', () => {
    expect(readApplied({ written: 3, lost: 1 }, 4)).toEqual({ written: 3, lost: 1 });
    expect(readApplied({ written: 0, lost: 0 }, 0)).toEqual({ written: 0, lost: 0 });
    expect(readApplied({ lost: 2, written: 0 }, 5)).toEqual({ written: 0, lost: 2 });
  });

  it('refuses counts past what was sent', () => {
    expect(readApplied({ written: 5, lost: 0 }, 4)).toBeNull();
    expect(readApplied({ written: 0, lost: 5 }, 4)).toBeNull();
    expect(readApplied({ written: 3, lost: 2 }, 4)).toBeNull();
    expect(
      readApplied({ written: Number.MAX_SAFE_INTEGER, lost: Number.MAX_SAFE_INTEGER }, 4),
    ).toBeNull();
  });

  it('refuses counts that are not counts', () => {
    for (const count of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '1', null, 1n, true]) {
      expect(readApplied({ written: count, lost: 0 }, 4), String(count)).toBeNull();
      expect(readApplied({ written: 0, lost: count }, 4), String(count)).toBeNull();
    }
  });

  it('refuses what is not an answer of apply', () => {
    for (const value of STRANGERS) {
      expect(readApplied(value, 4), String(value)).toBeNull();
    }
    expect(readApplied({ written: 1 }, 4)).toBeNull();
    expect(readApplied({ written: 1, lost: 0, more: 0 }, 4)).toBeNull();
    expect(readApplied([1, 0], 4)).toBeNull();
  });

  it('refuses everything when the bound is not a count', () => {
    expect(readApplied({ written: 0, lost: 0 }, -1)).toBeNull();
    expect(readApplied({ written: 0, lost: 0 }, Number.NaN)).toBeNull();
    expect(readApplied({ written: 0, lost: 0 }, 1.5)).toBeNull();
  });
});

describe('readRestored', () => {
  it('takes a boolean', () => {
    expect(readRestored(true)).toBe(true);
    expect(readRestored(false)).toBe(false);
  });

  it('refuses anything else', () => {
    for (const value of STRANGERS.filter((stranger) => typeof stranger !== 'boolean')) {
      expect(readRestored(value), String(value)).toBeNull();
    }
    expect(readRestored(new Boolean(true))).toBeNull();
    expect(readRestored(1)).toBeNull();
    expect(readRestored('true')).toBeNull();
  });
});
