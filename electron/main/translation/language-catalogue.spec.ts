import { describe, expect, it } from 'vitest';
import { allowedAddress } from '../ai/download-rules';
import {
  isPackFileName,
  isPartId,
  LANGUAGE_PAIRS,
  MAX_PACKED_BYTES,
  MAX_RAW_BYTES,
  packFileName,
  pairSize,
  readLanguageCatalogue,
} from './language-catalogue';
import type { PairSpec } from './types';

const HASH = 'a'.repeat(64);
const OTHER = 'b'.repeat(64);

function part(from: string, to: string, kind: string, change: Record<string, unknown> = {}) {
  return {
    kind,
    id: `${from}-${to}.${kind}`,
    url: `http://127.0.0.1:4100/packs/run/${from}-${to}.${kind}.zst`,
    sizeBytes: 100,
    sha256: HASH,
    rawBytes: 300,
    rawSha256: OTHER,
    ...change,
  };
}

function pair(from = 'de', to = 'en', change: Record<string, unknown> = {}) {
  return {
    from,
    to,
    parts: [part(from, to, 'model'), part(from, to, 'lex'), part(from, to, 'vocab')],
    ...change,
  };
}

/** A catalogue of one pair whose part `at` is changed. */
const withPart = (at: number, change: Record<string, unknown>) => {
  const one = pair();
  return [
    {
      ...one,
      parts: one.parts.map((each, index) => (index === at ? { ...each, ...change } : each)),
    },
  ];
};

describe('LANGUAGE_PAIRS', () => {
  it('pins German and Japanese into English, three files each, as Mozilla gave them on 9 December', () => {
    expect(LANGUAGE_PAIRS.map((each) => `${each.from}-${each.to}`)).toEqual(['de-en', 'ja-en']);
    const byId = new Map(
      LANGUAGE_PAIRS.flatMap((each) => each.parts).map((each) => [each.id, each]),
    );
    expect(byId.get('de-en.model')).toMatchObject({
      sizeBytes: 21_611_407,
      sha256: '1a1d3db174f2e555a2d5d11abc303cc839a84dace2de1dcc46d65e3a217d3a7c',
      rawBytes: 31_561_787,
      rawSha256: '3e6f7c2c2425d10824797270b382bee718ff34af2cab9308841c82ca46dc6f20',
    });
    expect(byId.get('ja-en.vocab')).toMatchObject({
      sizeBytes: 617_539,
      sha256: 'f41f32e36f879643a47fedbd0616fa12f416da62e23af8620ee4fc7705217acc',
      rawBytes: 1_443_222,
      rawSha256: '5cb217758bae05877bb3f0c2f612e4e7c1e4cb03c10db11f4a47098d7ae62919',
    });
    expect(byId.size).toBe(6);
  });

  it('keeps to its own reader, and fetches from Mozilla over https alone', () => {
    expect(readLanguageCatalogue(JSON.parse(JSON.stringify(LANGUAGE_PAIRS)))).toEqual(
      LANGUAGE_PAIRS,
    );
    for (const each of LANGUAGE_PAIRS.flatMap((one) => one.parts)) {
      expect(allowedAddress(each.url, { loopbackHttp: false })).toBe(each.url);
      expect(each.url.startsWith('https://firefox-settings-attachments.cdn.mozilla.net/')).toBe(
        true,
      );
    }
  });

  it('says what a download of a pair fetches', () => {
    const german = LANGUAGE_PAIRS[0] as PairSpec;
    expect(pairSize(german)).toBe(21_611_407 + 1_953_706 + 352_776);
  });
});

describe('the names of language files', () => {
  it('are a part id and .zst, one part of a path', () => {
    expect(packFileName({ id: 'de-en.model' })).toBe('de-en.model.zst');
    expect(isPackFileName('de-en.model.zst')).toBe(true);
    expect(isPackFileName('ja-en.vocab.zst')).toBe(true);
    for (const name of [
      'de-en.model',
      'de-en.model.gguf',
      '../de-en.model.zst',
      'x/de-en.model.zst',
      'de-en.other.zst',
      'DE-en.model.zst',
      '.zst',
    ]) {
      expect(isPackFileName(name)).toBe(false);
    }
    expect(isPartId('de-en.lex')).toBe(true);
    expect(isPartId('de-en.lex.zst')).toBe(false);
  });
});

describe('readLanguageCatalogue', () => {
  it('reads a catalogue as the tests write it', () => {
    const read = readLanguageCatalogue([pair('de'), pair('ja')]);
    expect(read).toEqual([pair('de'), pair('ja')]);
  });

  it('takes nothing but a list of pairs', () => {
    for (const value of [undefined, null, 'x', 1, {}, { pairs: [pair()] }, []]) {
      expect(readLanguageCatalogue(value)).toBeNull();
    }
    expect(
      readLanguageCatalogue(
        Array.from({ length: 17 }, (_, at) => pair(`a${String.fromCharCode(97 + at)}`)),
      ),
    ).toBeNull();
  });

  it('refuses a pair with a field too many or too few, or two pairs from one language', () => {
    expect(readLanguageCatalogue([pair('de', 'en', { note: 'x' })])).toBeNull();
    const { to: _to, ...noTo } = pair();
    expect(readLanguageCatalogue([noTo])).toBeNull();
    expect(readLanguageCatalogue([pair('de'), pair('de')])).toBeNull();
  });

  it('refuses languages that are not codes, and a pair into its own language', () => {
    for (const [from, to] of [
      ['DE', 'en'],
      ['deu-x', 'en'],
      ['de', ''],
      ['de', 'de'],
      ['../', 'en'],
    ] as const) {
      expect(readLanguageCatalogue([pair(from, to)])).toBeNull();
    }
  });

  it('refuses parts that are not the three, in their order', () => {
    const one = pair();
    expect(readLanguageCatalogue([{ ...one, parts: one.parts.slice(0, 2) }])).toBeNull();
    expect(readLanguageCatalogue([{ ...one, parts: [...one.parts, one.parts[0]] }])).toBeNull();
    expect(
      readLanguageCatalogue([{ ...one, parts: [one.parts[1], one.parts[0], one.parts[2]] }]),
    ).toBeNull();
    expect(readLanguageCatalogue([{ ...one, parts: 'model' }])).toBeNull();
  });

  it('refuses a part whose name is not its pair’s, or names a path', () => {
    expect(readLanguageCatalogue(withPart(0, { id: 'ja-en.model' }))).toBeNull();
    expect(readLanguageCatalogue(withPart(0, { id: '../de-en.model' }))).toBeNull();
    expect(readLanguageCatalogue(withPart(0, { id: 'de-en.model/../../x' }))).toBeNull();
    expect(readLanguageCatalogue(withPart(1, { kind: 'model' }))).toBeNull();
    expect(readLanguageCatalogue(withPart(1, { extra: true }))).toBeNull();
  });

  it('refuses sizes out of bounds', () => {
    for (const sizeBytes of [
      0,
      -1,
      1.5,
      '100',
      MAX_PACKED_BYTES + 1,
      Number.MAX_SAFE_INTEGER + 2,
      NaN,
    ]) {
      expect(readLanguageCatalogue(withPart(0, { sizeBytes }))).toBeNull();
    }
    for (const rawBytes of [0, 2.5, null, MAX_RAW_BYTES + 1]) {
      expect(readLanguageCatalogue(withPart(2, { rawBytes }))).toBeNull();
    }
    expect(
      readLanguageCatalogue(withPart(0, { sizeBytes: MAX_PACKED_BYTES, rawBytes: MAX_RAW_BYTES })),
    ).not.toBeNull();
  });

  it('refuses hashes that are not 64 lower-case hex digits', () => {
    for (const hash of [
      'a'.repeat(63),
      'a'.repeat(65),
      'A'.repeat(64),
      'g'.repeat(64),
      ` ${'a'.repeat(63)}`,
      1,
    ]) {
      expect(readLanguageCatalogue(withPart(0, { sha256: hash }))).toBeNull();
      expect(readLanguageCatalogue(withPart(1, { rawSha256: hash }))).toBeNull();
    }
  });

  it('refuses addresses the download may not ask', () => {
    for (const url of [
      'http://files.example/de-en.model.zst',
      'https://user:secret@files.example/de-en.model.zst',
      'file:///etc/passwd',
      'https://localhost/x.zst',
      'https://192.168.1.4/x.zst',
      'http://192.168.1.4/x.zst',
      'https://nas.lan/x.zst',
      'javascript:alert(1)',
      `https://files.example/${'x'.repeat(2100)}`,
      'not an address',
      42,
    ]) {
      expect(readLanguageCatalogue(withPart(0, { url }))).toBeNull();
    }
    expect(
      readLanguageCatalogue(withPart(0, { url: 'https://files.example/de-en.model.zst' })),
    ).not.toBeNull();
    expect(
      readLanguageCatalogue(withPart(0, { url: 'http://localhost:4100/x.zst' })),
    ).not.toBeNull();
  });

  it('reads only its own fields, and keeps no reference to what it read', () => {
    const value = [pair()];
    const read = readLanguageCatalogue(value);
    expect(read?.[0]).not.toBe(value[0]);
    expect(read?.[0]?.parts[0]).not.toBe(value[0]?.parts[0]);
  });
});
