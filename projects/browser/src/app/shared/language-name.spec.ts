import { languageName } from './language-name';

describe('languageName', () => {
  it('names a language in English by its code', () => {
    expect(languageName('de')).toBe('German');
    expect(languageName('ja')).toBe('Japanese');
    expect(languageName('en')).toBe('English');
  });

  it('gives the code itself where the browser has no name for it', () => {
    for (const code of ['zz', 'qaa', 'xx']) {
      expect(languageName(code), code).toBe(code);
    }
  });

  it('gives the text itself, without an error, where it is no language code', () => {
    const texts = [
      '',
      'd',
      'German',
      'DE',
      'de-AT',
      'de_AT',
      ' de',
      'deut',
      '12',
      '<b>de</b>',
      '__proto__',
      'toString',
    ];
    for (const text of texts) {
      expect(() => languageName(text), JSON.stringify(text)).not.toThrow();
      expect(languageName(text), JSON.stringify(text)).toBe(text);
    }
  });

  it('gives back what is not text at all, as it came, without an error', () => {
    for (const value of [undefined, null, 7, {}]) {
      expect(() => languageName(value as unknown as string)).not.toThrow();
      expect(languageName(value as unknown as string)).toBe(value);
    }
  });
});
