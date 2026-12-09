import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  isWebAddress,
  sanitizeSettings,
  searchEngineName,
  searchTemplateOf,
  SEARCH_ENGINES,
  settingsProblems,
} from './settings';

describe('settings', () => {
  it('has defaults with nothing wrong', () => {
    expect(settingsProblems(DEFAULT_SETTINGS)).toEqual({});
  });

  it.each([
    ['https://notes.example/', true],
    ['http://localhost:4200/x', true],
    ['notes.example', false],
    ['file:///etc/passwd', false],
    ['javascript:alert(1)', false],
    ['oriel://settings/', false],
    ['', false],
  ])('isWebAddress(%j) is %s', (value, expected) => {
    expect(isWebAddress(value)).toBe(expected);
  });

  it('accepts an empty homepage (the new tab page) and refuses one that is not a web address', () => {
    expect(settingsProblems({ ...DEFAULT_SETTINGS, homepage: '' })).toEqual({});
    expect(settingsProblems({ ...DEFAULT_SETTINGS, homepage: 'notes' }).homepage).toBe(
      'Use a full address that starts with https://',
    );
  });

  it('checks the custom search address only when the custom engine is chosen', () => {
    expect(settingsProblems({ ...DEFAULT_SETTINGS, customSearchUrl: 'nonsense' })).toEqual({});
    const custom = { ...DEFAULT_SETTINGS, searchEngine: 'custom' as const };
    expect(settingsProblems(custom).customSearchUrl).toBe('Enter the search address.');
    expect(
      settingsProblems({ ...custom, customSearchUrl: 'https://find.example/' }).customSearchUrl,
    ).toBe('Put %s where the search words go.');
    expect(
      settingsProblems({ ...custom, customSearchUrl: 'find.example/%s' }).customSearchUrl,
    ).toBe('Use a full address that starts with https://');
    expect(settingsProblems({ ...custom, customSearchUrl: 'https://find.example/?q=%s' })).toEqual(
      {},
    );
  });

  it('makes settings out of anything, field by field', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings('nonsense')).toEqual(DEFAULT_SETTINGS);
    expect(
      sanitizeSettings({
        homepage: '  https://notes.example/  ',
        searchEngine: 'altavista',
        appearance: 'dark',
        restoreTabs: 'no',
        showHomeButton: true,
        extra: 'dropped',
      }),
    ).toEqual({
      ...DEFAULT_SETTINGS,
      homepage: 'https://notes.example/',
      appearance: 'dark',
      showHomeButton: true,
    });
  });

  it('leaves the model on this computer off until it is turned on, with a real yes', () => {
    expect(DEFAULT_SETTINGS.onDeviceAi).toBe(false);
    expect(sanitizeSettings({ onDeviceAi: true }).onDeviceAi).toBe(true);
    // A file on disk that says anything but `true` does not turn it on.
    for (const claimed of ['true', 1, 'yes', null, {}]) {
      expect(sanitizeSettings({ onDeviceAi: claimed }).onDeviceAi).toBe(false);
    }
  });

  it('lets Oriel pick the model until the person names one, and takes only what could be a model’s id', () => {
    expect(DEFAULT_SETTINGS.aiModel).toBe('');
    for (const id of [
      'gemma-4-e4b',
      'own-3f9c1e',
      'a',
      '0',
      'stories-260k',
      `a${'b'.repeat(63)}`,
    ]) {
      expect(sanitizeSettings({ aiModel: id }).aiModel, id).toBe(id);
    }
    // Back to Oriel's pick.
    const chosen = { ...DEFAULT_SETTINGS, aiModel: 'gemma-4-e2b' };
    expect(sanitizeSettings({ aiModel: '' }, chosen).aiModel).toBe('');
    // Anything else leaves the choice as it was: a file on disk names no model by a path or by markup.
    const refused: readonly unknown[] = [
      ' ',
      'Gemma-4-E4B',
      ' gemma-4-e4b',
      'gemma-4-e4b ',
      '-gemma',
      '.gemma',
      '../models/any.gguf',
      'gemma 4',
      'gemma_4',
      `a${'b'.repeat(64)}`,
      '<b>gemma</b>',
      7,
      null,
      true,
      ['gemma-4-e4b'],
      { id: 'gemma-4-e4b' },
    ];
    for (const claimed of refused) {
      expect(sanitizeSettings({ aiModel: claimed }).aiModel, JSON.stringify(claimed)).toBe('');
      expect(sanitizeSettings({ aiModel: claimed }, chosen).aiModel, JSON.stringify(claimed)).toBe(
        'gemma-4-e2b',
      );
    }
    expect(sanitizeSettings({}, chosen).aiModel).toBe('gemma-4-e2b');
  });

  it('offers to translate pages, and leaves the model’s check off, until the person says otherwise', () => {
    expect(DEFAULT_SETTINGS.translationOffer).toBe(true);
    expect(DEFAULT_SETTINGS.translationCheck).toBe(false);
    expect(sanitizeSettings({ translationOffer: false }).translationOffer).toBe(false);
    expect(sanitizeSettings({ translationCheck: true }).translationCheck).toBe(true);
    // Only a real boolean changes either: a file on disk that says anything else leaves the base value.
    const changed = { ...DEFAULT_SETTINGS, translationOffer: false, translationCheck: true };
    for (const claimed of ['true', 'false', 0, 1, 'yes', null, {}, []]) {
      expect(sanitizeSettings({ translationOffer: claimed }).translationOffer).toBe(true);
      expect(sanitizeSettings({ translationCheck: claimed }).translationCheck).toBe(false);
      expect(sanitizeSettings({ translationOffer: claimed }, changed).translationOffer).toBe(false);
      expect(sanitizeSettings({ translationCheck: claimed }, changed).translationCheck).toBe(true);
    }
    expect(sanitizeSettings({}, changed)).toEqual(changed);
  });

  it('keeps the base value of a field that is missing or wrong', () => {
    const base = { ...DEFAULT_SETTINGS, restoreTabs: false, appearance: 'light' as const };
    expect(sanitizeSettings({ homepage: 7, appearance: 'pink' }, base)).toEqual(base);
  });

  it('gives the search address of the chosen engine, and a working one while a custom one is not usable', () => {
    expect(searchTemplateOf(DEFAULT_SETTINGS)).toBe(SEARCH_ENGINES.duckduckgo.template);
    expect(searchTemplateOf({ ...DEFAULT_SETTINGS, searchEngine: 'ecosia' })).toBe(
      SEARCH_ENGINES.ecosia.template,
    );
    const custom = { ...DEFAULT_SETTINGS, searchEngine: 'custom' as const };
    expect(searchTemplateOf({ ...custom, customSearchUrl: 'https://find.example/?q=%s' })).toBe(
      'https://find.example/?q=%s',
    );
    expect(searchTemplateOf({ ...custom, customSearchUrl: 'broken' })).toBe(
      SEARCH_ENGINES.duckduckgo.template,
    );
  });

  it('names the search engine', () => {
    expect(searchEngineName(DEFAULT_SETTINGS)).toBe('DuckDuckGo');
    expect(
      searchEngineName({
        ...DEFAULT_SETTINGS,
        searchEngine: 'custom',
        customSearchUrl: 'https://find.example/?q=%s',
      }),
    ).toBe('find.example');
  });
});
