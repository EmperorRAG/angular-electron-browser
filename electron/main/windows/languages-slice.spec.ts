import type { LanguagePair } from '@oriel/contract';
import { describe, expect, it } from 'vitest';
import { createStore } from '../store';
import { canChangeLanguages, languagesOf } from './languages-slice';

const GERMAN: LanguagePair = {
  from: 'de',
  to: 'en',
  sizeBytes: 24_000_000,
  files: { kind: 'ready' },
  always: false,
};

const service = (writable: boolean, pairs: readonly LanguagePair[] = [GERMAN]) => ({
  writable,
  languages: createStore(pairs),
});

describe('canChangeLanguages', () => {
  it('lets a normal window change them where Oriel keeps files', () => {
    expect(canChangeLanguages(service(true), false)).toBe(true);
  });

  it('never lets a private window change them', () => {
    expect(canChangeLanguages(service(true), true)).toBe(false);
  });

  it('lets no window change them where Oriel keeps nothing on disk', () => {
    expect(canChangeLanguages(service(false), false)).toBe(false);
    expect(canChangeLanguages(service(false), true)).toBe(false);
  });
});

describe('languagesOf', () => {
  it('lists the service’s pairs as they are now', () => {
    const translation = service(true);
    expect(languagesOf(translation, false)).toEqual({ pairs: [GERMAN], canChange: true });
    const fetching: LanguagePair = { ...GERMAN, files: { kind: 'downloading', receivedBytes: 5 } };
    translation.languages.set([fetching]);
    expect(languagesOf(translation, false).pairs).toEqual([fetching]);
  });

  it('lists them in a private window too, which may not change them', () => {
    expect(languagesOf(service(true), true)).toEqual({ pairs: [GERMAN], canChange: false });
  });

  it('lists none when the service has none', () => {
    expect(languagesOf(service(false, []), false)).toEqual({ pairs: [], canChange: false });
  });
});
