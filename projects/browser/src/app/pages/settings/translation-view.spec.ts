import type { LanguageFiles, LanguagePair, LanguagesState, PictureReader } from '@oriel/contract';
import {
  alwaysChoices,
  LANGUAGE_ACTIONS,
  lockedNote,
  sameChoices,
  languagesNews,
  languagesPhase,
  languagesView,
  languageView,
  percentOf,
  READER_ACTIONS,
  readerRemoveQuestion,
  READERS_HINT,
  readersNews,
  readersPhase,
  readersView,
  readerView,
  removeQuestion,
} from './translation-view';

const NAMES: Readonly<Record<string, string>> = { de: 'German', ja: 'Japanese' };
const name = (code: string): string => NAMES[code] ?? code;
const bytes = (count: number): string => `${Math.round(count / 1_000_000)} MB`;

/** German's files: 24 MB. */
const SIZE = 24_000_000;

const pair = (files: LanguageFiles, changes: Partial<LanguagePair> = {}): LanguagePair => ({
  from: 'de',
  to: 'en',
  sizeBytes: SIZE,
  files,
  always: false,
  ...changes,
});

const view = (files: LanguageFiles, canChange = true): ReturnType<typeof languageView> =>
  languageView(pair(files), canChange, name, bytes);

const languages = (...pairs: LanguagePair[]): LanguagesState => ({
  pairs,
  readers: [],
  canChange: true,
});

describe('languageView', () => {
  it('names the language and gives its size', () => {
    expect(view({ kind: 'absent' })).toMatchObject({ from: 'de', name: 'German', size: '24 MB' });
  });

  it('offers Download for files that are not here', () => {
    expect(view({ kind: 'absent' })).toMatchObject({
      state: 'Not downloaded',
      reason: null,
      actions: ['download'],
    });
  });

  it('says how far a download has got in whole per cent, and offers Cancel', () => {
    expect(view({ kind: 'downloading', receivedBytes: 9_700_000 })).toMatchObject({
      state: 'Downloading, 40%',
      actions: ['cancel'],
    });
  });

  it('offers Remove for files on this computer', () => {
    expect(view({ kind: 'ready' })).toMatchObject({
      state: 'On this computer',
      actions: ['remove'],
    });
  });

  it('says that a download failed, why, and offers Download again', () => {
    const cases = [
      ['network', 'The connection was lost.'],
      ['refused', 'The server would not give the files.'],
      ['gone', 'The server no longer offers the files.'],
      ['mismatch', 'The files that arrived were not the right ones, so they were deleted.'],
      ['space', 'The disk has too little free space for the files.'],
      ['disk', 'The files could not be saved.'],
    ] as const;
    for (const [reason, words] of cases) {
      expect(view({ kind: 'failed', reason }), reason).toMatchObject({
        state: 'Download failed',
        reason: words,
        actions: ['download'],
      });
    }
  });

  it('offers no button in a window that cannot change languages, and says the same of the files', () => {
    for (const files of [
      { kind: 'absent' },
      { kind: 'downloading', receivedBytes: 1 },
      { kind: 'ready' },
      { kind: 'failed', reason: 'network' },
    ] as const) {
      expect(view(files, false).actions, files.kind).toEqual([]);
    }
    expect(view({ kind: 'ready' }, false).state).toBe('On this computer');
  });

  it('shows "always" as the main process holds it', () => {
    expect(languageView(pair({ kind: 'ready' }, { always: true }), true, name, bytes).always).toBe(
      true,
    );
    expect(view({ kind: 'ready' }).always).toBe(false);
  });
});

describe('percentOf', () => {
  it('says 100 only once all of it has arrived', () => {
    expect(percentOf(SIZE - 1, SIZE)).toBe(99);
    expect(percentOf(SIZE, SIZE)).toBe(100);
  });

  it('stays between 0 and 100 whatever it is told', () => {
    expect(percentOf(SIZE * 2, SIZE)).toBe(100);
    expect(percentOf(-5, SIZE)).toBe(0);
    expect(percentOf(5, 0)).toBe(0);
  });
});

describe('the buttons', () => {
  it('are named by their words and the language', () => {
    expect(LANGUAGE_ACTIONS.download.name('German')).toBe('Download German');
    expect(LANGUAGE_ACTIONS.cancel.name('German')).toBe('Cancel download of German');
    expect(LANGUAGE_ACTIONS.remove.name('German')).toBe('Remove German');
  });

  it('each ask the main process for their own change', () => {
    expect(LANGUAGE_ACTIONS.download.channel).toBe('languages:download');
    expect(LANGUAGE_ACTIONS.cancel.channel).toBe('languages:cancel');
    expect(LANGUAGE_ACTIONS.remove.channel).toBe('languages:remove');
  });
});

describe('languagesView', () => {
  it('lists every language in the main process’s order', () => {
    const state = languages(
      pair({ kind: 'ready' }, { from: 'ja' }),
      pair({ kind: 'absent' }, { from: 'de' }),
    );

    expect(languagesView(state, name, bytes).map((each) => each.name)).toEqual([
      'Japanese',
      'German',
    ]);
  });

  it('gives no button anywhere in a private window', () => {
    const state = { ...languages(pair({ kind: 'absent' })), canChange: false };

    expect(languagesView(state, name, bytes).map((each) => each.actions)).toEqual([[]]);
  });
});

describe('languagesNews', () => {
  const news = (was: LanguageFiles, now: LanguageFiles): string =>
    languagesNews(languages(pair(was)), languages(pair(now)), name);

  it('says when a download starts, finishes, stops or fails, and why it failed', () => {
    expect(news({ kind: 'absent' }, { kind: 'downloading', receivedBytes: 0 })).toBe(
      'Downloading German',
    );
    expect(news({ kind: 'downloading', receivedBytes: 5 }, { kind: 'ready' })).toBe(
      'German is on this computer',
    );
    expect(news({ kind: 'downloading', receivedBytes: 5 }, { kind: 'absent' })).toBe(
      'Download of German stopped',
    );
    expect(
      news({ kind: 'downloading', receivedBytes: 5 }, { kind: 'failed', reason: 'space' }),
    ).toBe('Download of German failed. The disk has too little free space for the files.');
    expect(
      news({ kind: 'downloading', receivedBytes: 0 }, { kind: 'failed', reason: 'refused' }),
    ).toBe('Download of German failed. The server would not give the files.');
    expect(
      news({ kind: 'downloading', receivedBytes: 0 }, { kind: 'failed', reason: 'gone' }),
    ).toBe('Download of German failed. The server no longer offers the files.');
    // A refusal after a lost connection is news of its own: the reason is part of where the files stand.
    expect(news({ kind: 'failed', reason: 'network' }, { kind: 'failed', reason: 'refused' })).toBe(
      'Download of German failed. The server would not give the files.',
    );
    expect(
      news({ kind: 'failed', reason: 'network' }, { kind: 'downloading', receivedBytes: 0 }),
    ).toBe('Downloading German');
  });

  it('says when files are removed', () => {
    expect(news({ kind: 'ready' }, { kind: 'absent' })).toBe('German removed from this computer');
  });

  it('says nothing of a download that only moves on, or of "always"', () => {
    expect(
      news({ kind: 'downloading', receivedBytes: 5 }, { kind: 'downloading', receivedBytes: 9 }),
    ).toBe('');
    expect(
      languagesNews(
        languages(pair({ kind: 'ready' })),
        languages(pair({ kind: 'ready' }, { always: true })),
        name,
      ),
    ).toBe('');
  });

  it('says each change, as sentences, when two languages change at once', () => {
    expect(
      languagesNews(
        languages(
          pair({ kind: 'downloading', receivedBytes: 5 }),
          pair({ kind: 'ready' }, { from: 'ja' }),
        ),
        languages(pair({ kind: 'ready' }), pair({ kind: 'absent' }, { from: 'ja' })),
        name,
      ),
    ).toBe('German is on this computer. Japanese removed from this computer.');
  });
});

describe('languagesPhase', () => {
  it('is the same while a download only moves on, and changes with where the files stand', () => {
    const at = (files: LanguageFiles): string => languagesPhase(languages(pair(files)));

    expect(at({ kind: 'downloading', receivedBytes: 1 })).toBe(
      at({ kind: 'downloading', receivedBytes: 2 }),
    );
    expect(at({ kind: 'failed', reason: 'network' })).not.toBe(
      at({ kind: 'failed', reason: 'disk' }),
    );
    expect(at({ kind: 'ready' })).not.toBe(at({ kind: 'absent' }));
  });
});

describe('removeQuestion', () => {
  it('names the language and what it deletes, and its answer says it removes', () => {
    expect(removeQuestion(view({ kind: 'ready' }))).toEqual({
      title: 'Remove German?',
      message:
        'This deletes the files for translating from German (24 MB) from this computer. You can download them again.',
      confirm: 'Remove',
      destructive: true,
    });
  });
});

describe('lockedNote', () => {
  it('says nothing where the languages can be changed', () => {
    expect(lockedNote(true, false)).toBeNull();
    expect(lockedNote(true, true)).toBeNull();
  });

  it('says that a private window cannot change them', () => {
    expect(lockedNote(false, true)).toBe('Languages cannot be changed from a private window.');
  });

  it('says why another window cannot change them', () => {
    expect(lockedNote(false, false)).toBe(
      'Languages cannot be changed now. Oriel cannot save files on this computer.',
    );
  });
});

describe('alwaysChoices', () => {
  it('holds "always" for each language by its code', () => {
    const state = languages(
      pair({ kind: 'ready' }, { always: true }),
      pair({ kind: 'absent' }, { from: 'ja' }),
    );

    expect(alwaysChoices(state)).toEqual({ de: true, ja: false });
  });

  it('is the same while only the files move on', () => {
    const before = alwaysChoices(languages(pair({ kind: 'downloading', receivedBytes: 1 })));
    const after = alwaysChoices(languages(pair({ kind: 'ready' })));

    expect(sameChoices(before, after)).toBe(true);
    expect(sameChoices(before, { de: true })).toBe(false);
    expect(sameChoices(before, { de: false, ja: false })).toBe(false);
  });
});

/** Japanese's picture reader: 160 MB. */
const READER_SIZE = 160_458_632;

const reader = (files: LanguageFiles, changes: Partial<PictureReader> = {}): PictureReader => ({
  from: 'ja',
  sizeBytes: READER_SIZE,
  files,
  ...changes,
});

const readerOf = (files: LanguageFiles, canChange = true): ReturnType<typeof readerView> =>
  readerView(reader(files), canChange, name, bytes);

/** The slice with these picture readers, and German's files as they are given. */
const withReaders = (
  readers: readonly PictureReader[],
  german: LanguageFiles = { kind: 'absent' },
): LanguagesState => ({ ...languages(pair(german)), readers });

describe('readerView', () => {
  it('names the reader by its language and gives its size', () => {
    expect(readerOf({ kind: 'absent' })).toEqual({
      from: 'ja',
      name: 'Japanese',
      size: '160 MB',
      state: 'Not downloaded',
      reason: null,
      actions: ['download'],
    });
  });

  it('says where its files stand in the languages’ words, with the button that fits', () => {
    expect(readerOf({ kind: 'downloading', receivedBytes: 64_183_453 })).toMatchObject({
      state: 'Downloading, 40%',
      actions: ['cancel'],
    });
    expect(readerOf({ kind: 'ready' })).toMatchObject({
      state: 'On this computer',
      reason: null,
      actions: ['remove'],
    });
  });

  it('says that a download failed, why, and offers Download again', () => {
    const cases = [
      ['network', 'The connection was lost.'],
      ['refused', 'The server would not give the files.'],
      ['gone', 'The server no longer offers the files.'],
      ['mismatch', 'The files that arrived were not the right ones, so they were deleted.'],
      ['space', 'The disk has too little free space for the files.'],
      ['disk', 'The files could not be saved.'],
    ] as const;
    for (const [reason, words] of cases) {
      expect(readerOf({ kind: 'failed', reason }), reason).toMatchObject({
        state: 'Download failed',
        reason: words,
        actions: ['download'],
      });
    }
  });

  it('offers no button in a window that cannot change languages, and says the same of the files', () => {
    for (const files of [
      { kind: 'absent' },
      { kind: 'downloading', receivedBytes: 1 },
      { kind: 'ready' },
      { kind: 'failed', reason: 'network' },
    ] as const) {
      expect(readerOf(files, false).actions, files.kind).toEqual([]);
    }
    expect(readerOf({ kind: 'ready' }, false).state).toBe('On this computer');
  });
});

describe('readersView', () => {
  it('lists every picture reader in the main process’s order, and none of the languages', () => {
    const state = withReaders([
      reader({ kind: 'ready' }),
      reader({ kind: 'absent' }, { from: 'de' }),
    ]);

    expect(readersView(state, name, bytes).map((each) => [each.name, each.state])).toEqual([
      ['Japanese', 'On this computer'],
      ['German', 'Not downloaded'],
    ]);
    expect(readersView(languages(pair({ kind: 'ready' })), name, bytes)).toEqual([]);
  });

  it('gives no button anywhere in a private window', () => {
    const state = { ...withReaders([reader({ kind: 'absent' })]), canChange: false };

    expect(readersView(state, name, bytes).map((each) => each.actions)).toEqual([[]]);
  });
});

describe('the picture readers’ buttons', () => {
  it('have the languages’ words, and are named for the language’s picture reader', () => {
    expect(READER_ACTIONS.download).toMatchObject({ label: 'Download' });
    expect(READER_ACTIONS.cancel).toMatchObject({ label: 'Cancel' });
    expect(READER_ACTIONS.remove).toMatchObject({ label: 'Remove' });
    expect(READER_ACTIONS.download.name('Japanese')).toBe(
      'Download the picture reader for Japanese',
    );
    expect(READER_ACTIONS.cancel.name('Japanese')).toBe(
      'Cancel download of the picture reader for Japanese',
    );
    expect(READER_ACTIONS.remove.name('Japanese')).toBe('Remove the picture reader for Japanese');
  });

  it('each ask the main process for their own change', () => {
    expect(READER_ACTIONS.download.channel).toBe('readers:download');
    expect(READER_ACTIONS.cancel.channel).toBe('readers:cancel');
    expect(READER_ACTIONS.remove.channel).toBe('readers:remove');
  });

  it('say what was refused', () => {
    expect(READER_ACTIONS.download.refused()).toBe('The download did not start. Try again.');
    expect(READER_ACTIONS.cancel.refused()).toBe('The download did not stop. Try again.');
    expect(READER_ACTIONS.remove.refused('Japanese')).toBe(
      'The picture reader for Japanese was not removed. Try again.',
    );
  });
});

describe('the picture readers’ hint', () => {
  it('says what the readers are, and that the language’s files are needed too', () => {
    expect(READERS_HINT).toBe(
      'Oriel reads text in pictures with models on this computer. It needs the language’s own files as well.',
    );
  });
});

describe('readersNews', () => {
  const news = (was: LanguageFiles, now: LanguageFiles): string =>
    readersNews(withReaders([reader(was)]), withReaders([reader(now)]), name);

  it('says when a download starts, finishes, stops or fails, and why it failed', () => {
    expect(news({ kind: 'absent' }, { kind: 'downloading', receivedBytes: 0 })).toBe(
      'Downloading the picture reader for Japanese',
    );
    expect(news({ kind: 'downloading', receivedBytes: 5 }, { kind: 'ready' })).toBe(
      'The picture reader for Japanese is on this computer',
    );
    expect(news({ kind: 'downloading', receivedBytes: 5 }, { kind: 'absent' })).toBe(
      'Download of the picture reader for Japanese stopped',
    );
    expect(
      news({ kind: 'downloading', receivedBytes: 5 }, { kind: 'failed', reason: 'mismatch' }),
    ).toBe(
      'Download of the picture reader for Japanese failed. The files that arrived were not the right ones, so they were deleted.',
    );
    expect(
      news({ kind: 'downloading', receivedBytes: 0 }, { kind: 'failed', reason: 'refused' }),
    ).toBe(
      'Download of the picture reader for Japanese failed. The server would not give the files.',
    );
    expect(
      news({ kind: 'failed', reason: 'network' }, { kind: 'downloading', receivedBytes: 0 }),
    ).toBe('Downloading the picture reader for Japanese');
  });

  it('says when its files are removed', () => {
    expect(news({ kind: 'ready' }, { kind: 'absent' })).toBe(
      'The picture reader for Japanese was removed from this computer',
    );
  });

  it('says nothing of a download that only moves on, nor of the languages', () => {
    expect(
      news({ kind: 'downloading', receivedBytes: 5 }, { kind: 'downloading', receivedBytes: 9 }),
    ).toBe('');
    expect(
      readersNews(
        withReaders([reader({ kind: 'absent' })], { kind: 'downloading', receivedBytes: 5 }),
        withReaders([reader({ kind: 'absent' })], { kind: 'ready' }),
        name,
      ),
    ).toBe('');
  });

  it('says each change, as sentences, when two readers change at once', () => {
    expect(
      readersNews(
        withReaders([
          reader({ kind: 'downloading', receivedBytes: 5 }),
          reader({ kind: 'ready' }, { from: 'de' }),
        ]),
        withReaders([reader({ kind: 'ready' }), reader({ kind: 'absent' }, { from: 'de' })]),
        name,
      ),
    ).toBe(
      'The picture reader for Japanese is on this computer. The picture reader for German was removed from this computer.',
    );
  });

  it('is not said among the languages’ news', () => {
    expect(
      languagesNews(
        withReaders([reader({ kind: 'downloading', receivedBytes: 5 })]),
        withReaders([reader({ kind: 'ready' })]),
        name,
      ),
    ).toBe('');
  });
});

describe('readersPhase', () => {
  it('is the same while a download only moves on, and changes with where the files stand', () => {
    const at = (files: LanguageFiles): string => readersPhase(withReaders([reader(files)]));

    expect(at({ kind: 'downloading', receivedBytes: 1 })).toBe(
      at({ kind: 'downloading', receivedBytes: 2 }),
    );
    expect(at({ kind: 'failed', reason: 'network' })).not.toBe(
      at({ kind: 'failed', reason: 'disk' }),
    );
    expect(at({ kind: 'ready' })).not.toBe(at({ kind: 'absent' }));
  });

  it('is apart from the languages’: a change of one is not a moment of the other', () => {
    const before = withReaders([reader({ kind: 'absent' })], { kind: 'absent' });
    const languageMoved = withReaders([reader({ kind: 'absent' })], { kind: 'ready' });
    const readerMoved = withReaders([reader({ kind: 'ready' })], { kind: 'absent' });

    expect(readersPhase(languageMoved)).toBe(readersPhase(before));
    expect(languagesPhase(readerMoved)).toBe(languagesPhase(before));
    expect(readersPhase(readerMoved)).not.toBe(readersPhase(before));
  });
});

describe('readerRemoveQuestion', () => {
  it('names the picture reader and what it deletes, and its answer says it removes', () => {
    expect(readerRemoveQuestion(readerOf({ kind: 'ready' }))).toEqual({
      title: 'Remove the picture reader for Japanese?',
      message:
        'This deletes the files for reading Japanese text in pictures (160 MB) from this computer. You can download them again.',
      confirm: 'Remove',
      destructive: true,
    });
  });
});
