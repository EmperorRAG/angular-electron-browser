import { NO_TRANSLATION } from '@oriel/contract';
import { describe, expect, it, vi } from 'vitest';
import { noTranslation } from './no-translation';

const door = { run: vi.fn(() => Promise.resolve(null)) };
const facts = { id: 'tab-1', url: 'https://zeitung.example/', private: false, webContentsId: 7 };

describe('noTranslation', () => {
  it('offers nothing in any tab', () => {
    const service = noTranslation();
    expect(service.stateOf('tab-1')).toBe(NO_TRANSLATION);
    service.pageReady(facts, door);
    expect(service.stateOf('tab-1')).toBe(NO_TRANSLATION);
    service.translate('tab-1', 'de');
    expect(service.stateOf('tab-1')).toBe(NO_TRANSLATION);
  });

  it('runs nothing in a page', () => {
    const service = noTranslation();
    service.pageReady(facts, door);
    service.translate('tab-1', 'de');
    service.showOriginal('tab-1');
    service.pageGone('tab-1');
    expect(door.run).not.toHaveBeenCalled();
  });

  it('lists no language, and keeps nothing on disk', () => {
    const service = noTranslation();
    expect(service.languages.get()).toEqual([]);
    expect(service.writable).toBe(false);
  });

  it('tells nobody of a change, and lets go of a listener', () => {
    const service = noTranslation();
    const tabs = vi.fn();
    const languages = vi.fn();
    const stop = service.onChange(tabs);
    const stopLanguages = service.languages.subscribe(languages);
    service.pageReady(facts, door);
    service.translate('tab-1', 'de');
    service.download('de');
    service.cancel('de');
    service.remove('de');
    service.setAlways('de', true);
    expect(stop).toBeTypeOf('function');
    expect(() => stop()).not.toThrow();
    stopLanguages();
    service.close();
    expect(tabs).not.toHaveBeenCalled();
    expect(languages).not.toHaveBeenCalled();
    expect(service.languages.get()).toEqual([]);
  });
});
