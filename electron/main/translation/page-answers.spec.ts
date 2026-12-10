import { describe, expect, it } from 'vitest';

import { PAGE_LIMITS } from '../../page-script/page-shapes';
import { PICTURE_LIMITS } from '../../page-script/picture-shapes';
import {
  decodeBase64,
  LISTED_SIDE,
  PNG_DATA_URL,
  readApplied,
  readCleared,
  readCollected,
  readOverlaid,
  readPictureList,
  readPictureUrl,
  readPixels,
  readProbe,
  readRestored,
} from './page-answers';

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
const collected = <U>(units: U, done = false, partial = false) => ({ units, done, partial });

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

// ---------------------------------------------------------------------------------------------------------
// Pictures.

const img = (id: number, url: string | null = `https://pics.test/${id}.png`) => ({
  id,
  kind: 'img',
  url,
  width: 800,
  height: 1200,
});
const canvas = (id: number) => ({ id, kind: 'canvas', url: null, width: 640, height: 480 });
const list = <P>(pictures: P, more = false) => ({ pictures, more });

describe('readPictureUrl', () => {
  it('takes an http: or https: address, as the parser writes it', () => {
    expect(readPictureUrl('https://pics.test/a.png?x=1#y')).toBe('https://pics.test/a.png?x=1#y');
    expect(readPictureUrl('http://127.0.0.1:8080/a.png')).toBe('http://127.0.0.1:8080/a.png');
    expect(readPictureUrl('HTTPS://PICS.test/a b.png')).toBe('https://pics.test/a%20b.png');
  });

  it('refuses every other scheme, a relative address and what does not parse', () => {
    for (const value of [
      'data:image/png;base64,AAAA',
      'blob:https://pics.test/1',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'ftp://pics.test/a.png',
      'oriel://reader/reader.html',
      'a.png',
      '//pics.test/a.png',
      'https://',
      '',
    ]) {
      expect(readPictureUrl(value), value).toBeNull();
    }
  });

  it('holds the address to its length, before and after the parser writes it', () => {
    const base = 'https://pics.test/';
    const longest = base + 'x'.repeat(PICTURE_LIMITS.urlLength - base.length);
    expect(readPictureUrl(longest)).toBe(longest);
    expect(readPictureUrl(`${longest}x`)).toBeNull();
    // The parser writes a space as three characters: what it writes is held to the length too.
    expect(
      readPictureUrl(
        `${base}${' '.repeat(10)}${'x'.repeat(PICTURE_LIMITS.urlLength - base.length - 10)}`,
      ),
    ).toBeNull();
    // An address past the length is refused before it is parsed, also when the parser would write it shorter.
    const dots = `${base}${'./'.repeat(10)}${'x'.repeat(PICTURE_LIMITS.urlLength - base.length - 18)}`;
    expect(dots.length).toBe(PICTURE_LIMITS.urlLength + 2);
    expect(new URL(dots).href.length).toBeLessThan(PICTURE_LIMITS.urlLength);
    expect(readPictureUrl(dots)).toBeNull();
  });

  it('refuses what is not a string', () => {
    for (const value of STRANGERS.filter((stranger) => typeof stranger !== 'string')) {
      expect(readPictureUrl(value), String(value)).toBeNull();
    }
  });
});

describe('readPictureList', () => {
  it('takes a list and rebuilds it', () => {
    const answer = list([img(0), img(3, null), canvas(7)], true);
    const read = readPictureList(answer);
    expect(read).toEqual(answer);
    expect(read).not.toBe(answer);
    expect(read?.pictures[0]).not.toBe(answer.pictures[0]);
    expect(readPictureList(list([]))).toEqual({ pictures: [], more: false });
  });

  it('takes null-prototype objects, as a clone may bring them', () => {
    const bare = <T extends object>(value: T): T => Object.assign(Object.create(null) as T, value);
    expect(readPictureList(bare(list([bare(img(1))])))).toEqual(list([img(1)]));
  });

  it('refuses what is not a list', () => {
    for (const value of STRANGERS) {
      expect(readPictureList(value), String(value)).toBeNull();
    }
    expect(readPictureList({ pictures: [img(1)] })).toBeNull();
    expect(readPictureList({ ...list([img(1)]), done: true })).toBeNull();
    expect(readPictureList(list([img(1)], 'true' as unknown as boolean))).toBeNull();
    expect(readPictureList(list({ 0: img(1), length: 1 }))).toBeNull();
    expect(readPictureList(list(Array.from({ length: 1 })))).toBeNull();
  });

  it('holds a call to its number of pictures', () => {
    const most = Array.from({ length: PICTURE_LIMITS.aCall }, (_, id) => img(id));
    expect(readPictureList(list(most))?.pictures).toHaveLength(PICTURE_LIMITS.aCall);
    expect(readPictureList(list([...most, img(PICTURE_LIMITS.aCall)]))).toBeNull();
  });

  it('refuses an id twice, and an id that is not a count', () => {
    expect(readPictureList(list([img(1), canvas(1)]))).toBeNull();
    for (const id of [-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1, '1', null]) {
      expect(readPictureList(list([{ ...img(1), id }])), String(id)).toBeNull();
    }
  });

  it('refuses another kind, and a canvas with an address', () => {
    for (const kind of ['video', 'svg', 'IMG', '', null]) {
      expect(readPictureList(list([{ ...img(1), kind }])), String(kind)).toBeNull();
    }
    expect(readPictureList(list([{ ...canvas(1), url: 'https://pics.test/1.png' }]))).toBeNull();
    // Also when the picture has no address.
    expect(readPictureList(list([{ ...img(1, null), kind: 'video' }]))).toBeNull();
  });

  it('refuses a picture whose address is not one main may be given', () => {
    for (const url of ['data:image/png;base64,AAAA', 'blob:https://pics.test/1', 'a.png', 5, {}]) {
      expect(readPictureList(list([{ ...img(1), url }])), String(url)).toBeNull();
    }
    expect(
      readPictureList(list([img(1, `https://pics.test/${'x'.repeat(PICTURE_LIMITS.urlLength)}`)])),
    ).toBeNull();
  });

  it('refuses sides that are not whole pixels, at least one', () => {
    for (const side of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '800', null]) {
      expect(readPictureList(list([{ ...img(1), width: side }])), String(side)).toBeNull();
      expect(readPictureList(list([{ ...img(1), height: side }])), String(side)).toBeNull();
    }
  });

  it('leaves out a picture past the longest side the script has, and keeps one at it', () => {
    const at = { ...img(1), width: LISTED_SIDE, height: LISTED_SIDE };
    const wide = { ...img(2), width: LISTED_SIDE + 1 };
    const tall = { ...canvas(3), height: LISTED_SIDE + 1 };
    expect(readPictureList(list([wide, at, tall], true))).toEqual(list([at], true));
    // A picture left out still holds its id: an id twice refuses the list.
    expect(readPictureList(list([wide, { ...img(2), width: 800 }]))).toBeNull();
  });

  it('refuses a picture with a key more or less, or a getter', () => {
    expect(readPictureList(list([{ ...img(1), alt: 'x' }]))).toBeNull();
    const { url: _url, ...noUrl } = img(1);
    expect(readPictureList(list([noUrl]))).toBeNull();
    const getter = { ...img(1) };
    Object.defineProperty(getter, 'width', { get: () => 800, enumerable: true });
    expect(readPictureList(list([getter]))).toBeNull();
  });
});

/** The first bytes of a PNG of `width` by `height`: its signature and its `IHDR` chunk, and `more` after. */
function pngBytes(
  width: number,
  height: number,
  more: readonly number[] = [0, 0, 0, 0],
): Uint8Array {
  const head = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head, 0);
  head.writeUInt32BE(13, 8);
  head.write('IHDR', 12, 'ascii');
  head.writeUInt32BE(width, 16);
  head.writeUInt32BE(height, 20);
  head[24] = 8;
  head[25] = 6;
  return new Uint8Array([...head, ...more]);
}

const dataUrl = (bytes: Uint8Array): string => PNG_DATA_URL + Buffer.from(bytes).toString('base64');

const pixelsOf = (width: number, height: number, data: string) => ({
  ok: true,
  width,
  height,
  data,
});

describe('decodeBase64', () => {
  it('reads what Node writes, with each padding', () => {
    for (let length = 0; length <= 12; length += 1) {
      const bytes = Uint8Array.from({ length }, (_, index) => (index * 97 + 13) & 0xff);
      const text = Buffer.from(bytes).toString('base64');
      expect(decodeBase64(text), text).toEqual(bytes);
    }
    expect(decodeBase64('++//')).toEqual(new Uint8Array([0xfb, 0xef, 0xff]));
  });

  it('reads from where it is told to start', () => {
    expect(decodeBase64('xyzSGVsbG8=', 3)).toEqual(new TextEncoder().encode('Hello'));
    expect(decodeBase64('xyz', 3)).toEqual(new Uint8Array(0));
    expect(decodeBase64('xy', 3)).toBeNull();
  });

  it('refuses everything that is not strict base64', () => {
    for (const text of [
      'SGVsbG8',
      'SGVsbG8==',
      'SGV sbG8=',
      'SGVs\nbG8=',
      'SG=sbG8=',
      'SGVsbG8=AAAA',
      '====',
      'A===',
      'SGVs-G8_',
      'SGVsbG8é',
      'SGVsbG8Ā',
      // A character past 255 whose low byte is of the alphabet (`Ł` is U+0141, its low byte `A`).
      'SGVsbG\u0141=',
      // The same bytes as `SGVsbG8=`, with bits past the last byte.
      'SGVsbG9=',
      'SGVsbG8\u0000',
    ]) {
      expect(decodeBase64(text), JSON.stringify(text)).toBeNull();
    }
  });

  it('answers a plain array over exactly a buffer of its own, for a small and a large one', () => {
    for (const length of [5, 100_000]) {
      const bytes = Uint8Array.from({ length }, (_, index) => (index * 31 + 7) & 0xff);
      const read = decodeBase64(Buffer.from(bytes).toString('base64'));
      expect(read, String(length)).toEqual(bytes);
      expect(Buffer.isBuffer(read), String(length)).toBe(false);
      expect(read?.byteOffset, String(length)).toBe(0);
      expect(read?.buffer.byteLength, String(length)).toBe(length);
    }
  });
});

describe('readPixels', () => {
  it('takes a PNG data URL whose header says its size, and answers its bytes', () => {
    const bytes = pngBytes(300, 200, [1, 2, 3, 4, 5]);
    const read = readPixels(pixelsOf(300, 200, dataUrl(bytes)));
    expect(read).toEqual({ ok: true, width: 300, height: 200, bytes });
    expect(read?.ok && read.bytes).toBeInstanceOf(Uint8Array);
  });

  it('takes each reason why there are no pixels', () => {
    for (const why of ['tainted', 'gone', 'empty'] as const) {
      expect(readPixels({ ok: false, why })).toEqual({ ok: false, why });
    }
  });

  it('refuses another reason, and a mix of the two shapes', () => {
    for (const why of ['broken', 'Tainted', '', null, 1]) {
      expect(readPixels({ ok: false, why }), String(why)).toBeNull();
    }
    expect(readPixels({ ok: true, why: 'gone' })).toBeNull();
    expect(
      readPixels({ ok: false, width: 1, height: 1, data: dataUrl(pngBytes(1, 1)) }),
    ).toBeNull();
    expect(readPixels({ ok: false, why: 'gone', data: '' })).toBeNull();
    expect(readPixels({ ...pixelsOf(1, 1, dataUrl(pngBytes(1, 1))), why: 'gone' })).toBeNull();
  });

  it('refuses what is not an answer', () => {
    for (const value of STRANGERS) {
      expect(readPixels(value), String(value)).toBeNull();
    }
  });

  it('refuses a data URL of another kind, or not in base64', () => {
    const base64 = Buffer.from(pngBytes(2, 2)).toString('base64');
    for (const data of [
      `data:image/jpeg;base64,${base64}`,
      `data:image/png,${base64}`,
      `DATA:image/png;base64,${base64}`,
      `data:image/png;charset=utf-8;base64,${base64}`,
      ` ${PNG_DATA_URL}${base64}`,
      `${PNG_DATA_URL}${base64}\n`,
      `${PNG_DATA_URL}${base64.slice(0, -1)}`,
      `https://pics.test/a.png`,
    ]) {
      expect(readPixels(pixelsOf(2, 2, data)), data.slice(0, 30)).toBeNull();
    }
    expect(
      readPixels(pixelsOf(2, 2, new String(dataUrl(pngBytes(2, 2))) as unknown as string)),
    ).toBeNull();
  });

  it('refuses bytes that are not a PNG, or a PNG that says another size', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...pngBytes(2, 2).subarray(4)]);
    expect(readPixels(pixelsOf(2, 2, dataUrl(jpeg)))).toBeNull();
    expect(readPixels(pixelsOf(2, 2, dataUrl(pngBytes(2, 3))))).toBeNull();
    expect(readPixels(pixelsOf(2, 2, dataUrl(pngBytes(3, 2))))).toBeNull();
    // Another first chunk than `IHDR`, or one of another length.
    const other = pngBytes(2, 2);
    other.set([0x49, 0x44, 0x41, 0x54], 12);
    expect(readPixels(pixelsOf(2, 2, dataUrl(other)))).toBeNull();
    const longer = pngBytes(2, 2);
    longer[11] = 14;
    expect(readPixels(pixelsOf(2, 2, dataUrl(longer)))).toBeNull();
    // Cut inside its header chunk.
    expect(readPixels(pixelsOf(2, 2, dataUrl(pngBytes(2, 2, []).subarray(0, 30))))).toBeNull();
    expect(readPixels(pixelsOf(2, 2, PNG_DATA_URL))).toBeNull();
  });

  it('holds each side to the longest one main is handed', () => {
    const side = PICTURE_LIMITS.side;
    expect(readPixels(pixelsOf(side, 1, dataUrl(pngBytes(side, 1))))?.ok).toBe(true);
    expect(readPixels(pixelsOf(side + 1, 1, dataUrl(pngBytes(side + 1, 1))))).toBeNull();
    expect(readPixels(pixelsOf(1, side + 1, dataUrl(pngBytes(1, side + 1))))).toBeNull();
    for (const bad of [0, -1, 1.5, Number.NaN, '2']) {
      expect(
        readPixels({ ok: true, width: bad, height: 1, data: dataUrl(pngBytes(1, 1)) }),
      ).toBeNull();
    }
    // A header that says a size past 2^31 is refused too.
    expect(readPixels(pixelsOf(1, 1, dataUrl(pngBytes(0x80000001, 1))))).toBeNull();
  });

  it('holds the data URL to its length', () => {
    // The longest base64 that fits: a multiple of four characters.
    const room = PICTURE_LIMITS.dataLength - PNG_DATA_URL.length;
    const longest = room - (room % 4);
    const head = pngBytes(2, 2, []);
    const bytes = new Uint8Array((longest / 4) * 3);
    bytes.set(head);
    const data = dataUrl(bytes);
    expect(data.length).toBe(PNG_DATA_URL.length + longest);
    const read = readPixels(pixelsOf(2, 2, data));
    expect(read?.ok && read.bytes.length).toBe(bytes.length);
    const over = dataUrl(new Uint8Array([...bytes, 0, 0, 0]));
    expect(over.length).toBeGreaterThan(PICTURE_LIMITS.dataLength);
    expect(readPixels(pixelsOf(2, 2, over))).toBeNull();
  });
});

describe('readOverlaid and readCleared', () => {
  it('take a boolean', () => {
    for (const read of [readOverlaid, readCleared]) {
      expect(read(true)).toBe(true);
      expect(read(false)).toBe(false);
    }
  });

  it('refuse anything else', () => {
    for (const read of [readOverlaid, readCleared]) {
      for (const value of STRANGERS.filter((stranger) => typeof stranger !== 'boolean')) {
        expect(read(value), String(value)).toBeNull();
      }
      expect(read(new Boolean(true))).toBeNull();
      expect(read(1)).toBeNull();
    }
  });
});
