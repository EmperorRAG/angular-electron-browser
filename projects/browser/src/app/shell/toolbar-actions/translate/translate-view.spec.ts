import {
  type LanguagePair,
  type LanguagesState,
  NO_PICTURES,
  NO_TRANSLATION,
  type PictureReader,
  type TabPictures,
  type TabTranslation,
} from '@oriel/contract';
import {
  picturesNews,
  picturesRead,
  type PicturesSeen,
  type TranslateFacts,
  translateView,
} from './translate-view';

const TAB = 'tab-1';

const GERMAN: LanguagePair = {
  from: 'de',
  to: 'en',
  sizeBytes: 24_000_000,
  files: { kind: 'ready' },
  always: false,
};
const JAPANESE: LanguagePair = {
  from: 'ja',
  to: 'en',
  sizeBytes: 31_000_000,
  files: { kind: 'ready' },
  always: false,
};
const READER: PictureReader = { from: 'ja', sizeBytes: 160_000_000, files: { kind: 'ready' } };

interface Given {
  readonly translation?: Partial<TabTranslation>;
  readonly pictures?: Partial<TabPictures>;
  readonly reader?: Partial<PictureReader> | null;
  readonly japanese?: Partial<LanguagePair> | null;
  readonly canChange?: boolean;
  readonly privateWindow?: boolean;
}

/**
 * The facts of a German page whose text was not translated, with the picture reader for Japanese and Japanese
 * itself on the computer, each changed by `given`. A size is written as its bytes in brackets, so that a test
 * sees which sizes were added up.
 */
function facts(given: Given = {}): TranslateFacts {
  const languages: LanguagesState = {
    pairs: [GERMAN, ...(given.japanese === null ? [] : [{ ...JAPANESE, ...given.japanese }])],
    readers: given.reader === null ? [] : [{ ...READER, ...given.reader }],
    canChange: given.canChange ?? true,
  };
  return {
    tabId: TAB,
    translation: { ...NO_TRANSLATION, phase: 'offered', from: 'de', ...given.translation },
    pictures: { ...NO_PICTURES, ...given.pictures },
    languages,
    privateWindow: given.privateWindow ?? false,
    bytes: (bytes) => `[${bytes}]`,
  };
}

/** The popup's part for the pictures, with each button as its words and what it asks for. */
function pictures(given: Given = {}) {
  const part = translateView(facts(given)).pictures;
  return (
    part && { ...part, buttons: part.buttons.map(({ label, request }) => ({ label, request })) }
  );
}

const readJapanese = { channel: 'pictures:translate', arg: { id: TAB, from: 'ja' } } as const;
const showOriginal = { channel: 'translation:show-original', arg: { id: TAB } } as const;

describe('translateView, the part for the pictures', () => {
  it('is not there where Oriel reads no pictures and has read none on the page', () => {
    expect(pictures({ reader: null })).toBeNull();
    // A reader whose language Oriel does not translate is no use: a picture's text could not be translated.
    expect(pictures({ japanese: null })).toBeNull();
  });

  it("leaves the part for the page's own text as it was", () => {
    const withPictures = translateView(facts());
    const without = translateView(facts({ reader: null }));
    expect({ ...withPictures, pictures: null }).toEqual(without);
    expect(withPictures.buttons.map((button) => button.label)).toEqual(['Translate']);
  });

  describe('where nothing was asked, or a run is done', () => {
    it('offers to translate the pictures when the reader and the language are here', () => {
      expect(pictures()).toEqual({
        lines: [],
        progress: null,
        buttons: [{ label: 'Translate pictures from Japanese', request: readJapanese }],
      });
      expect(translateView(facts()).pictures?.buttons[0]?.look).toBe('outlined');
    });

    it("offers it also where Oriel cannot tell the page's language", () => {
      const view = translateView(facts({ translation: { phase: 'none', from: null } }));
      expect(view.lines).toEqual(['Oriel cannot tell which language this page is in.']);
      expect(view.pictures?.buttons.map((button) => button.label)).toEqual([
        'Translate pictures from Japanese',
      ]);
    });

    it('offers to download first what is missing, and says its size', () => {
      const download = (bytes: number) => [
        {
          label: `Download the picture reader for Japanese ([${bytes}]) and translate pictures`,
          request: readJapanese,
        },
      ];
      expect(pictures({ reader: { files: { kind: 'absent' } } })?.buttons).toEqual(
        download(160_000_000),
      );
      expect(pictures({ japanese: { files: { kind: 'absent' } } })?.buttons).toEqual(
        download(31_000_000),
      );
      expect(
        pictures({
          reader: { files: { kind: 'failed', reason: 'network' } },
          japanese: { files: { kind: 'downloading', receivedBytes: 5 } },
        })?.buttons,
      ).toEqual(download(191_000_000));
    });

    it('says why pictures cannot be read where nothing may be fetched, and offers nothing', () => {
      expect(
        pictures({ reader: { files: { kind: 'absent' } }, canChange: false, privateWindow: true }),
      ).toEqual({
        lines: [
          'Pictures in Japanese cannot be read here: the picture reader is not on this computer. A private window downloads nothing.',
        ],
        progress: null,
        buttons: [],
      });
      expect(pictures({ reader: { files: { kind: 'absent' } }, canChange: false })?.lines).toEqual([
        'Pictures in Japanese cannot be read here: the picture reader is not on this computer. Oriel cannot save files on this computer.',
      ]);
      // The reader is here, and the language is not.
      expect(
        pictures({ japanese: { files: { kind: 'absent' } }, canChange: false, privateWindow: true })
          ?.lines,
      ).toEqual([
        'Pictures in Japanese cannot be read here: Japanese is not on this computer. A private window downloads nothing.',
      ]);
    });

    it('reads pictures in a private window with the files that are here', () => {
      expect(pictures({ canChange: false, privateWindow: true })?.buttons).toEqual([
        { label: 'Translate pictures from Japanese', request: readJapanese },
      ]);
    });

    for (const phase of ['fetching', 'working'] as const) {
      it(`offers no button while the page's text is ${phase}, and still says what cannot be read`, () => {
        expect(pictures({ translation: { phase } })).toBeNull();
        expect(
          pictures({ translation: { phase }, reader: { files: { kind: 'absent' } } }),
        ).toBeNull();
        expect(
          pictures({
            translation: { phase },
            reader: { files: { kind: 'absent' } },
            canChange: false,
            privateWindow: true,
          }),
        ).toEqual({
          lines: [
            'Pictures in Japanese cannot be read here: the picture reader is not on this computer. A private window downloads nothing.',
          ],
          progress: null,
          buttons: [],
        });
      });
    }

    it('counts what a run read and translated, and offers to read again and to show the original', () => {
      expect(
        pictures({ pictures: { phase: 'done', from: 'ja', done: 12, total: 12, lines: 30 } }),
      ).toEqual({
        lines: ['12 pictures read. 30 lines are translated on this page.'],
        progress: null,
        buttons: [
          { label: 'Translate pictures from Japanese', request: readJapanese },
          { label: 'Show original', request: showOriginal },
        ],
      });
      expect(
        pictures({ pictures: { phase: 'done', from: 'ja', done: 1, total: 1, lines: 1 } })?.lines,
      ).toEqual(['1 picture read. 1 line is translated on this page.']);
    });

    it('says how many pictures could not be read, and that the page has more', () => {
      expect(
        pictures({
          pictures: {
            phase: 'done',
            from: 'ja',
            done: 24,
            total: 24,
            lines: 1_200,
            skipped: 2,
            more: true,
          },
        })?.lines,
      ).toEqual([
        '22 pictures read. 1,200 lines are translated on this page.',
        '2 pictures could not be read.',
        'This page has more pictures. Press again to read the next ones.',
      ]);
      expect(
        pictures({
          pictures: { phase: 'done', from: 'ja', done: 3, total: 3, skipped: 1, lines: 7 },
        })?.lines,
      ).toEqual([
        '2 pictures read. 7 lines are translated on this page.',
        '1 picture could not be read.',
      ]);
    });

    it('says when it found no pictures, and that some may still be loading', () => {
      expect(pictures({ pictures: { phase: 'done', from: 'ja' } })).toEqual({
        lines: [
          'Oriel found no pictures to read on this page. If some are still loading, press again.',
        ],
        progress: null,
        buttons: [{ label: 'Translate pictures from Japanese', request: readJapanese }],
      });
    });

    it('says when it found no more pictures, with the lines on the page, and offers "Show original"', () => {
      // Lines of an earlier run of this document still show.
      expect(pictures({ pictures: { phase: 'done', from: 'ja', lines: 17 } })).toEqual({
        lines: ['Oriel found no more pictures to read. 17 lines are translated on this page.'],
        progress: null,
        buttons: [
          { label: 'Translate pictures from Japanese', request: readJapanese },
          { label: 'Show original', request: showOriginal },
        ],
      });
      expect(pictures({ pictures: { phase: 'done', from: 'ja', lines: 1 } })?.lines).toEqual([
        'Oriel found no more pictures to read. 1 line is translated on this page.',
      ]);
    });

    it('offers "Show original" once, with the page\'s translation', () => {
      const view = translateView(
        facts({
          translation: { phase: 'translated' },
          pictures: { phase: 'done', from: 'ja', done: 2, total: 2, lines: 3 },
        }),
      );
      expect(view.buttons.map((button) => button.label)).toEqual(['Show original']);
      expect(view.pictures?.buttons.map((button) => button.label)).toEqual([
        'Translate pictures from Japanese',
      ]);
    });

    it("keeps the counts after a run while the page's text is written, without a button", () => {
      expect(
        pictures({
          translation: { phase: 'working' },
          pictures: { phase: 'done', from: 'ja', done: 2, total: 2, lines: 3 },
        }),
      ).toEqual({
        lines: ['2 pictures read. 3 lines are translated on this page.'],
        progress: null,
        buttons: [],
      });
    });
  });

  describe('while the files are fetched', () => {
    const fetching = { phase: 'fetching', from: 'ja' } as const;

    const cancelLanguage = { channel: 'languages:cancel', arg: { from: 'ja' } } as const;
    const cancelReader = { channel: 'readers:cancel', arg: { from: 'ja' } } as const;

    it("shows how far the language's files have got, which come first, and cancels their download", () => {
      const part = translateView(
        facts({
          pictures: fetching,
          reader: { files: { kind: 'absent' } },
          japanese: { files: { kind: 'downloading', receivedBytes: 15_500_000 } },
        }),
      ).pictures;
      expect(part).toEqual({
        lines: ['Downloading the picture reader for Japanese…'],
        progress: {
          label: 'Downloading the picture reader for Japanese',
          percent: 50,
          valueText: '[15500000] of [31000000]',
        },
        buttons: [{ label: 'Cancel download', request: cancelLanguage, look: 'text' }],
      });
    });

    it("follows the reader's files once the language's are here, and cancels theirs", () => {
      const part = pictures({
        pictures: fetching,
        reader: { files: { kind: 'downloading', receivedBytes: 40_000_000 } },
      });
      expect(part?.progress).toEqual({
        label: 'Downloading the picture reader for Japanese',
        percent: 25,
        valueText: '[40000000] of [160000000]',
      });
      expect(part?.buttons).toEqual([{ label: 'Cancel download', request: cancelReader }]);
    });

    it('follows the one that is downloading now, the language first', () => {
      const downloading = (receivedBytes: number) => ({
        files: { kind: 'downloading', receivedBytes } as const,
      });
      const cases: readonly (readonly [
        string,
        Given,
        typeof cancelLanguage | typeof cancelReader,
      ])[] = [
        // Both arrive, the reader's for Settings: the language's come first all the same.
        ['both', { reader: downloading(1), japanese: downloading(2) }, cancelLanguage],
        // Nothing arrives yet: the language's are fetched first, or the reader's once those are here.
        [
          'neither',
          { reader: { files: { kind: 'absent' } }, japanese: { files: { kind: 'absent' } } },
          cancelLanguage,
        ],
        ['the reader next', { reader: { files: { kind: 'absent' } } }, cancelReader],
        // The reader's arrive for Settings while the language's wait their turn.
        [
          'the reader only',
          { reader: downloading(1), japanese: { files: { kind: 'absent' } } },
          cancelReader,
        ],
        [
          'a failed language',
          { japanese: { files: { kind: 'failed', reason: 'network' } } },
          cancelLanguage,
        ],
      ];
      for (const [label, given, cancel] of cases) {
        const part = pictures({ ...given, pictures: fetching });
        expect(part?.buttons, label).toEqual([{ label: 'Cancel download', request: cancel }]);
        expect(part?.progress?.valueText, label).toMatch(
          cancel === cancelLanguage ? / of \[31000000\]$/ : / of \[160000000\]$/,
        );
      }
    });

    it("shows the download also while the page's text is written", () => {
      expect(
        pictures({ translation: { phase: 'working' }, pictures: fetching })?.buttons.map(
          (button) => button.label,
        ),
      ).toEqual(['Cancel download']);
    });
  });

  describe('while pictures are read', () => {
    it('names the picture in work, and offers "Show original"', () => {
      expect(pictures({ pictures: { phase: 'working', from: 'ja', done: 3, total: 12 } })).toEqual({
        lines: ['Reading picture 4 of 12…'],
        progress: null,
        buttons: [{ label: 'Show original', request: showOriginal }],
      });
      // The first picture takes seconds: never "0 of 4".
      expect(
        pictures({ pictures: { phase: 'working', from: 'ja', done: 0, total: 4 } })?.lines,
      ).toEqual(['Reading picture 1 of 4…']);
      // Never past the last, once it went through them all.
      expect(
        pictures({ pictures: { phase: 'working', from: 'ja', done: 1_200, total: 1_200 } })?.lines,
      ).toEqual(['Reading picture 1,200 of 1,200…']);
      // The list has not come yet.
      expect(pictures({ pictures: { phase: 'working', from: 'ja' } })?.lines).toEqual([
        'Reading pictures…',
      ]);
    });

    it('offers "Show original" once, where the page\'s text is translated too', () => {
      for (const phase of ['working', 'translated'] as const) {
        const view = translateView(
          facts({ translation: { phase }, pictures: { phase: 'working', from: 'ja', total: 2 } }),
        );
        expect(view.buttons.map((button) => button.label)).toEqual(['Show original']);
        expect(view.pictures?.buttons).toEqual([]);
      }
    });
  });

  describe('after a failure', () => {
    const failed = (problem: TabPictures['problem'], given: Given = {}) =>
      pictures({ ...given, pictures: { phase: 'failed', from: 'ja', problem } });
    const again = [{ label: 'Try pictures again', request: readJapanese }];

    it('says why, and offers to try again where that can help', () => {
      expect(failed('files')).toEqual({
        lines: ['The picture reader for Japanese could not be downloaded.'],
        progress: null,
        buttons: again,
      });
      expect(failed('reader')).toEqual({
        lines: ['Reading the pictures stopped.'],
        progress: null,
        buttons: again,
      });
      expect(failed('engine')).toEqual({
        lines: ['Translating the pictures stopped.'],
        progress: null,
        buttons: again,
      });
      expect(failed('page')).toEqual({
        lines: ["This page's pictures could not be read."],
        progress: null,
        buttons: [],
      });
      expect(failed('site')).toEqual({
        lines: [
          'Translating pictures stopped twice on this site. It stays off here until Oriel is started again.',
        ],
        progress: null,
        buttons: [],
      });
    });

    it("names the language where its files are what stopped the run, in the words of the page's part", () => {
      const failedFiles = { kind: 'failed', reason: 'network' } as const;
      const absent = { kind: 'absent' } as const;
      const language = 'Japanese could not be downloaded.';
      const reader = 'The picture reader for Japanese could not be downloaded.';
      const cases: readonly (readonly [Given, string])[] = [
        // Main fetches the language's files first: the reader's were never asked for.
        [{ japanese: { files: failedFiles }, reader: { files: absent } }, language],
        [{ japanese: { files: failedFiles } }, language],
        // The language's files went while the reader's are here, as when they are removed during a run.
        [{ japanese: { files: absent } }, language],
        [
          {
            japanese: { files: failedFiles },
            reader: { files: { kind: 'downloading', receivedBytes: 1 } },
          },
          language,
        ],
        // The reader's files are to blame wherever they failed, and where neither is here.
        [{ reader: { files: failedFiles } }, reader],
        [{ japanese: { files: failedFiles }, reader: { files: failedFiles } }, reader],
        [{ japanese: { files: absent }, reader: { files: absent } }, reader],
        [{}, reader],
      ];
      for (const [given, line] of cases) {
        expect(failed('files', given), JSON.stringify(given)).toEqual({
          lines: [line],
          progress: null,
          buttons: again,
        });
      }
    });

    it('offers no "Try pictures again" for files that may not be fetched, and says why', () => {
      expect(
        failed('files', {
          reader: { files: { kind: 'absent' } },
          canChange: false,
          privateWindow: true,
        }),
      ).toEqual({
        lines: [
          'Pictures in Japanese cannot be read here: the picture reader is not on this computer. A private window downloads nothing.',
        ],
        progress: null,
        buttons: [],
      });
    });

    it('offers no "Try pictures again" while the page\'s text is written', () => {
      expect(failed('reader', { translation: { phase: 'working' } })?.buttons).toEqual([]);
      expect(failed('files', { translation: { phase: 'fetching' } })?.buttons).toEqual([]);
    });

    it('takes the language of the reader where main named none', () => {
      expect(
        pictures({ pictures: { phase: 'failed', from: null, problem: 'files' } })?.lines,
      ).toEqual(['The picture reader for Japanese could not be downloaded.']);
    });
  });

  describe("on a site where the text's engine stopped twice", () => {
    const siteOff = { phase: 'failed', problem: 'site' } as const;

    it('offers nothing, and says nothing of what is missing', () => {
      expect(pictures({ translation: siteOff })).toBeNull();
      expect(pictures({ translation: siteOff, reader: { files: { kind: 'absent' } } })).toBeNull();
      expect(
        pictures({
          translation: siteOff,
          reader: { files: { kind: 'absent' } },
          canChange: false,
          privateWindow: true,
        }),
      ).toBeNull();
      expect(translateView(facts({ translation: siteOff })).lines).toEqual([
        'Translation stopped twice on this site. It stays off here until Oriel is started again.',
      ]);
    });

    it("says once that the site is off, in the page's part", () => {
      expect(
        pictures({
          translation: siteOff,
          pictures: { phase: 'failed', from: 'ja', problem: 'site' },
        }),
      ).toBeNull();
    });

    it('still says what a run did, and offers to take its text away, but not to read again', () => {
      expect(
        pictures({
          translation: siteOff,
          pictures: { phase: 'done', from: 'ja', done: 2, total: 2, lines: 3 },
        }),
      ).toEqual({
        lines: ['2 pictures read. 3 lines are translated on this page.'],
        progress: null,
        buttons: [{ label: 'Show original', request: showOriginal }],
      });
      expect(
        pictures({
          translation: siteOff,
          pictures: { phase: 'failed', from: 'ja', problem: 'reader' },
        }),
      ).toEqual({ lines: ['Reading the pictures stopped.'], progress: null, buttons: [] });
    });
  });
});

describe('picturesRead', () => {
  it('counts the pictures a run went through, but for those it could not read', () => {
    expect(picturesRead({ ...NO_PICTURES, done: 12, total: 12, skipped: 2 })).toBe(10);
    expect(picturesRead(NO_PICTURES)).toBe(0);
  });
});

describe('picturesNews', () => {
  const seen = (patch: Partial<PicturesSeen> = {}): PicturesSeen => ({
    tabId: TAB,
    url: 'https://example.org/',
    phase: 'working',
    from: 'ja',
    read: 0,
    ...patch,
  });

  it('says once that the pictures were translated, that none was read, or that reading stopped', () => {
    expect(picturesNews(seen(), seen({ phase: 'done', read: 3 }))).toBe(
      'Pictures translated from Japanese',
    );
    expect(picturesNews(seen(), seen({ phase: 'done', read: 0 }))).toBe('No pictures were read');
    expect(picturesNews(seen(), seen({ phase: 'failed' }))).toBe('Reading pictures stopped');
    expect(picturesNews(seen({ phase: 'fetching' }), seen({ phase: 'failed' }))).toBe(
      'Reading pictures stopped',
    );
  });

  it('says nothing of progress, of a start, or of the original shown again', () => {
    expect(picturesNews(seen({ read: 1 }), seen({ read: 2 }))).toBeNull();
    expect(
      picturesNews(seen({ phase: 'done', read: 2 }), seen({ phase: 'done', read: 3 })),
    ).toBeNull();
    expect(picturesNews(seen({ phase: 'none' }), seen({ phase: 'fetching' }))).toBeNull();
    expect(picturesNews(seen({ phase: 'fetching' }), seen())).toBeNull();
    expect(picturesNews(seen({ phase: 'done', read: 2 }), seen({ phase: 'none' }))).toBeNull();
  });

  it('says nothing at the first look, for another tab, or for a tab that went to another page', () => {
    expect(picturesNews(undefined, seen({ phase: 'done', read: 3 }))).toBeNull();
    expect(picturesNews(seen({ tabId: 'other' }), seen({ phase: 'done', read: 3 }))).toBeNull();
    expect(
      picturesNews(seen({ url: 'https://example.org/next' }), seen({ phase: 'done', read: 3 })),
    ).toBeNull();
  });
});
