import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, type Settings } from '@oriel/contract';
import { createSettingsStore } from './settings-store';

describe('settings store', () => {
  it('starts from the defaults when nothing was saved', () => {
    expect(createSettingsStore().get()).toEqual(DEFAULT_SETTINGS);
  });

  it('keeps the good fields of what was saved and resets only the bad ones', () => {
    const store = createSettingsStore({
      saved: { homepage: 'not an address', appearance: 'dark', restoreTabs: false, extra: 1 },
    });
    expect(store.get()).toEqual({ ...DEFAULT_SETTINGS, appearance: 'dark', restoreTabs: false });
  });

  it('saves a change, tells listeners and hands the result to `save`', () => {
    const saved: Settings[] = [];
    const store = createSettingsStore({ save: (settings) => saved.push(settings) });
    const seen: Settings[] = [];
    store.subscribe((settings) => seen.push(settings));
    const result = store.set({ homepage: ' https://notes.example/ ', showHomeButton: true });
    expect(result).toEqual({
      ...DEFAULT_SETTINGS,
      homepage: 'https://notes.example/',
      showHomeButton: true,
    });
    expect(store.get()).toBe(result);
    expect(seen).toEqual([result]);
    expect(saved).toEqual([result]);
  });

  it('saves and returns what a listener made of a change', () => {
    const saved: Settings[] = [];
    const store = createSettingsStore({ save: (settings) => saved.push(settings) });
    // As the model's service does with a choice that names no model of this computer.
    store.subscribe((settings) => {
      if (settings.aiModel !== '') {
        store.set({ aiModel: '' });
      }
    });
    const result = store.set({ aiModel: 'no-such-model', showHomeButton: true });
    expect(result).toEqual({ ...DEFAULT_SETTINGS, showHomeButton: true });
    expect(store.get()).toBe(result);
    expect(saved).toEqual([result]);
  });

  it('refuses a change with a problem and keeps what it had', () => {
    const store = createSettingsStore();
    expect(() => store.set({ homepage: 'notes' })).toThrow(/starts with https/);
    expect(() => store.set({ searchEngine: 'custom' })).toThrow(/Enter the search address/);
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
  });

  it('goes back to the defaults on reset', () => {
    const store = createSettingsStore({ saved: { appearance: 'dark' } });
    expect(store.reset()).toEqual(DEFAULT_SETTINGS);
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
  });
});
