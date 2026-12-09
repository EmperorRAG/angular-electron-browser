import type { LanguagePair, PictureReader } from '@oriel/contract';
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

const JAPANESE_READER: PictureReader = {
  from: 'ja',
  sizeBytes: 160_458_632,
  files: { kind: 'absent' },
};

const service = (writable: boolean, pairs: readonly LanguagePair[] = [GERMAN]) => ({
  writable,
  languages: createStore(pairs),
});

const readers = (list: readonly PictureReader[] = [JAPANESE_READER]) => ({
  readers: createStore(list),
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
    expect(languagesOf(translation, readers([]), false)).toEqual({
      pairs: [GERMAN],
      readers: [],
      canChange: true,
    });
    const fetching: LanguagePair = { ...GERMAN, files: { kind: 'downloading', receivedBytes: 5 } };
    translation.languages.set([fetching]);
    expect(languagesOf(translation, readers([]), false).pairs).toEqual([fetching]);
  });

  it('lists the picture readers as they are now', () => {
    const pictures = readers();
    expect(languagesOf(service(true), pictures, false)).toEqual({
      pairs: [GERMAN],
      readers: [JAPANESE_READER],
      canChange: true,
    });
    const fetching: PictureReader = {
      ...JAPANESE_READER,
      files: { kind: 'downloading', receivedBytes: 1_024 },
    };
    pictures.readers.set([fetching]);
    expect(languagesOf(service(true), pictures, false).readers).toEqual([fetching]);
  });

  it('lists them in a private window too, which may not change them', () => {
    expect(languagesOf(service(true), readers(), true)).toEqual({
      pairs: [GERMAN],
      readers: [JAPANESE_READER],
      canChange: false,
    });
  });

  it('lists none when the services have none', () => {
    expect(languagesOf(service(false, []), readers([]), false)).toEqual({
      pairs: [],
      readers: [],
      canChange: false,
    });
  });
});
