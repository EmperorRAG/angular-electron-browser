import {
  type LanguageFiles,
  type LanguagePair,
  type LanguagesState,
  NO_PICTURES,
  NO_TRANSLATION,
  type PictureReader,
  type PicturesPart,
  type TabPictures,
} from '@oriel/contract';
import {
  createMockBridge,
  MOCK_LANGUAGES,
  type MockBridge,
  mockPicturesRead,
  mockTranslated,
} from './mock-bridge';

const TIDES = 'https://tides.example/za/hout-bay';
const RADIO = 'http://radio.example/live';

const JAPANESE_READER = MOCK_LANGUAGES.readers[0] as PictureReader;

const READY: LanguageFiles = { kind: 'ready' };
const ABSENT: LanguageFiles = { kind: 'absent' };

/** A tab whose pictures wait for files of `from`, the part `part` downloading now. */
const fetching = (
  from: string,
  part: PicturesPart | null = 'language',
  lines = 0,
): TabPictures => ({
  ...NO_PICTURES,
  phase: 'fetching',
  from,
  lines,
  part,
});
/**
 * A failure, as the main process has it: no lines and no counts, since it took the document's boxes away. One for
 * want of files names the first part that is missing (`part`).
 */
const failed = (
  problem: TabPictures['problem'],
  part: PicturesPart | null = null,
): TabPictures => ({
  ...NO_PICTURES,
  phase: 'failed',
  from: 'ja',
  problem,
  part,
});

/** A mock with two web pages, mock-1 and mock-2, and the languages as `languages` says. */
function mockWith(languages: LanguagesState = MOCK_LANGUAGES): MockBridge {
  return createMockBridge({ urls: [TIDES, RADIO], slices: { languages } });
}

/** The mock's languages, with the files of Japanese's picture reader and of Japanese itself as given. */
function withJapanese(reader: LanguageFiles, language = ABSENT, canChange = true): LanguagesState {
  return {
    pairs: MOCK_LANGUAGES.pairs.map((pair) =>
      pair.from === 'ja' ? { ...pair, files: language } : pair,
    ),
    readers: [{ ...JAPANESE_READER, files: reader }],
    canChange,
  };
}

const readerOf = (mock: MockBridge, from: string): PictureReader | undefined =>
  mock.slice('languages').readers.find((each) => each.from === from);

const pairOf = (mock: MockBridge, from: string): LanguagePair | undefined =>
  mock.slice('languages').pairs.find((each) => each.from === from);

const picturesOf = (mock: MockBridge, id: string): TabPictures | undefined =>
  mock.slice('tabs').tabs.find((tab) => tab.id === id)?.pictures;

/** Lets the mock take its next turn, as an answer over IPC does: a download under way arrives then. */
const nextTurn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

describe('the mock bridge and the picture readers', () => {
  it('starts with the reader for Japanese, not on this computer, and no tab’s pictures read', () => {
    const mock = createMockBridge({ urls: [TIDES, RADIO] });
    expect(mock.slice('languages').readers).toEqual([
      { from: 'ja', sizeBytes: 160_458_632, files: { kind: 'absent' } },
    ]);
    for (const tab of mock.slice('tabs').tabs) {
      expect(tab.pictures, tab.id).toEqual(NO_PICTURES);
    }
  });

  it('downloads a reader: its files are under way at once, and here on the next turn', async () => {
    const mock = mockWith();
    const pairs = mock.slice('languages').pairs;

    await mock.invoke('readers:download', { from: 'ja' });
    expect(readerOf(mock, 'ja')?.files).toEqual({ kind: 'downloading', receivedBytes: 0 });

    await nextTurn();
    expect(readerOf(mock, 'ja')).toEqual({ ...JAPANESE_READER, files: READY });
    // The language's own files are another download.
    expect(mock.slice('languages').pairs).toBe(pairs);
  });

  it('tries a failed download again, and starts none while one is under way or the files are here', async () => {
    const failedOnce = mockWith(withJapanese({ kind: 'failed', reason: 'network' }));
    await failedOnce.invoke('readers:download', { from: 'ja' });
    expect(readerOf(failedOnce, 'ja')?.files).toEqual({ kind: 'downloading', receivedBytes: 0 });

    const settled: readonly LanguageFiles[] = [{ kind: 'downloading', receivedBytes: 5 }, READY];
    for (const files of settled) {
      const mock = mockWith(withJapanese(files));
      const before = mock.slice('languages');
      await mock.invoke('readers:download', { from: 'ja' });
      await nextTurn();
      expect(mock.slice('languages'), files.kind).toBe(before);
    }
  });

  it('cancels a download: nothing of it stays, and it never arrives', async () => {
    const mock = mockWith();
    await mock.invoke('readers:download', { from: 'ja' });

    await mock.invoke('readers:cancel', { from: 'ja' });
    expect(readerOf(mock, 'ja')?.files).toEqual(ABSENT);

    await nextTurn();
    expect(readerOf(mock, 'ja')?.files).toEqual(ABSENT);
  });

  it('cancels only a download that is under way', async () => {
    const lasting: readonly LanguageFiles[] = [ABSENT, READY, { kind: 'failed', reason: 'space' }];
    for (const files of lasting) {
      const mock = mockWith(withJapanese(files));
      const before = mock.slice('languages');
      await mock.invoke('readers:cancel', { from: 'ja' });
      expect(mock.slice('languages'), files.kind).toBe(before);
    }
  });

  it('removes a reader’s files, or what has arrived of them', async () => {
    const onDisk: readonly LanguageFiles[] = [
      { kind: 'downloading', receivedBytes: 5 },
      READY,
      { kind: 'failed', reason: 'mismatch' },
    ];
    for (const files of onDisk) {
      const mock = mockWith(withJapanese(files, READY));
      await mock.invoke('readers:remove', { from: 'ja' });
      expect(readerOf(mock, 'ja'), files.kind).toEqual(JAPANESE_READER);
      // The language's own files stay.
      expect(pairOf(mock, 'ja')?.files, files.kind).toEqual(READY);
    }

    const absent = mockWith();
    const before = absent.slice('languages');
    await absent.invoke('readers:remove', { from: 'ja' });
    expect(absent.slice('languages')).toBe(before);
  });

  it('changes no reader from a window that may not change them', async () => {
    const ready = mockWith(withJapanese(READY, ABSENT, false));
    const before = ready.slice('languages');
    await ready.invoke('readers:remove', { from: 'ja' });
    await nextTurn();
    expect(ready.slice('languages')).toBe(before);

    const absent = mockWith(withJapanese(ABSENT, ABSENT, false));
    const nothing = absent.slice('languages');
    await absent.invoke('readers:download', { from: 'ja' });
    await nextTurn();
    expect(absent.slice('languages')).toBe(nothing);

    const under = mockWith(withJapanese({ kind: 'downloading', receivedBytes: 5 }, ABSENT, false));
    const downloading = under.slice('languages');
    await under.invoke('readers:cancel', { from: 'ja' });
    await under.invoke('readers:remove', { from: 'ja' });
    expect(under.slice('languages')).toBe(downloading);
  });

  it('does nothing for a language Oriel reads in no picture', async () => {
    const mock = mockWith(withJapanese({ kind: 'downloading', receivedBytes: 5 }));
    const before = mock.slice('languages');
    for (const from of ['de', 'fr']) {
      for (const channel of ['readers:download', 'readers:cancel', 'readers:remove'] as const) {
        await mock.invoke(channel, { from });
      }
    }
    await nextTurn();
    expect(mock.slice('languages')).toBe(before);
  });

  it('refuses a request whose language is no language code, as the main process does', async () => {
    const mock = mockWith();
    const sent = mock.invoke as (channel: string, arg?: unknown) => Promise<unknown>;
    for (const channel of ['readers:download', 'readers:cancel', 'readers:remove']) {
      await expect(sent(channel, { from: 'Japanese' }), channel).rejects.toThrow(
        'the argument is not valid',
      );
    }
    await expect(sent('pictures:translate', { id: 'mock-1', from: 'JA' })).rejects.toThrow(
      'the argument is not valid',
    );
    await expect(sent('pictures:translate', { from: 'ja' })).rejects.toThrow(
      'the argument is not valid',
    );
    expect(mock.slice('languages')).toBe(MOCK_LANGUAGES);
    expect(picturesOf(mock, 'mock-1')).toEqual(NO_PICTURES);
  });
});

describe('the mock bridge and a tab’s pictures', () => {
  it('reads a page’s pictures at once when the reader’s files and the language’s are here', async () => {
    const mock = mockWith(withJapanese(READY, READY));

    await mock.invoke('pictures:translate', { id: 'mock-2', from: 'ja' });
    expect(picturesOf(mock, 'mock-2')).toEqual({
      phase: 'done',
      from: 'ja',
      done: 3,
      total: 3,
      lines: 7,
      skipped: 1,
      more: false,
      problem: null,
      part: null,
    });
    expect(picturesOf(mock, 'mock-2')).toEqual(mockPicturesRead('ja'));
    expect(picturesOf(mock, 'mock-1')).toEqual(NO_PICTURES);
    // The page's own text is another translation.
    expect(mock.slice('tabs').tabs[1]?.translation).toEqual(NO_TRANSLATION);
  });

  it('fetches the language’s files first, then the reader’s, as the main process does, and then reads', async () => {
    const mock = mockWith(withJapanese(ABSENT, ABSENT));
    await mock.invoke('pictures:translate', { id: 'mock-1', from: 'ja' });
    expect(picturesOf(mock, 'mock-1')).toEqual(fetching('ja', 'language'));
    expect(pairOf(mock, 'ja')?.files).toEqual({ kind: 'downloading', receivedBytes: 0 });
    expect(readerOf(mock, 'ja')?.files).toEqual(ABSENT);

    // The tab names the part that is downloading now: the reader's, once the language's are here.
    await nextTurn();
    expect(pairOf(mock, 'ja')?.files).toEqual(READY);
    expect(readerOf(mock, 'ja')?.files).toEqual({ kind: 'downloading', receivedBytes: 0 });
    expect(picturesOf(mock, 'mock-1')).toEqual(fetching('ja', 'reader'));

    await nextTurn();
    expect(readerOf(mock, 'ja')?.files).toEqual(READY);
    expect(picturesOf(mock, 'mock-1')).toEqual(mockPicturesRead('ja'));
    // Only the tab that asked.
    expect(picturesOf(mock, 'mock-2')).toEqual(NO_PICTURES);
  });

  it('fetches only what is missing, and reads the pictures once the reader and the language are both here', async () => {
    const missing: readonly (readonly [LanguageFiles, LanguageFiles, string])[] = [
      [ABSENT, READY, 'reader'],
      [READY, ABSENT, 'language'],
      [{ kind: 'failed', reason: 'network' }, READY, 'reader'],
      [READY, { kind: 'failed', reason: 'network' }, 'language'],
    ];
    for (const [reader, language, fetched] of missing) {
      const label = `${reader.kind} reader, ${language.kind} language`;
      const mock = mockWith(withJapanese(reader, language));

      await mock.invoke('pictures:translate', { id: 'mock-1', from: 'ja' });
      expect(picturesOf(mock, 'mock-1'), label).toEqual(
        fetching('ja', fetched === 'reader' ? 'reader' : 'language'),
      );
      const [under, here] =
        fetched === 'reader'
          ? [readerOf(mock, 'ja')?.files, pairOf(mock, 'ja')?.files]
          : [pairOf(mock, 'ja')?.files, readerOf(mock, 'ja')?.files];
      expect(under, label).toEqual({ kind: 'downloading', receivedBytes: 0 });
      expect(here, label).toEqual(READY);

      await nextTurn();
      expect(readerOf(mock, 'ja')?.files, label).toEqual(READY);
      expect(pairOf(mock, 'ja')?.files, label).toEqual(READY);
      expect(picturesOf(mock, 'mock-1'), label).toEqual(mockPicturesRead('ja'));
    }
  });

  it('never fetches the reader’s files when the language’s download is cancelled', async () => {
    const mock = mockWith(withJapanese(ABSENT, ABSENT));
    await mock.invoke('pictures:translate', { id: 'mock-1', from: 'ja' });
    await mock.invoke('languages:cancel', { from: 'ja' });
    expect(picturesOf(mock, 'mock-1')).toEqual(NO_PICTURES);

    await nextTurn();
    await nextTurn();
    expect(pairOf(mock, 'ja')?.files).toEqual(ABSENT);
    expect(readerOf(mock, 'ja')?.files).toEqual(ABSENT);
    expect(picturesOf(mock, 'mock-1')).toEqual(NO_PICTURES);
  });

  it('reads the pictures of every tab that waited, also when the files came from Settings', async () => {
    const mock = mockWith(withJapanese(READY, ABSENT));
    await mock.invoke('pictures:translate', { id: 'mock-1', from: 'ja' });
    await mock.invoke('pictures:translate', { id: 'mock-2', from: 'ja' });
    expect(picturesOf(mock, 'mock-2')).toEqual(fetching('ja', 'language'));

    await nextTurn();
    expect(picturesOf(mock, 'mock-1')).toEqual(mockPicturesRead('ja'));
    expect(picturesOf(mock, 'mock-2')).toEqual(mockPicturesRead('ja'));

    // The language's download that the person started in Settings ends the wait as well.
    const settings = mockWith(withJapanese(READY, { kind: 'failed', reason: 'network' }));
    settings.patchTab('mock-1', { pictures: fetching('ja') });
    await settings.invoke('languages:download', { from: 'ja' });
    expect(picturesOf(settings, 'mock-1')).toEqual(fetching('ja', 'language'));
    await nextTurn();
    expect(picturesOf(settings, 'mock-1')).toEqual(mockPicturesRead('ja'));
  });

  it('waits for a download already under way', async () => {
    const mock = mockWith(withJapanese({ kind: 'downloading', receivedBytes: 5 }, READY));
    await mock.invoke('pictures:translate', { id: 'mock-1', from: 'ja' });
    expect(picturesOf(mock, 'mock-1')).toEqual(fetching('ja', 'reader'));
    expect(readerOf(mock, 'ja')?.files).toEqual({ kind: 'downloading', receivedBytes: 5 });
  });

  it('fails for want of files in a window that may fetch none, and fetches nothing', async () => {
    // The failure names the first part that is not here, the language's files before the reader's.
    const missing: readonly (readonly [LanguageFiles, LanguageFiles, PicturesPart])[] = [
      [ABSENT, READY, 'reader'],
      [READY, ABSENT, 'language'],
      [ABSENT, ABSENT, 'language'],
      [{ kind: 'failed', reason: 'refused' }, READY, 'reader'],
    ];
    for (const [reader, language, part] of missing) {
      const label = `${reader.kind} reader, ${language.kind} language`;
      const mock = mockWith(withJapanese(reader, language, false));
      const languages = mock.slice('languages');
      await mock.invoke('pictures:translate', { id: 'mock-1', from: 'ja' });
      expect(picturesOf(mock, 'mock-1'), label).toEqual(failed('files', part));
      await nextTurn();
      expect(mock.slice('languages'), label).toBe(languages);
    }

    // Files that are here are used there too.
    const ready = mockWith(withJapanese(READY, READY, false));
    await ready.invoke('pictures:translate', { id: 'mock-1', from: 'ja' });
    expect(picturesOf(ready, 'mock-1')).toEqual(mockPicturesRead('ja'));
  });

  it('does nothing for a tab that is not there or shows no web page, or a language it reads in no picture', async () => {
    const mock = createMockBridge({
      urls: ['oriel://newtab/', TIDES],
      slices: {
        languages: {
          ...withJapanese(READY, READY),
          // A reader for a language Oriel does not translate into English.
          readers: [
            { ...JAPANESE_READER, files: READY },
            { from: 'ko', sizeBytes: 1, files: READY },
          ],
        },
      },
    });
    const tabs = mock.slice('tabs');
    const languages = mock.slice('languages');

    await mock.invoke('pictures:translate', { id: 'mock-1', from: 'ja' });
    await mock.invoke('pictures:translate', { id: 'mock-9', from: 'ja' });
    await mock.invoke('pictures:translate', { id: 'mock-2', from: 'de' });
    await mock.invoke('pictures:translate', { id: 'mock-2', from: 'ko' });
    await nextTurn();

    expect(mock.slice('tabs')).toBe(tabs);
    expect(mock.slice('languages')).toBe(languages);
  });

  it('reads again after a run or a failure, adding the lines; never while one is under way, nor where it stopped twice', async () => {
    const mock = mockWith(withJapanese(READY, READY));
    await mock.invoke('pictures:translate', { id: 'mock-1', from: 'ja' });
    await mock.invoke('pictures:translate', { id: 'mock-1', from: 'ja' });
    expect(picturesOf(mock, 'mock-1')).toEqual(mockPicturesRead('ja', 7));
    expect(picturesOf(mock, 'mock-1')?.lines).toBe(14);

    for (const problem of ['files', 'reader', 'engine', 'page'] as const) {
      mock.patchTab('mock-2', { pictures: failed(problem) });
      await mock.invoke('pictures:translate', { id: 'mock-2', from: 'ja' });
      expect(picturesOf(mock, 'mock-2'), problem).toEqual(mockPicturesRead('ja'));
    }

    const busy: readonly TabPictures[] = [
      fetching('ja'),
      { ...NO_PICTURES, phase: 'working', from: 'ja', done: 1, total: 3 },
      failed('site'),
    ];
    for (const pictures of busy) {
      const each = mockWith(withJapanese(READY, READY));
      each.patchTab('mock-1', { pictures });
      const tabs = each.slice('tabs');
      await each.invoke('pictures:translate', { id: 'mock-1', from: 'ja' });
      await nextTurn();
      expect(each.slice('tabs'), `${pictures.phase} ${pictures.problem}`).toBe(tabs);
    }
  });

  it('reads nothing on a site where the text’s engine stopped twice, and says so, fetching nothing', async () => {
    for (const files of [READY, ABSENT] as const) {
      const mock = mockWith(withJapanese(files, files));
      mock.patchTab('mock-1', {
        translation: { ...NO_TRANSLATION, phase: 'failed', from: 'de', problem: 'site' },
        pictures: { ...mockPicturesRead('ja'), lines: 4 },
      });
      await mock.invoke('pictures:translate', { id: 'mock-1', from: 'ja' });
      await nextTurn();
      // No lines and no counts, as in the main process.
      expect(picturesOf(mock, 'mock-1'), files.kind).toEqual(failed('site'));
      expect(readerOf(mock, 'ja')?.files, files.kind).toEqual(files);
      expect(pairOf(mock, 'ja')?.files, files.kind).toEqual(files);
      // Another tab on another site reads as before.
      await mock.invoke('pictures:translate', { id: 'mock-2', from: 'ja' });
      if (files.kind === 'ready') {
        expect(picturesOf(mock, 'mock-2')).toEqual(mockPicturesRead('ja'));
      }
    }
  });

  it('keeps the lines already shown while it fetches, and none when it fails for want of files', async () => {
    const shown = { ...mockPicturesRead('ja'), lines: 4 };

    const mock = mockWith(withJapanese(ABSENT, READY));
    mock.patchTab('mock-1', { pictures: shown });
    await mock.invoke('pictures:translate', { id: 'mock-1', from: 'ja' });
    expect(picturesOf(mock, 'mock-1')).toEqual(fetching('ja', 'reader', 4));
    await nextTurn();
    expect(picturesOf(mock, 'mock-1')).toEqual(mockPicturesRead('ja', 4));

    const closed = mockWith(withJapanese(ABSENT, READY, false));
    closed.patchTab('mock-1', { pictures: shown });
    await closed.invoke('pictures:translate', { id: 'mock-1', from: 'ja' });
    expect(picturesOf(closed, 'mock-1')).toEqual(failed('files', 'reader'));
  });

  it('sends a tab back to where it was when the download it waits for is cancelled or removed', async () => {
    const before: readonly TabPictures[] = [
      NO_PICTURES,
      { ...mockPicturesRead('ja'), lines: 4 },
      failed('reader'),
    ];
    const stops = [
      ['readers:cancel', ABSENT, READY],
      ['readers:remove', ABSENT, READY],
      ['languages:cancel', READY, ABSENT],
      ['languages:remove', READY, ABSENT],
    ] as const;
    for (const [channel, reader, language] of stops) {
      for (const pictures of before) {
        const label = `${channel} from ${pictures.phase}`;
        const mock = mockWith(withJapanese(reader, language));
        mock.patchTab('mock-1', { pictures });
        await mock.invoke('pictures:translate', { id: 'mock-1', from: 'ja' });
        expect(picturesOf(mock, 'mock-1')?.phase, label).toBe('fetching');

        await mock.invoke(channel, { from: 'ja' });
        expect(picturesOf(mock, 'mock-1'), label).toEqual(pictures);

        // The download that was stopped never arrives, and the tab is not read.
        await nextTurn();
        expect(picturesOf(mock, 'mock-1'), label).toEqual(pictures);
      }
    }
  });

  it('takes the pictures’ text away with "Show original", and stops a run', async () => {
    const shown: readonly TabPictures[] = [
      fetching('ja'),
      { ...NO_PICTURES, phase: 'working', from: 'ja', done: 1, total: 3, lines: 2 },
      mockPicturesRead('ja'),
      { ...mockPicturesRead('ja'), lines: 0 },
      failed('reader'),
    ];
    for (const pictures of shown) {
      const mock = mockWith();
      mock.patchTab('mock-1', { pictures });
      await mock.invoke('translation:show-original', { id: 'mock-1' });
      expect(picturesOf(mock, 'mock-1'), pictures.phase).toEqual(NO_PICTURES);
    }

    // A wait that was stopped so reads nothing when the files arrive.
    const waiting = mockWith(withJapanese(ABSENT, READY));
    await waiting.invoke('pictures:translate', { id: 'mock-1', from: 'ja' });
    await waiting.invoke('translation:show-original', { id: 'mock-1' });
    await nextTurn();
    expect(readerOf(waiting, 'ja')?.files).toEqual(READY);
    expect(picturesOf(waiting, 'mock-1')).toEqual(NO_PICTURES);
  });

  it('takes the page’s translation and its pictures’ text away together, in one change', async () => {
    const mock = mockWith();
    mock.patchTab('mock-1', {
      translation: mockTranslated('ja'),
      pictures: mockPicturesRead('ja'),
    });
    const changes: string[] = [];
    mock.on('state', ({ slice }) => changes.push(slice));

    await mock.invoke('translation:show-original', { id: 'mock-1' });
    expect(changes).toEqual(['tabs']);
    expect(mock.slice('tabs').tabs[0]?.translation).toEqual(NO_TRANSLATION);
    expect(picturesOf(mock, 'mock-1')).toEqual(NO_PICTURES);

    // Pictures read on a page whose text was not translated are taken away all the same.
    mock.patchTab('mock-2', { pictures: mockPicturesRead('ja') });
    await mock.invoke('translation:show-original', { id: 'mock-2' });
    expect(picturesOf(mock, 'mock-2')).toEqual(NO_PICTURES);
  });

  it('leaves alone pictures never asked for, a site where reading stopped twice, and a page that is not a web page', async () => {
    for (const pictures of [NO_PICTURES, failed('site')]) {
      const mock = mockWith();
      mock.patchTab('mock-1', { pictures });
      const tabs = mock.slice('tabs');
      await mock.invoke('translation:show-original', { id: 'mock-1' });
      await mock.invoke('translation:show-original', { id: 'mock-9' });
      expect(mock.slice('tabs'), pictures.phase).toBe(tabs);
    }

    const internal = createMockBridge({ urls: ['oriel://settings/'] });
    internal.patchTab('mock-1', { pictures: mockPicturesRead('ja') });
    const tabs = internal.slice('tabs');
    await internal.invoke('translation:show-original', { id: 'mock-1' });
    expect(internal.slice('tabs')).toBe(tabs);
  });

  it('takes the active tab’s pictures away for the command "Show original"', async () => {
    const mock = mockWith(withJapanese(READY, READY));
    await mock.invoke('pictures:translate', { id: 'mock-1', from: 'ja' });
    await mock.invoke('pictures:translate', { id: 'mock-2', from: 'ja' });
    await mock.invoke('tab:activate', { id: 'mock-2' });

    await mock.invoke('command:run', { id: 'page.showOriginal' });

    expect(picturesOf(mock, 'mock-2')).toEqual(NO_PICTURES);
    expect(picturesOf(mock, 'mock-1')).toEqual(mockPicturesRead('ja'));
  });

  it('forgets a tab’s pictures when it goes to another document, as the main process does', async () => {
    const mock = mockWith(withJapanese(READY, READY));
    await mock.invoke('pictures:translate', { id: 'mock-1', from: 'ja' });

    await mock.invoke('nav:go', { id: 'mock-1', url: 'https://notes.example/' });
    expect(picturesOf(mock, 'mock-1')).toEqual(NO_PICTURES);

    mock.patchTab('mock-1', { pictures: mockPicturesRead('ja') });
    await mock.invoke('nav:back', { id: 'mock-1' });
    expect(picturesOf(mock, 'mock-1')).toEqual(NO_PICTURES);

    // A tab that left the document it waited in is not read when the files arrive.
    const waiting = mockWith(withJapanese(ABSENT, READY));
    await waiting.invoke('pictures:translate', { id: 'mock-1', from: 'ja' });
    await waiting.invoke('nav:go', { id: 'mock-1', url: 'https://notes.example/' });
    await nextTurn();
    expect(picturesOf(waiting, 'mock-1')).toEqual(NO_PICTURES);
  });
});
