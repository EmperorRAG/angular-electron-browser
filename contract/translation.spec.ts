import { describe, expect, it } from 'vitest';
import { type AiDownloadFailure, SLICE_NAMES, type Slices, type TabState } from './state';
import {
  isLanguageCode,
  type LanguageFailure,
  type LanguageFiles,
  type LanguagesState,
  NO_TRANSLATION,
  type TabTranslation,
} from './translation';

describe('isLanguageCode', () => {
  it.each(['de', 'ja', 'en', 'fr', 'zh', 'haw', 'yue'])('takes %j', (value) => {
    expect(isLanguageCode(value)).toBe(true);
  });

  it.each([
    '',
    'd',
    'deut',
    'DE',
    'De',
    'dE',
    ' de',
    'de ',
    'de-DE',
    'de_DE',
    'zh-Hant',
    'en-GB',
    '../de',
    'd3',
    '12',
    'de\n',
    '\nde',
    'dé',
    'ｄｅ',
    'German',
    // Names every object has are no languages.
    'constructor',
    '__proto__',
  ])('refuses %j', (value) => {
    expect(isLanguageCode(value)).toBe(false);
  });

  it('refuses what is not text', () => {
    const values = [undefined, null, 0, 1, true, ['de'], { from: 'de' }, Symbol('de')];
    for (const value of values) {
      expect(isLanguageCode(value)).toBe(false);
    }
  });
});

describe('NO_TRANSLATION', () => {
  it('is a tab that is offered nothing, with no language, no progress and no problem', () => {
    expect(NO_TRANSLATION).toEqual({
      phase: 'none',
      from: null,
      to: 'en',
      done: 0,
      total: 0,
      partial: false,
      checked: 0,
      changed: 0,
      problem: null,
    } satisfies TabTranslation);
  });

  it('translates into a language that passes the rule for a language code', () => {
    expect(isLanguageCode(NO_TRANSLATION.to)).toBe(true);
  });

  it('survives the copy that carries a snapshot to the window UI', () => {
    expect(structuredClone(NO_TRANSLATION)).toEqual(NO_TRANSLATION);
  });
});

describe('the translation in the state', () => {
  // Extensions came after it (`contract/extensions.ts`): the languages slice is last but for that one.
  it('lists the languages slice after every slice there was before it, and before extensions', () => {
    expect(SLICE_NAMES.at(-2)).toBe('languages');
    expect(SLICE_NAMES.at(-1)).toBe('extensions');
    expect(SLICE_NAMES.indexOf('languages')).toBe(SLICE_NAMES.lastIndexOf('languages'));
    expect(SLICE_NAMES.slice(0, -2)).toEqual([
      'window',
      'tabs',
      'bookmarks',
      'downloads',
      'prompts',
      'settings',
      'sitePermissions',
      'ai',
    ]);
  });

  it('gives a tab its translation and the window its languages, as plain data', () => {
    const languages: Slices['languages'] = {
      pairs: [
        { from: 'de', to: 'en', sizeBytes: 24_000_000, files: { kind: 'ready' }, always: true },
        {
          from: 'ja',
          to: 'en',
          sizeBytes: 31_000_000,
          files: { kind: 'downloading', receivedBytes: 1024 },
          always: false,
        },
      ],
      readers: [{ from: 'ja', sizeBytes: 160_458_632, files: { kind: 'absent' } }],
      canChange: true,
    } satisfies LanguagesState;
    expect(structuredClone(languages)).toEqual(languages);
    const translation: TabState['translation'] = {
      ...NO_TRANSLATION,
      phase: 'working',
      from: 'de',
      done: 3,
      total: 40,
    };
    expect(structuredClone(translation)).toEqual(translation);
  });
});

describe('a failed download of a language', () => {
  it('has every reason a model’s download has, `gone` and `refused` among them', () => {
    const reasons: readonly LanguageFailure[] = [
      'network',
      'space',
      'disk',
      'gone',
      'mismatch',
      'refused',
    ] satisfies readonly AiDownloadFailure[];
    for (const reason of reasons) {
      const files: LanguageFiles = { kind: 'failed', reason };
      expect(structuredClone(files)).toEqual(files);
    }
  });
});
