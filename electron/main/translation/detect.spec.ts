import { describe, expect, it } from 'vitest';
import { detect, KANA_ONE_IN, MIN_LETTERS } from './detect';
import type { Probe } from './types';

const FROM = ['de', 'ja'] as const;
const probe = (lang: string, sample = ''): Probe => ({ fresh: true, lang, sample });
const latin = (count: number): string => 'a'.repeat(count);

describe('detect', () => {
  describe('kana in the sample', () => {
    it('says ja for Japanese text, whatever the page declares', () => {
      const sample = 'こんにちは、世界。これは日本語のページです。猫が好きです。';
      expect(detect(probe('', sample), FROM, 'en')).toBe('ja');
      expect(detect(probe('en', sample), FROM, 'en')).toBe('ja');
      expect(detect(probe('de', sample), FROM, 'en')).toBe('ja');
      expect(detect(probe('zh-CN', sample), FROM, 'en')).toBe('ja');
    });

    it(`says ja from one kana in ${KANA_ONE_IN} letters of ${MIN_LETTERS} or more`, () => {
      expect(detect(probe('', 'ああ' + latin(18)), FROM, 'en')).toBe('ja');
      expect(detect(probe('', 'あ' + latin(19)), FROM, 'en')).toBeNull();
      expect(detect(probe('', 'あ'.repeat(19)), FROM, 'en')).toBeNull();
      expect(detect(probe('', 'あ'.repeat(20)), FROM, 'en')).toBe('ja');
      // A tenth of 30, as a fraction, is a hair over 3.
      expect(detect(probe('', 'あああ' + latin(27)), FROM, 'en')).toBe('ja');
      expect(detect(probe('', 'ああ' + latin(28)), FROM, 'en')).toBeNull();
    });

    it('counts katakana, the long vowel mark and half-width katakana', () => {
      expect(detect(probe('', 'カタ' + latin(18)), FROM, 'en')).toBe('ja');
      expect(detect(probe('', 'コー' + latin(18)), FROM, 'en')).toBe('ja');
      expect(detect(probe('', 'ｶﾀ' + latin(18)), FROM, 'en')).toBe('ja');
    });

    it('counts letters alone: no digits, punctuation, spaces or symbols', () => {
      const noise = '1234567890 、。！？・「」 ... !!! 😀 '.repeat(20);
      expect(detect(probe('', 'ああ' + noise + latin(18)), FROM, 'en')).toBe('ja');
      expect(detect(probe('', 'ああ' + noise), FROM, 'en')).toBeNull();
    });

    it('takes Chinese, with no kana, for no Japanese', () => {
      const sample = '这是一个中文网页。我们今天学习汉字和语言。天气很好，我们去公园散步吧。';
      expect(detect(probe('', sample), FROM, 'en')).toBeNull();
      expect(detect(probe('de', sample), FROM, 'en')).toBe('de');
    });

    it('goes by the declared language when ja is not in from', () => {
      expect(detect(probe('de', 'あ'.repeat(40)), ['de'], 'en')).toBe('de');
      expect(detect(probe('', 'あ'.repeat(40)), ['de'], 'en')).toBeNull();
    });

    it('says nothing when ja is the language to translate to', () => {
      expect(detect(probe('', 'あ'.repeat(40)), FROM, 'ja')).toBeNull();
    });
  });

  describe('the declared language', () => {
    it('is its primary subtag in lower case, when it is in from', () => {
      expect(detect(probe('de'), FROM, 'en')).toBe('de');
      expect(detect(probe('de-AT'), FROM, 'en')).toBe('de');
      expect(detect(probe('DE'), FROM, 'en')).toBe('de');
      expect(detect(probe('De-ch'), FROM, 'en')).toBe('de');
      expect(detect(probe('de-Latn-AT-1996'), FROM, 'en')).toBe('de');
      expect(detect(probe('de-u-co-phonebk-x-private'), FROM, 'en')).toBe('de');
      expect(detect(probe('ja-JP'), FROM, 'en')).toBe('ja');
    });

    it('is read as Chromium reads it: around white space, _ for -, the first of a list', () => {
      expect(detect(probe(' de '), FROM, 'en')).toBe('de');
      expect(detect(probe('\tde-AT\n'), FROM, 'en')).toBe('de');
      expect(detect(probe('de_DE'), FROM, 'en')).toBe('de');
      expect(detect(probe('de, en'), FROM, 'en')).toBe('de');
      expect(detect(probe('en, de'), FROM, 'en')).toBeNull();
    });

    it('is null when it is the language to translate to', () => {
      expect(detect(probe('en'), FROM, 'en')).toBeNull();
      expect(detect(probe('en-GB'), FROM, 'en')).toBeNull();
      expect(detect(probe('de'), FROM, 'de')).toBeNull();
    });

    it('is null when it is not in from', () => {
      for (const lang of ['fr', 'zh-Hant', 'deu', 'ger', 'und', 'mul', 'zxx', 'jpn']) {
        expect(detect(probe(lang), FROM, 'en'), lang).toBeNull();
      }
      expect(detect(probe('de'), [], 'en')).toBeNull();
    });

    it('is null when it is empty or no language code at all', () => {
      for (const lang of [
        '',
        ' ',
        'd',
        'x-klingon',
        'i-klingon',
        '-de',
        'de-',
        'de--AT',
        'de-AT-',
        'de-123456789',
        'de;q=0.8',
        'de AT',
        'de.AT',
        'dé',
        'ｄｅ',
        'de\u{0}',
        'de-ÄT',
        '<script>',
        'de"><script>alert(1)</script>',
        'constructor',
        '__proto__',
        'toString',
        '12',
        ',de',
        'd'.repeat(35),
        `de${'-a'.repeat(10_000)}!`,
      ]) {
        expect(detect(probe(lang), FROM, 'en'), lang).toBeNull();
      }
    });
  });

  it('takes a probe whose fields are not strings as one that says nothing', () => {
    const odd = { fresh: true, lang: 42, sample: ['あ'.repeat(40)] } as unknown as Probe;
    expect(detect(odd, FROM, 'en')).toBeNull();
  });
});
