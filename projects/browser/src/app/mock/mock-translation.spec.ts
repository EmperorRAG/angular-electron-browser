import {
  type LanguageFiles,
  type LanguagePair,
  type LanguagesState,
  NO_TRANSLATION,
  type TabTranslation,
} from '@oriel/contract';
import { createMockBridge, MOCK_LANGUAGES, type MockBridge, mockTranslated } from './mock-bridge';

const TIDES = 'https://tides.example/za/hout-bay';
const RADIO = 'http://radio.example/live';

const GERMAN = MOCK_LANGUAGES.pairs[0] as LanguagePair;
const JAPANESE = MOCK_LANGUAGES.pairs[1] as LanguagePair;

const offered = (from: string): TabTranslation => ({ ...NO_TRANSLATION, phase: 'offered', from });
const fetching = (from: string): TabTranslation => ({ ...NO_TRANSLATION, phase: 'fetching', from });

/** A mock with two web pages, mock-1 and mock-2, and the languages as `languages` says. */
function mockWith(languages: LanguagesState = MOCK_LANGUAGES): MockBridge {
  return createMockBridge({ urls: [TIDES, RADIO], slices: { languages } });
}

/** The mock's languages, with German's files and "always" as given. */
function withGerman(files: LanguageFiles, always = false, canChange = true): LanguagesState {
  return {
    pairs: [{ ...GERMAN, files, always }, JAPANESE],
    readers: MOCK_LANGUAGES.readers,
    canChange,
  };
}

const pair = (mock: MockBridge, from: string): LanguagePair | undefined =>
  mock.slice('languages').pairs.find((each) => each.from === from);

const translationOf = (mock: MockBridge, id: string): TabTranslation | undefined =>
  mock.slice('tabs').tabs.find((tab) => tab.id === id)?.translation;

/**
 * Two tabs that wait for German's files: mock-1 was offered German, and Oriel could not tell mock-2's language,
 * so the person chose "Translate from German" there.
 */
async function waitingForGerman(): Promise<MockBridge> {
  const mock = mockWith();
  mock.patchTab('mock-1', { translation: offered('de') });
  await mock.invoke('translation:translate', { id: 'mock-1', from: 'de' });
  await mock.invoke('translation:translate', { id: 'mock-2', from: 'de' });
  expect(translationOf(mock, 'mock-1')).toEqual(fetching('de'));
  expect(translationOf(mock, 'mock-2')).toEqual(fetching('de'));
  return mock;
}

/** Lets the mock take its next turn, as an answer over IPC does: a download under way arrives then. */
const nextTurn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

describe('the mock bridge and the languages Oriel translates', () => {
  it('starts with German and Japanese into English, neither on this computer, in a window that may fetch them', () => {
    const mock = createMockBridge({ urls: [TIDES, RADIO] });
    expect(mock.slice('languages')).toEqual({
      pairs: [
        { from: 'de', to: 'en', sizeBytes: 23_917_889, files: { kind: 'absent' }, always: false },
        { from: 'ja', to: 'en', sizeBytes: 45_905_120, files: { kind: 'absent' }, always: false },
      ],
      readers: [{ from: 'ja', sizeBytes: 160_458_632, files: { kind: 'absent' } }],
      canChange: true,
    });
    for (const tab of mock.slice('tabs').tabs) {
      expect(tab.translation, tab.id).toEqual(NO_TRANSLATION);
    }
  });

  it('downloads a language: its files are under way at once, and here on the next turn', async () => {
    const mock = mockWith();

    await mock.invoke('languages:download', { from: 'de' });
    expect(pair(mock, 'de')?.files).toEqual({ kind: 'downloading', receivedBytes: 0 });
    expect(pair(mock, 'ja')?.files).toEqual({ kind: 'absent' });

    await nextTurn();
    expect(pair(mock, 'de')).toEqual({ ...GERMAN, files: { kind: 'ready' } });
    expect(pair(mock, 'ja')?.files).toEqual({ kind: 'absent' });
  });

  it('translates the tabs that waited for a language once its files are here, and no other', async () => {
    const mock = mockWith();
    mock.patchTab('mock-1', { translation: fetching('de') });
    mock.patchTab('mock-2', { translation: fetching('ja') });

    await mock.invoke('languages:download', { from: 'de' });
    expect(translationOf(mock, 'mock-1')).toEqual(fetching('de'));

    await nextTurn();
    expect(translationOf(mock, 'mock-1')).toEqual(mockTranslated('de'));
    expect(translationOf(mock, 'mock-2')).toEqual(fetching('ja'));
  });

  it('tries a failed download again, and starts none while one is under way or the files are here', async () => {
    const failed = mockWith(withGerman({ kind: 'failed', reason: 'network' }));
    await failed.invoke('languages:download', { from: 'de' });
    expect(pair(failed, 'de')?.files).toEqual({ kind: 'downloading', receivedBytes: 0 });

    const settled: readonly LanguageFiles[] = [
      { kind: 'downloading', receivedBytes: 5 },
      { kind: 'ready' },
    ];
    for (const files of settled) {
      const mock = mockWith(withGerman(files));
      const before = mock.slice('languages');
      await mock.invoke('languages:download', { from: 'de' });
      await nextTurn();
      expect(mock.slice('languages'), files.kind).toBe(before);
    }
  });

  it('cancels a download: nothing of it stays, and the tabs that waited for it go back to what they rested in', async () => {
    const mock = await waitingForGerman();

    await mock.invoke('languages:cancel', { from: 'de' });
    expect(pair(mock, 'de')?.files).toEqual({ kind: 'absent' });
    // mock-1 was offered German, and is again. Oriel could not tell mock-2's language, and still cannot.
    expect(translationOf(mock, 'mock-1')).toEqual(offered('de'));
    expect(translationOf(mock, 'mock-2')).toEqual(NO_TRANSLATION);

    // The download that was stopped never arrives.
    await nextTurn();
    expect(pair(mock, 'de')?.files).toEqual({ kind: 'absent' });
    expect(translationOf(mock, 'mock-1')).toEqual(offered('de'));
    expect(translationOf(mock, 'mock-2')).toEqual(NO_TRANSLATION);
  });

  it('cancels only a download that is under way', async () => {
    const lasting: readonly LanguageFiles[] = [
      { kind: 'absent' },
      { kind: 'ready' },
      { kind: 'failed', reason: 'space' },
    ];
    for (const files of lasting) {
      const mock = mockWith(withGerman(files));
      const before = mock.slice('languages');
      await mock.invoke('languages:cancel', { from: 'de' });
      expect(mock.slice('languages'), files.kind).toBe(before);
    }
  });

  it('removes a language’s files, or what has arrived of them, and keeps “always”', async () => {
    const onDisk: readonly LanguageFiles[] = [
      { kind: 'downloading', receivedBytes: 5 },
      { kind: 'ready' },
      { kind: 'failed', reason: 'mismatch' },
    ];
    for (const files of onDisk) {
      const mock = mockWith(withGerman(files, true));
      await mock.invoke('languages:remove', { from: 'de' });
      expect(pair(mock, 'de'), files.kind).toEqual({
        ...GERMAN,
        files: { kind: 'absent' },
        always: true,
      });
    }

    const absent = mockWith();
    const before = absent.slice('languages');
    await absent.invoke('languages:remove', { from: 'de' });
    expect(absent.slice('languages')).toBe(before);
  });

  it('stops a download it removes: the tabs that waited for it go back to what they rested in', async () => {
    const mock = await waitingForGerman();

    await mock.invoke('languages:remove', { from: 'de' });
    expect(translationOf(mock, 'mock-1')).toEqual(offered('de'));
    expect(translationOf(mock, 'mock-2')).toEqual(NO_TRANSLATION);
    await nextTurn();
    expect(pair(mock, 'de')?.files).toEqual({ kind: 'absent' });
  });

  it('says whether to always translate a language', async () => {
    const mock = mockWith();

    await mock.invoke('languages:always', { from: 'ja', always: true });
    expect(pair(mock, 'ja')).toEqual({ ...JAPANESE, always: true });
    expect(pair(mock, 'de')).toEqual(GERMAN);

    await mock.invoke('languages:always', { from: 'ja', always: false });
    expect(pair(mock, 'ja')).toEqual(JAPANESE);
  });

  it('changes no language from a window that may not change them', async () => {
    const mock = mockWith(withGerman({ kind: 'ready' }, false, false));
    const before = mock.slice('languages');
    await mock.invoke('languages:download', { from: 'ja' });
    await mock.invoke('languages:remove', { from: 'de' });
    await mock.invoke('languages:always', { from: 'de', always: true });
    await nextTurn();
    expect(mock.slice('languages')).toBe(before);

    const under = mockWith(withGerman({ kind: 'downloading', receivedBytes: 5 }, false, false));
    const downloading = under.slice('languages');
    await under.invoke('languages:cancel', { from: 'de' });
    await under.invoke('languages:remove', { from: 'de' });
    expect(under.slice('languages')).toBe(downloading);
  });

  it('does nothing for a language Oriel does not translate', async () => {
    const mock = mockWith(withGerman({ kind: 'downloading', receivedBytes: 5 }));
    const before = mock.slice('languages');
    for (const channel of ['languages:download', 'languages:cancel', 'languages:remove'] as const) {
      await mock.invoke(channel, { from: 'fr' });
    }
    await mock.invoke('languages:always', { from: 'fr', always: true });
    await nextTurn();
    expect(mock.slice('languages')).toBe(before);
  });

  it('refuses a request whose language is no language code, as the main process does', async () => {
    const mock = mockWith();
    const sent = mock.invoke as (channel: string, arg?: unknown) => Promise<unknown>;
    for (const channel of ['languages:download', 'languages:cancel', 'languages:remove']) {
      await expect(sent(channel, { from: 'German' }), channel).rejects.toThrow(
        'the argument is not valid',
      );
    }
    await expect(sent('translation:translate', { id: 'mock-1', from: 'DE' })).rejects.toThrow(
      'the argument is not valid',
    );
    expect(mock.slice('languages')).toBe(MOCK_LANGUAGES);
  });
});

describe('the mock bridge and a tab’s translation', () => {
  it('translates a page at once when the language’s files are here', async () => {
    const mock = mockWith(withGerman({ kind: 'ready' }));
    mock.patchTab('mock-2', { translation: offered('de') });

    await mock.invoke('translation:translate', { id: 'mock-2', from: 'de' });
    expect(translationOf(mock, 'mock-2')).toEqual({
      phase: 'translated',
      from: 'de',
      to: 'en',
      done: 12,
      total: 12,
      partial: false,
      checked: 0,
      changed: 0,
      problem: null,
    });
    expect(translationOf(mock, 'mock-1')).toEqual(NO_TRANSLATION);
  });

  it('fetches the files first when they are not here, and translates the page once they are', async () => {
    const mock = mockWith();
    mock.patchTab('mock-1', { translation: offered('ja') });

    await mock.invoke('translation:translate', { id: 'mock-1', from: 'ja' });
    expect(translationOf(mock, 'mock-1')).toEqual(fetching('ja'));
    expect(pair(mock, 'ja')?.files).toEqual({ kind: 'downloading', receivedBytes: 0 });

    await nextTurn();
    expect(pair(mock, 'ja')?.files).toEqual({ kind: 'ready' });
    expect(translationOf(mock, 'mock-1')).toEqual(mockTranslated('ja'));
  });

  it('waits for a download already under way, and fetches again files whose download failed', async () => {
    const under = mockWith(withGerman({ kind: 'downloading', receivedBytes: 5 }));
    await under.invoke('translation:translate', { id: 'mock-1', from: 'de' });
    expect(translationOf(under, 'mock-1')).toEqual(fetching('de'));
    expect(pair(under, 'de')?.files).toEqual({ kind: 'downloading', receivedBytes: 5 });

    const failed = mockWith(withGerman({ kind: 'failed', reason: 'network' }));
    await failed.invoke('translation:translate', { id: 'mock-1', from: 'de' });
    expect(translationOf(failed, 'mock-1')).toEqual(fetching('de'));
    await nextTurn();
    expect(translationOf(failed, 'mock-1')).toEqual(mockTranslated('de'));
  });

  it('fails for want of files in a window that may fetch none, and fetches nothing', async () => {
    const mock = mockWith({ ...MOCK_LANGUAGES, canChange: false });
    const languages = mock.slice('languages');
    await mock.invoke('translation:translate', { id: 'mock-1', from: 'de' });
    expect(translationOf(mock, 'mock-1')).toEqual({
      ...NO_TRANSLATION,
      phase: 'failed',
      from: 'de',
      problem: 'files',
    });
    await nextTurn();
    expect(mock.slice('languages')).toBe(languages);

    // Files that are here are used there too.
    const ready = mockWith(withGerman({ kind: 'ready' }, false, false));
    await ready.invoke('translation:translate', { id: 'mock-1', from: 'de' });
    expect(translationOf(ready, 'mock-1')).toEqual(mockTranslated('de'));
  });

  it('does nothing for a tab that is not there, or a language Oriel does not translate', async () => {
    const mock = mockWith(withGerman({ kind: 'ready' }));
    const tabs = mock.slice('tabs');
    const languages = mock.slice('languages');

    await mock.invoke('translation:translate', { id: 'mock-9', from: 'de' });
    await mock.invoke('translation:translate', { id: 'mock-1', from: 'fr' });
    await nextTurn();

    expect(mock.slice('tabs')).toBe(tabs);
    expect(mock.slice('languages')).toBe(languages);
  });

  it('leaves a site where the translation stopped twice alone, and tries a failed one again', async () => {
    const mock = mockWith(withGerman({ kind: 'ready' }));
    const stopped = { ...NO_TRANSLATION, phase: 'failed', from: 'de' } as const;
    mock.patchTab('mock-1', { translation: { ...stopped, problem: 'site' } });
    mock.patchTab('mock-2', { translation: { ...stopped, problem: 'engine' } });

    await mock.invoke('translation:translate', { id: 'mock-1', from: 'de' });
    await mock.invoke('translation:translate', { id: 'mock-2', from: 'de' });

    expect(translationOf(mock, 'mock-1')).toEqual({ ...stopped, problem: 'site' });
    expect(translationOf(mock, 'mock-2')).toEqual(mockTranslated('de'));
  });

  it('translates only a page that is offered, not, or failed: never one under way or done', async () => {
    const busy: readonly TabTranslation[] = [
      fetching('ja'),
      { ...NO_TRANSLATION, phase: 'working', from: 'ja', done: 4, total: 9 },
      mockTranslated('ja'),
    ];
    for (const translation of busy) {
      const mock = mockWith(withGerman({ kind: 'ready' }));
      mock.patchTab('mock-1', { translation });
      const tabs = mock.slice('tabs');
      const languages = mock.slice('languages');
      await mock.invoke('translation:translate', { id: 'mock-1', from: 'de' });
      await mock.invoke('translation:translate', { id: 'mock-1', from: 'ja' });
      await nextTurn();
      expect(mock.slice('tabs'), translation.phase).toBe(tabs);
      expect(mock.slice('languages'), translation.phase).toBe(languages);
    }

    // From "Translate from German" on a page whose language Oriel could not tell.
    const unknown = mockWith(withGerman({ kind: 'ready' }));
    await unknown.invoke('translation:translate', { id: 'mock-1', from: 'de' });
    expect(translationOf(unknown, 'mock-1')).toEqual(mockTranslated('de'));
  });

  it('translates only a tab that shows a web page', async () => {
    const mock = createMockBridge({
      urls: ['oriel://newtab/', TIDES],
      slices: { languages: withGerman({ kind: 'ready' }) },
    });
    mock.patchTab('mock-1', { translation: offered('de') });
    const tabs = mock.slice('tabs');
    await mock.invoke('translation:translate', { id: 'mock-1', from: 'de' });
    mock.patchTab('mock-1', { translation: mockTranslated('de') });
    const translated = mock.slice('tabs');
    await mock.invoke('translation:show-original', { id: 'mock-1' });

    expect(tabs.tabs[0]?.translation).toEqual(offered('de'));
    expect(mock.slice('tabs')).toBe(translated);
  });

  it('shows the original of a page that is being translated or was, and offers its language again', async () => {
    for (const phase of ['working', 'translated'] as const) {
      const mock = mockWith();
      mock.patchTab('mock-1', { translation: offered('ja') });
      mock.patchTab('mock-1', {
        translation: { ...NO_TRANSLATION, phase, from: 'ja', done: 4, total: 9 },
      });
      await mock.invoke('translation:show-original', { id: 'mock-1' });
      expect(translationOf(mock, 'mock-1'), phase).toEqual(offered('ja'));
    }
  });

  it('goes back to the language the page was offered in, not the one it was translated from', async () => {
    const mock = mockWith({
      ...MOCK_LANGUAGES,
      pairs: MOCK_LANGUAGES.pairs.map((each) => ({ ...each, files: { kind: 'ready' } })),
    });
    mock.patchTab('mock-1', { translation: offered('de') });
    await mock.invoke('translation:translate', { id: 'mock-1', from: 'ja' });
    expect(translationOf(mock, 'mock-1')).toEqual(mockTranslated('ja'));

    await mock.invoke('translation:show-original', { id: 'mock-1' });
    expect(translationOf(mock, 'mock-1')).toEqual(offered('de'));
  });

  it('shows the original of a page whose language Oriel could not tell, and offers nothing', async () => {
    const mock = mockWith(withGerman({ kind: 'ready' }));
    await mock.invoke('translation:translate', { id: 'mock-1', from: 'de' });
    expect(translationOf(mock, 'mock-1')).toEqual(mockTranslated('de'));

    await mock.invoke('translation:show-original', { id: 'mock-1' });
    expect(translationOf(mock, 'mock-1')).toEqual(NO_TRANSLATION);

    // A page that failed and was tried again rests where it did before.
    mock.patchTab('mock-2', { translation: offered('de') });
    mock.patchTab('mock-2', {
      translation: { ...NO_TRANSLATION, phase: 'failed', from: 'de', problem: 'engine' },
    });
    await mock.invoke('translation:translate', { id: 'mock-2', from: 'de' });
    await mock.invoke('translation:show-original', { id: 'mock-2' });
    expect(translationOf(mock, 'mock-2')).toEqual(offered('de'));
  });

  it('shows no original where nothing was written', async () => {
    const unwritten: readonly TabTranslation[] = [
      NO_TRANSLATION,
      offered('de'),
      fetching('de'),
      { ...NO_TRANSLATION, phase: 'failed', from: 'de', problem: 'page' },
    ];
    for (const translation of unwritten) {
      const mock = mockWith();
      mock.patchTab('mock-1', { translation });
      const tabs = mock.slice('tabs');
      await mock.invoke('translation:show-original', { id: 'mock-1' });
      await mock.invoke('translation:show-original', { id: 'mock-9' });
      expect(mock.slice('tabs'), translation.phase).toBe(tabs);
    }
  });

  it('shows the original of the active tab for the command "Show original"', async () => {
    const mock = mockWith();
    for (const id of ['mock-1', 'mock-2']) {
      mock.patchTab(id, { translation: offered('de') });
      mock.patchTab(id, { translation: mockTranslated('de') });
    }
    await mock.invoke('tab:activate', { id: 'mock-2' });

    await mock.invoke('command:run', { id: 'page.showOriginal' });

    expect(translationOf(mock, 'mock-2')).toEqual(offered('de'));
    expect(translationOf(mock, 'mock-1')).toEqual(mockTranslated('de'));
  });

  it('forgets a translation when the tab goes to another document, as the main process does', async () => {
    const mock = mockWith();
    mock.patchTab('mock-1', { translation: mockTranslated('de') });

    await mock.invoke('nav:go', { id: 'mock-1', url: 'https://notes.example/' });
    expect(translationOf(mock, 'mock-1')).toEqual(NO_TRANSLATION);

    mock.patchTab('mock-1', { translation: offered('de') });
    await mock.invoke('nav:back', { id: 'mock-1' });
    expect(translationOf(mock, 'mock-1')).toEqual(NO_TRANSLATION);

    // What the last document was offered in is forgotten with it.
    mock.patchTab('mock-1', { translation: mockTranslated('de') });
    await mock.invoke('translation:show-original', { id: 'mock-1' });
    expect(translationOf(mock, 'mock-1')).toEqual(NO_TRANSLATION);
  });
});
