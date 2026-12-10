import {
  type LanguageFailure,
  type LanguageFiles,
  type LanguagePair,
  type LanguagesState,
  NO_PICTURES,
  NO_TRANSLATION,
  type PictureReader,
  type PicturesPart,
  type TabPictures,
  type TabState,
  type TabTranslation,
} from '@oriel/contract';
import {
  joinNews,
  picturesNews,
  picturesRead,
  type PicturesSeen,
  picturesSeen,
  type TranslateFacts,
  translateView,
  translationNews,
  type TranslationSeen,
  translationSeen,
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

    it('offers to download first what is missing, names it, and says its size', () => {
      const download = (label: string) => [{ label, request: readJapanese }];
      expect(pictures({ reader: { files: { kind: 'absent' } } })?.buttons).toEqual(
        download('Download the picture reader for Japanese ([160000000]) and translate pictures'),
      );
      expect(pictures({ japanese: { files: { kind: 'absent' } } })?.buttons).toEqual(
        download('Download Japanese ([31000000]) and translate pictures'),
      );
      expect(
        pictures({
          reader: { files: { kind: 'failed', reason: 'network' } },
          japanese: { files: { kind: 'downloading', receivedBytes: 5 } },
        })?.buttons,
      ).toEqual(
        download('Download Japanese and its picture reader ([191000000]) and translate pictures'),
      );
    });

    it('names the part over every combination of the language and the reader: here, missing, failed', () => {
      const states: readonly (readonly [string, LanguageFiles])[] = [
        ['here', { kind: 'ready' }],
        ['missing', { kind: 'absent' }],
        ['failed', { kind: 'failed', reason: 'refused' }],
      ];
      const labels: Readonly<Record<string, string>> = {
        'here here': 'Translate pictures from Japanese',
        'here missing':
          'Download the picture reader for Japanese ([160000000]) and translate pictures',
        'here failed':
          'Download the picture reader for Japanese ([160000000]) and translate pictures',
        'missing here': 'Download Japanese ([31000000]) and translate pictures',
        'failed here': 'Download Japanese ([31000000]) and translate pictures',
        'missing missing':
          'Download Japanese and its picture reader ([191000000]) and translate pictures',
        'missing failed':
          'Download Japanese and its picture reader ([191000000]) and translate pictures',
        'failed missing':
          'Download Japanese and its picture reader ([191000000]) and translate pictures',
        'failed failed':
          'Download Japanese and its picture reader ([191000000]) and translate pictures',
      };
      for (const [languageIs, language] of states) {
        for (const [readerIs, reader] of states) {
          const label = `${languageIs} ${readerIs}`;
          expect(
            pictures({ japanese: { files: language }, reader: { files: reader } })?.buttons,
            label,
          ).toEqual([{ label: labels[label], request: readJapanese }]);
        }
      }
    });

    it('says the sizes of the plan for Japanese: 45.9 MB, 160.5 MB and both, 206.4 MB', () => {
      const megabytes = (bytes: number): string => `${(bytes / 1_000_000).toFixed(1)} MB`;
      const japanese = (language: LanguageFiles, reader: LanguageFiles) =>
        translateView({
          ...facts({
            japanese: { sizeBytes: 45_905_120, files: language },
            reader: { sizeBytes: 160_458_632, files: reader },
          }),
          bytes: megabytes,
        }).pictures?.buttons.map((button) => button.label);
      const absent = { kind: 'absent' } as const;
      const ready = { kind: 'ready' } as const;
      expect(japanese(absent, ready)).toEqual([
        'Download Japanese (45.9 MB) and translate pictures',
      ]);
      expect(japanese(ready, absent)).toEqual([
        'Download the picture reader for Japanese (160.5 MB) and translate pictures',
      ]);
      expect(japanese(absent, absent)).toEqual([
        'Download Japanese and its picture reader (206.4 MB) and translate pictures',
      ]);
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
      // Neither is here: the first part main would fetch is named, the language's.
      expect(
        pictures({
          japanese: { files: { kind: 'absent' } },
          reader: { files: { kind: 'absent' } },
          canChange: false,
          privateWindow: true,
        })?.lines,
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
        lines: ['Downloading Japanese… The picture reader for Japanese comes next.'],
        progress: {
          label: 'Downloading Japanese',
          percent: 50,
          valueText: '[15500000] of [31000000]',
        },
        buttons: [{ label: 'Cancel download', request: cancelLanguage, look: 'text' }],
      });
    });

    it('names the part main says is downloading, and what comes next', () => {
      const downloading = { kind: 'downloading', receivedBytes: 1 } as const;
      const absent = { kind: 'absent' } as const;
      const cases: readonly (readonly [PicturesPart, Given, string, string])[] = [
        // Both parts are missing: the language's come first, and the line says the reader's come next.
        [
          'language',
          { japanese: { files: downloading }, reader: { files: absent } },
          'Downloading Japanese… The picture reader for Japanese comes next.',
          'Downloading Japanese',
        ],
        // Only the language's are missing.
        [
          'language',
          { japanese: { files: downloading } },
          'Downloading Japanese…',
          'Downloading Japanese',
        ],
        // Then the reader's.
        [
          'reader',
          { reader: { files: downloading } },
          'Downloading the picture reader for Japanese…',
          'Downloading the picture reader for Japanese',
        ],
        // Main's word goes before what the files say: both arrive, the reader's for Settings.
        [
          'reader',
          { japanese: { files: downloading }, reader: { files: downloading } },
          'Downloading the picture reader for Japanese…',
          'Downloading the picture reader for Japanese',
        ],
      ];
      for (const [part, given, line, label] of cases) {
        const view = pictures({ ...given, pictures: { ...fetching, part } });
        expect(view?.lines, line).toEqual([line]);
        expect(view?.progress?.label, line).toBe(label);
        expect(view?.buttons, line).toEqual([
          {
            label: 'Cancel download',
            request: part === 'language' ? cancelLanguage : cancelReader,
          },
        ]);
      }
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
      const language = 'Japanese could not be downloaded. The connection was lost.';
      const reader = 'The picture reader for Japanese could not be downloaded.';
      const readerLost = `${reader} The connection was lost.`;
      const cases: readonly (readonly [Given, string])[] = [
        // Main fetches the language's files first: the reader's were never asked for.
        [{ japanese: { files: failedFiles }, reader: { files: absent } }, language],
        [{ japanese: { files: failedFiles } }, language],
        // The language's files went while the reader's are here, as when they are removed during a run.
        [{ japanese: { files: absent } }, 'Japanese could not be downloaded.'],
        [
          {
            japanese: { files: failedFiles },
            reader: { files: { kind: 'downloading', receivedBytes: 1 } },
          },
          language,
        ],
        // The reader's files are to blame wherever they failed, and where neither is here.
        [{ reader: { files: failedFiles } }, readerLost],
        [{ japanese: { files: failedFiles }, reader: { files: failedFiles } }, readerLost],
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

    it('names the part main says failed, and why, in each of the six reasons', () => {
      const reasons: readonly (readonly [LanguageFailure, string])[] = [
        ['network', 'The connection was lost.'],
        ['refused', 'The server would not give the files.'],
        ['gone', 'The server no longer offers the files.'],
        ['mismatch', 'The files that arrived were not the right ones, so they were deleted.'],
        ['space', 'The disk has too little free space for the files.'],
        ['disk', 'The files could not be saved.'],
      ];
      for (const [reason, words] of reasons) {
        const files = { kind: 'failed', reason } as const;
        expect(
          pictures({
            japanese: { files },
            reader: { files: { kind: 'absent' } },
            pictures: { phase: 'failed', from: 'ja', problem: 'files', part: 'language' },
          }),
          reason,
        ).toEqual({
          lines: [`Japanese could not be downloaded. ${words}`],
          progress: null,
          buttons: again,
        });
        expect(
          pictures({
            reader: { files },
            pictures: { phase: 'failed', from: 'ja', problem: 'files', part: 'reader' },
          })?.lines,
          reason,
        ).toEqual([`The picture reader for Japanese could not be downloaded. ${words}`]);
      }
    });

    it("goes by main's part before what the files say", () => {
      // Both failed, the language's first: main stopped at the language, and names it.
      const failedFiles = { kind: 'failed', reason: 'refused' } as const;
      expect(
        pictures({
          japanese: { files: failedFiles },
          reader: { files: { kind: 'failed', reason: 'network' } },
          pictures: { phase: 'failed', from: 'ja', problem: 'files', part: 'language' },
        })?.lines,
      ).toEqual(['Japanese could not be downloaded. The server would not give the files.']);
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

describe("translateView, the part for the page's own text", () => {
  it('says why the language could not be downloaded, after one request', () => {
    const view = translateView(
      facts({
        translation: { phase: 'failed', from: 'ja', problem: 'files' },
        japanese: { files: { kind: 'failed', reason: 'refused' } },
      }),
    );
    expect(view.lines).toEqual([
      'Japanese could not be downloaded. The server would not give the files.',
    ]);
    expect(view.buttons.map((button) => button.label)).toEqual(['Try again']);
    // Files that did not fail, as when the download was stopped, have no reason to say.
    expect(
      translateView(
        facts({
          translation: { phase: 'failed', from: 'ja', problem: 'files' },
          japanese: { files: { kind: 'absent' } },
        }),
      ).lines,
    ).toEqual(['Japanese could not be downloaded.']);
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
    problem: null,
    part: null,
    reason: null,
    waiting: false,
    ...patch,
  });

  it('names the part that could not be downloaded, and why', () => {
    const fetching = seen({ phase: 'fetching' });
    const files = { phase: 'failed', problem: 'files' } as const;
    expect(picturesNews(fetching, seen({ ...files, part: 'language', reason: 'refused' }))).toBe(
      'Japanese could not be downloaded. The server would not give the files',
    );
    expect(picturesNews(fetching, seen({ ...files, part: 'reader', reason: 'gone' }))).toBe(
      'The picture reader for Japanese could not be downloaded. The server no longer offers the files',
    );
    expect(picturesNews(fetching, seen({ ...files, part: 'reader' }))).toBe(
      'The picture reader for Japanese could not be downloaded',
    );
    // A failure of another kind, or one whose part is not known, is said as before.
    expect(picturesNews(fetching, seen({ ...files }))).toBe('Reading pictures stopped');
    expect(picturesNews(seen(), seen({ phase: 'failed', problem: 'engine' }))).toBe(
      'Reading pictures stopped',
    );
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

describe('what a screen reader is told of a failed download', () => {
  /** A tab of the facts, as the state has it: only what the news reads of it. */
  const tab = (given: Given): TabState => {
    const { translation, pictures } = facts(given);
    return { id: TAB, url: 'https://example.org/', translation, pictures } as TabState;
  };
  const languagesOf = (given: Given): LanguagesState => facts(given).languages;

  it("takes the part from main, or from the files where main named none, and the reason from that part's files", () => {
    const refused = { kind: 'failed', reason: 'refused' } as const;
    const given: Given = {
      japanese: { files: refused },
      reader: { files: { kind: 'absent' } },
      pictures: { phase: 'failed', from: 'ja', problem: 'files', part: 'language' },
    };
    expect(picturesSeen(tab(given), languagesOf(given))).toEqual({
      tabId: TAB,
      url: 'https://example.org/',
      phase: 'failed',
      from: 'ja',
      read: 0,
      problem: 'files',
      part: 'language',
      reason: 'refused',
      waiting: false,
    });
    const guessed: Given = { ...given, pictures: { ...given.pictures, part: null } };
    expect(picturesSeen(tab(guessed), languagesOf(guessed))).toMatchObject({
      part: 'language',
      reason: 'refused',
    });
    // A run that stopped for another reason names no part.
    const engine: Given = { pictures: { phase: 'failed', from: 'ja', problem: 'engine' } };
    expect(picturesSeen(tab(engine), languagesOf(engine))).toMatchObject({
      part: null,
      reason: null,
    });
  });

  it("says the page's language could not be downloaded, and why", () => {
    const refused: Given = {
      translation: { phase: 'failed', from: 'ja', problem: 'files' },
      japanese: { files: { kind: 'failed', reason: 'refused' } },
    };
    const now = translationSeen(tab(refused), languagesOf(refused));
    expect(now).toEqual({
      tabId: TAB,
      url: 'https://example.org/',
      phase: 'failed',
      from: 'ja',
      problem: 'files',
      reason: 'refused',
      waiting: false,
    });
    const before: TranslationSeen = { ...now, phase: 'fetching', problem: null, reason: null };
    expect(translationNews(before, now)).toBe(
      'Japanese could not be downloaded. The server would not give the files',
    );
    expect(translationNews(before, { ...now, reason: null })).toBe(
      'Japanese could not be downloaded',
    );
    expect(translationNews(before, { ...now, problem: 'engine', reason: null })).toBe(
      'Translation stopped',
    );
  });

  it("waits for the files' word when the tab's failure comes before the languages slice says why", () => {
    // Main publishes the tab and the languages as two messages: here the tab has failed while Japanese's files
    // still say they arrive.
    const early: Given = {
      translation: { phase: 'failed', from: 'ja', problem: 'files' },
      japanese: { files: { kind: 'downloading', receivedBytes: 1000 } },
    };
    const late: Given = { ...early, japanese: { files: { kind: 'failed', reason: 'network' } } };
    const fetching: TranslationSeen = {
      ...translationSeen(tab(late), languagesOf(late)),
      phase: 'fetching',
      problem: null,
      reason: null,
    };
    const waiting = translationSeen(tab(early), languagesOf(early));
    expect(waiting).toMatchObject({ reason: null, waiting: true });
    expect(translationNews(fetching, waiting)).toBeNull();
    const said = translationSeen(tab(late), languagesOf(late));
    expect(translationNews(waiting, said)).toBe(
      'Japanese could not be downloaded. The connection was lost',
    );
    // Said once: the next look of the same failure is no news.
    expect(translationNews(said, said)).toBeNull();
    // Files that stop arriving without a reason end the wait too, and the failure is said without one.
    const gone: Given = { ...early, japanese: { files: { kind: 'absent' } } };
    expect(translationNews(waiting, translationSeen(tab(gone), languagesOf(gone)))).toBe(
      'Japanese could not be downloaded',
    );
    // Another page ends the wait without a word.
    expect(translationNews(waiting, { ...said, url: 'https://example.org/next' })).toBeNull();
  });

  it('waits in the same way for the files of the part a pictures run stopped at', () => {
    const early: Given = {
      japanese: { files: { kind: 'ready' } },
      reader: { files: { kind: 'downloading', receivedBytes: 1000 } },
      pictures: { phase: 'failed', from: 'ja', problem: 'files', part: 'reader' },
    };
    const late: Given = { ...early, reader: { files: { kind: 'failed', reason: 'gone' } } };
    const fetching: PicturesSeen = {
      ...picturesSeen(tab(late), languagesOf(late)),
      phase: 'fetching',
      problem: null,
      part: null,
      reason: null,
    };
    const waiting = picturesSeen(tab(early), languagesOf(early));
    expect(waiting).toMatchObject({ part: 'reader', reason: null, waiting: true });
    expect(picturesNews(fetching, waiting)).toBeNull();
    const said = picturesSeen(tab(late), languagesOf(late));
    expect(picturesNews(waiting, said)).toBe(
      'The picture reader for Japanese could not be downloaded. The server no longer offers the files',
    );
    expect(picturesNews(said, said)).toBeNull();
  });
});

describe('joinNews', () => {
  it('joins the news of the text and of the pictures as sentences', () => {
    expect(joinNews(['Translated from Japanese', 'Pictures translated from Japanese'])).toBe(
      'Translated from Japanese. Pictures translated from Japanese',
    );
    expect(joinNews([null, 'No pictures were read'])).toBe('No pictures were read');
    expect(joinNews([null, null])).toBeNull();
  });

  it("says once what both say: the text and the pictures waited for the same language's files", () => {
    const failed: Given = {
      translation: { phase: 'failed', from: 'ja', problem: 'files' },
      japanese: { files: { kind: 'failed', reason: 'refused' } },
      reader: { files: { kind: 'absent' } },
      pictures: { phase: 'failed', from: 'ja', problem: 'files', part: 'language' },
    };
    const { translation, pictures } = facts(failed);
    const tabOf = { id: TAB, url: 'https://example.org/', translation, pictures } as TabState;
    const languages = facts(failed).languages;
    const text = translationSeen(tabOf, languages);
    const inPictures = picturesSeen(tabOf, languages);
    const words = joinNews([
      translationNews({ ...text, phase: 'fetching', problem: null, reason: null }, text),
      picturesNews(
        { ...inPictures, phase: 'fetching', problem: null, part: null, reason: null },
        inPictures,
      ),
    ]);
    expect(words).toBe('Japanese could not be downloaded. The server would not give the files');
  });
});
