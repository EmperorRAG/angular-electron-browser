import type { LanguageFiles, LanguagePair, LanguagesState } from '@oriel/contract';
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
