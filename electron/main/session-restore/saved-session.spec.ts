import { describe, expect, it } from 'vitest';
import { MAX_URL_LENGTH } from '@oriel/contract';
import {
  MAX_SAVED_ENTRIES,
  MAX_SAVED_TABS,
  MAX_SAVED_TITLE_LENGTH,
  MAX_SAVED_WINDOWS,
  readSavedPlace,
  readSavedSession,
  type SavedBounds,
  type SavedEntry,
  type SavedTab,
  type SavedWindow,
  cascadedBounds,
  keptMaximized,
  toSavedSession,
  visibleBounds,
} from './saved-session';

const entry = (url: string, title = 'Page'): SavedEntry => ({ url, title });
const tab = (
  entries: readonly SavedEntry[],
  index = entries.length - 1,
  options: { pinned?: boolean; active?: boolean } = {},
): SavedTab => ({
  entries,
  index,
  pinned: options.pinned ?? false,
  active: options.active ?? false,
});
const page = (n: number): SavedEntry => entry(`https://tides.example/${n}`, `Tide ${n}`);
const BOUNDS: SavedBounds = { x: 40, y: 60, width: 1200, height: 800 };
const savedWindow = (tabs: readonly unknown[], extra: Record<string, unknown> = {}) => ({
  bounds: BOUNDS,
  maximized: false,
  fullscreen: false,
  tabs,
  ...extra,
});
const session = (...windows: readonly unknown[]) => ({ version: 1, windows });
/** The tabs of the only window that was read back. */
const tabsOf = (value: unknown): readonly SavedTab[] =>
  readSavedSession(value)?.windows[0]?.tabs ?? [];
/** The one tab of the only window, read back from a session that has `raw` as that tab. */
const readTab = (raw: unknown): SavedTab | undefined =>
  readSavedSession(session(savedWindow([raw])))?.windows[0]?.tabs[0];

describe('readSavedSession', () => {
  describe('a session that is whole', () => {
    it('is read back as it was written, through JSON too', () => {
      const windows: SavedWindow[] = [
        {
          bounds: BOUNDS,
          maximized: true,
          fullscreen: false,
          tabs: [
            tab([page(1)], 0, { pinned: true }),
            tab([page(2), entry('oriel://newtab/', 'New tab'), page(3)], 1, { active: true }),
          ],
        },
        {
          bounds: null,
          maximized: false,
          fullscreen: true,
          tabs: [tab([entry('file:///home/sam/notes.html', 'Notes')], 0, { active: true })],
        },
      ];
      const saved = toSavedSession(windows);
      expect(saved).toEqual({ version: 1, windows });
      expect(readSavedSession(saved)).toEqual(saved);
      expect(readSavedSession(JSON.parse(JSON.stringify(saved)))).toEqual(saved);
    });
  });

  describe('what is no session', () => {
    it.each([
      ['nothing', undefined],
      ['null', null],
      ['a number', 42],
      ['text', '{"version":1}'],
      ['a list', [savedWindow([tab([page(1)])])]],
      ['an empty object', {}],
      ['another version', { version: 2, windows: [savedWindow([tab([page(1)])])] }],
      ['a version as text', { version: '1', windows: [savedWindow([tab([page(1)])])] }],
      ['windows that are no list', { version: 1, windows: { 0: savedWindow([tab([page(1)])]) } }],
      ['no window', session()],
      ['only windows that are no windows', session(null, 7, 'window', [], {})],
      [
        'only windows without a tab',
        session(savedWindow([]), savedWindow([null, { entries: [] }])),
      ],
    ])('gives null for %s', (_what, value) => {
      expect(readSavedSession(value)).toBeNull();
    });

    it('reads only what the object holds itself, never its prototype', () => {
      const inherited = Object.create(session(savedWindow([tab([page(1)])]))) as unknown;
      expect(readSavedSession(inherited)).toBeNull();
      const smuggled: unknown = JSON.parse(
        `{"version":1,"__proto__":{"windows":[${JSON.stringify(savedWindow([tab([page(1)])]))}]}}`,
      );
      expect(readSavedSession(smuggled)).toBeNull();
    });

    it('never throws, whatever it is given', () => {
      const trap = new Proxy(
        {},
        {
          get: () => {
            throw new Error('trap');
          },
          getOwnPropertyDescriptor: () => {
            throw new Error('trap');
          },
        },
      );
      const getter = {
        version: 1,
        get windows(): unknown {
          throw new Error('getter');
        },
      };
      for (const value of [trap, getter, session(trap), session(savedWindow([trap]))]) {
        expect(() => readSavedSession(value)).not.toThrow();
        expect(readSavedSession(value)).toBeNull();
      }
    });
  });

  describe('windows', () => {
    it(`keeps the last ${MAX_SAVED_WINDOWS} windows that hold a tab: the ones used last, in their order`, () => {
      const windows = Array.from({ length: MAX_SAVED_WINDOWS + 5 }, (_, n) =>
        savedWindow([tab([page(n)])]),
      );
      const read = readSavedSession(session(...windows, null, savedWindow([])));
      expect(read?.windows).toHaveLength(MAX_SAVED_WINDOWS);
      expect(read?.windows.map((each) => each.tabs[0]?.entries[0]?.url)).toEqual(
        Array.from({ length: MAX_SAVED_WINDOWS }, (_, n) => `https://tides.example/${n + 5}`),
      );
    });

    it('reads no more windows than it keeps, however many the file lists', () => {
      let read = 0;
      const counted = (n: number): unknown => ({
        ...savedWindow([tab([page(n)])]),
        get tabs() {
          read += 1;
          return [tab([page(n)])];
        },
      });
      const windows = Array.from({ length: MAX_SAVED_WINDOWS * 50 }, (_, n) => counted(n));
      expect(readSavedSession(session(...windows))?.windows).toHaveLength(MAX_SAVED_WINDOWS);
      expect(read).toBe(MAX_SAVED_WINDOWS);
    });

    it('drops a window that is malformed, and keeps the others', () => {
      const read = readSavedSession(
        session(
          { bounds: BOUNDS, tabs: 'many' },
          savedWindow([tab([page(1)])]),
          savedWindow([tab([entry('javascript:alert(1)')])]),
        ),
      );
      expect(read?.windows).toHaveLength(1);
    });

    it('takes being maximized or in full screen only from a true value', () => {
      const read = readSavedSession(
        session(
          savedWindow([tab([page(1)])], { maximized: true, fullscreen: true }),
          savedWindow([tab([page(1)])], { maximized: 'yes', fullscreen: 1 }),
          savedWindow([tab([page(1)])], { maximized: undefined, fullscreen: null }),
        ),
      );
      expect(read?.windows.map((each) => [each.maximized, each.fullscreen])).toEqual([
        [true, true],
        [false, false],
        [false, false],
      ]);
    });

    describe('bounds', () => {
      const boundsOf = (bounds: unknown): SavedBounds | null | undefined =>
        readSavedSession(session(savedWindow([tab([page(1)])], { bounds })))?.windows[0]?.bounds;

      it('keeps whole numbers, with room enough, wherever the window was', () => {
        expect(boundsOf(BOUNDS)).toEqual(BOUNDS);
        expect(boundsOf({ x: -1920, y: -40, width: 200, height: 200 })).toEqual({
          x: -1920,
          y: -40,
          width: 200,
          height: 200,
        });
        // What else the object holds is not passed on.
        expect(boundsOf({ ...BOUNDS, screen: 2 })).toEqual(BOUNDS);
      });

      it.each([
        ['missing', undefined],
        ['null', null],
        ['no object', [40, 60, 1200, 800]],
        ['narrower than a window may be', { ...BOUNDS, width: 199 }],
        ['lower than a window may be', { ...BOUNDS, height: 0 }],
        ['of a negative size', { ...BOUNDS, width: -1200 }],
        ['not whole', { ...BOUNDS, x: 40.5 }],
        ['endless', { ...BOUNDS, width: Infinity }],
        ['no number', { ...BOUNDS, y: Number.NaN }],
        ['written as text', { ...BOUNDS, x: '40' }],
        ['without a field', { x: 40, y: 60, width: 1200 }],
        ['beyond what a number holds exactly', { ...BOUNDS, x: 2 ** 53 }],
      ])('opens the window at the default place when they are %s', (_what, bounds) => {
        const read = readSavedSession(session(savedWindow([tab([page(1)])], { bounds })));
        expect(read?.windows[0]?.bounds).toBeNull();
        expect(read?.windows[0]?.tabs).toHaveLength(1);
      });
    });
  });

  describe('tabs', () => {
    it(`keeps the first ${MAX_SAVED_TABS} tabs of a window`, () => {
      const tabs = Array.from({ length: MAX_SAVED_TABS + 20 }, (_, n) => tab([page(n)]));
      const read = tabsOf(session(savedWindow([null, ...tabs])));
      expect(read).toHaveLength(MAX_SAVED_TABS);
      expect(read.at(-1)?.entries[0]?.url).toBe(`https://tides.example/${MAX_SAVED_TABS - 1}`);
    });

    it.each([
      ['no object', 'https://tides.example/'],
      ['a list', [page(1)]],
      ['without entries', { index: 0, pinned: false, active: true }],
      ['with entries that are no list', { entries: page(1), index: 0 }],
      ['with no entry at all', tab([])],
      ['with no entry that may load', tab([entry('javascript:alert(1)'), entry('data:,x')])],
    ])('drops a tab %s', (_what, raw) => {
      expect(tabsOf(session(savedWindow([raw, tab([page(1)])])))).toHaveLength(1);
    });

    it('puts the pinned tabs first, each group in the order it had', () => {
      const read = tabsOf(
        session(
          savedWindow([
            tab([page(1)]),
            tab([page(2)], 0, { pinned: true }),
            tab([page(3)]),
            tab([page(4)], 0, { pinned: true }),
          ]),
        ),
      );
      expect(read.map((each) => [each.entries[0]?.title, each.pinned])).toEqual([
        ['Tide 2', true],
        ['Tide 4', true],
        ['Tide 1', false],
        ['Tide 3', false],
      ]);
    });

    it('takes being pinned or active only from a true value', () => {
      const read = readTab({ entries: [page(1)], index: 0, pinned: 'true', active: 1 });
      expect(read?.pinned).toBe(false);
      // The only tab is active all the same.
      expect(read?.active).toBe(true);
    });

    describe('the active tab', () => {
      const activeOf = (tabs: readonly SavedTab[]): (string | undefined)[] =>
        tabsOf(session(savedWindow(tabs)))
          .filter((each) => each.active)
          .map((each) => each.entries[0]?.title);

      it('is the one that says so', () => {
        expect(activeOf([tab([page(1)]), tab([page(2)], 0, { active: true })])).toEqual(['Tide 2']);
      });

      it('is the first tab when none says so', () => {
        expect(activeOf([tab([page(1)]), tab([page(2)])])).toEqual(['Tide 1']);
      });

      it('is the first that says so when several do, pinned tabs going first', () => {
        expect(
          activeOf([
            tab([page(1)], 0, { active: true }),
            tab([page(2)], 0, { active: true, pinned: true }),
            tab([page(3)], 0, { active: true }),
          ]),
        ).toEqual(['Tide 2']);
      });

      it('is the first tab when the one that said so was dropped', () => {
        expect(
          activeOf([
            tab([page(1)]),
            tab([entry('javascript:alert(1)')], 0, { active: true }),
            tab([page(3)]),
          ]),
        ).toEqual(['Tide 1']);
      });
    });
  });

  describe('entries', () => {
    it.each([
      ['a page on the web', 'https://tides.example/hout-bay?day=2#noon'],
      ['a page without encryption', 'http://127.0.0.1:4321/hello'],
      ['a file', 'file:///home/sam/notes.html'],
      ['the new tab page', 'oriel://newtab/'],
      ['a page of the browser', 'oriel://settings/privacy'],
      ['an empty page', 'about:blank'],
    ])('keeps %s', (_what, url) => {
      expect(readTab(tab([entry(url)]))?.entries).toEqual([entry(url)]);
    });

    it.each([
      ['a script', 'javascript:alert(1)'],
      ['a page made of its own address', 'data:text/html,<p>hi</p>'],
      ['the window UI', 'oriel://chrome/'],
      ['an Oriel page that does not exist', 'oriel://secrets/'],
      ['a page of another browser', 'chrome://settings'],
      ['a page only a page may make', 'blob:https://tides.example/0f3a'],
      ['an address of another app', 'mailto:sam@tides.example'],
      ['an address of the system', 'ms-msdt:/id'],
      ['an address that cannot be read', 'http://'],
      ['no address', ''],
      ['an address longer than one may be', `https://tides.example/${'x'.repeat(MAX_URL_LENGTH)}`],
    ])('drops %s', (_what, url) => {
      expect(readTab(tab([entry(url), page(1)]))?.entries).toEqual([page(1)]);
    });

    it.each([
      ['an address that is no text', { url: 42, title: 'Page' }],
      ['no address', { title: 'Page' }],
      ['no object', 'https://tides.example/'],
      ['null', null],
    ])('drops an entry with %s', (_what, raw) => {
      expect(readTab({ entries: [raw, page(1)], index: 1 })?.entries).toEqual([page(1)]);
    });

    it(`keeps at most ${MAX_SAVED_ENTRIES} entries, around the one on show`, () => {
      const entries = Array.from({ length: 120 }, (_, n) => page(n));
      const middle = readTab(tab(entries, 60));
      expect(middle?.entries).toHaveLength(MAX_SAVED_ENTRIES);
      expect(middle?.entries[0]).toEqual(page(35));
      expect(middle?.entries[middle.index]).toEqual(page(60));

      const first = readTab(tab(entries, 3));
      expect(first?.entries[0]).toEqual(page(0));
      expect(first?.entries[first.index]).toEqual(page(3));

      const last = readTab(tab(entries, 119));
      expect(last?.entries.at(-1)).toEqual(page(119));
      expect(last?.entries[last.index]).toEqual(page(119));
      expect(last?.index).toBe(MAX_SAVED_ENTRIES - 1);
    });

    describe('the entry on show', () => {
      const shown = (raw: unknown): SavedEntry | undefined => {
        const read = readTab(raw);
        return read?.entries[read.index];
      };
      const three = [page(0), page(1), page(2)];

      it.each([
        ['before the first', -5, 0],
        ['after the last', 9, 2],
        ['a part of an entry', 1.7, 1],
      ])('is clamped when its index is %s', (_what, index, expected) => {
        expect(shown({ entries: three, index })).toEqual(three[expected]);
      });

      it.each([
        ['missing', undefined],
        ['no number', Number.NaN],
        ['endless', Infinity],
        ['text', '1'],
      ])('is the last entry when its index is %s', (_what, index) => {
        expect(shown({ entries: three, index })).toEqual(page(2));
      });

      it('stays the same page when entries before it are dropped', () => {
        const read = readTab(tab([entry('javascript:1'), page(1), entry('data:,2'), page(3)], 3));
        expect(read?.entries).toEqual([page(1), page(3)]);
        expect(read?.index).toBe(1);
      });

      it('is the page before when it was dropped itself, or the first page after when none is before', () => {
        expect(shown(tab([page(0), page(1), entry('javascript:2'), page(3)], 2))).toEqual(page(1));
        expect(shown(tab([entry('javascript:0'), entry('data:,1'), page(2), page(3)], 1))).toEqual(
          page(2),
        );
      });
    });

    describe('titles', () => {
      it(`are cut at ${MAX_SAVED_TITLE_LENGTH} characters, never in the middle of one`, () => {
        const long = readTab(tab([entry(page(1).url, 'x'.repeat(5000))]));
        expect(long?.entries[0]?.title).toBe('x'.repeat(MAX_SAVED_TITLE_LENGTH));

        const face = String.fromCodePoint(0x1f600);
        const split = readTab(tab([entry(page(1).url, `${'a'.repeat(1023)}${face}`)]));
        expect(split?.entries[0]?.title).toBe('a'.repeat(1023));
      });

      it.each([undefined, null, 42, ['Page']])('are empty when the one saved is %j', (title) => {
        expect(readTab({ entries: [{ url: page(1).url, title }], index: 0 })?.entries).toEqual([
          { url: page(1).url, title: '' },
        ]);
      });
    });

    // What a page held is one sealed piece of Chromium's. It can hold a password a form sent, and it names
    // files the restored page would be let read: none of it is read back, and so none of it is written.
    describe('page state', () => {
      it.each([
        ['base64 text, as Electron gives it', 'AAECAwQF+/9='],
        ['long', 'A'.repeat(300_000)],
        ['not base64', 'not base64!'],
        ['a number', 42],
        ['an object', { scroll: 10 }],
      ])('is never kept (%s), and the entry stays', (_what, pageState) => {
        const read = readTab({
          entries: [{ url: page(1).url, title: 'Tide 1', pageState }],
          index: 0,
        })?.entries[0];
        expect(read).toEqual(page(1));
        expect(Object.keys(read ?? {})).toEqual(['url', 'title']);
      });

      it('keeps nothing else an entry holds either', () => {
        const read = readTab({
          entries: [
            { url: page(1).url, title: 'Tide 1', referrer: 'https://x.example/', post: 'p=1' },
          ],
          index: 0,
        })?.entries[0];
        expect(Object.keys(read ?? {})).toEqual(['url', 'title']);
      });
    });
  });
});

describe('toSavedSession', () => {
  it('stamps the version on the windows', () => {
    const windows = [savedWindow([tab([page(1)], 0, { active: true })])] as SavedWindow[];
    expect(toSavedSession(windows)).toEqual({ version: 1, windows });
    expect(toSavedSession([])).toEqual({ version: 1, windows: [] });
  });
});

describe('readSavedPlace', () => {
  const placed = (place: unknown, version: unknown = 1) => ({ version, windows: [], place });

  it('is read back as it was written, through JSON too, with or without windows', () => {
    const place = { bounds: BOUNDS, maximized: true };
    expect(readSavedPlace(toSavedSession([], place))).toEqual(place);
    const written: unknown = JSON.parse(
      JSON.stringify(toSavedSession([savedWindow([tab([page(1)])]) as SavedWindow], place)),
    );
    expect(readSavedPlace(written)).toEqual(place);
    expect(readSavedSession(written)?.windows).toHaveLength(1);
  });

  it('is not written when there is none', () => {
    expect(toSavedSession([])).toEqual({ version: 1, windows: [] });
    expect(readSavedPlace(toSavedSession([]))).toBeNull();
  });

  it('keeps bounds only as a window keeps them, and being maximized only from a true value', () => {
    expect(readSavedPlace(placed({ bounds: BOUNDS, maximized: 'yes' }))).toEqual({
      bounds: BOUNDS,
      maximized: false,
    });
    expect(readSavedPlace(placed({ bounds: { ...BOUNDS, width: 12.5 }, maximized: true }))).toEqual(
      { bounds: null, maximized: true },
    );
    expect(readSavedPlace(placed({ bounds: { ...BOUNDS, height: 10 }, maximized: true }))).toEqual({
      bounds: null,
      maximized: true,
    });
  });

  it('is nothing when it says nothing usable, or the file is of another version', () => {
    expect(readSavedPlace(placed({ bounds: null, maximized: false }))).toBeNull();
    expect(readSavedPlace(placed({ bounds: 'everywhere' }))).toBeNull();
    expect(readSavedPlace(placed({ bounds: BOUNDS, maximized: true }, 2))).toBeNull();
    for (const value of [undefined, null, 7, 'place', [], {}, placed(null), placed([BOUNDS])]) {
      expect(readSavedPlace(value)).toBeNull();
    }
  });

  it('reads only what the object holds itself, and never throws', () => {
    const inherited: unknown = Object.create({ version: 1, place: { bounds: BOUNDS } });
    expect(readSavedPlace(inherited)).toBeNull();
    const hostile = new Proxy(
      {},
      {
        getOwnPropertyDescriptor() {
          throw new Error('no');
        },
      },
    );
    expect(readSavedPlace(hostile)).toBeNull();
  });
});

describe('visibleBounds', () => {
  const PRIMARY: SavedBounds = { x: 0, y: 25, width: 1920, height: 1055 };
  const LEFT: SavedBounds = { x: -1440, y: 0, width: 1440, height: 900 };

  it('leaves a window that is on a screen where it is', () => {
    expect(visibleBounds(BOUNDS, [PRIMARY])).toEqual(BOUNDS);
    expect(visibleBounds({ x: -1200, y: 100, width: 800, height: 600 }, [PRIMARY, LEFT])).toEqual({
      x: -1200,
      y: 100,
      width: 800,
      height: 600,
    });
  });

  it('moves a window that reaches past the edges back onto the screen', () => {
    expect(visibleBounds({ x: 1700, y: 900, width: 800, height: 600 }, [PRIMARY])).toEqual({
      x: 1120,
      y: 480,
      width: 800,
      height: 600,
    });
    expect(visibleBounds({ x: 100, y: 0, width: 800, height: 600 }, [PRIMARY])).toEqual({
      x: 100,
      y: 25,
      width: 800,
      height: 600,
    });
  });

  it('shrinks a window larger than the screen to fit it', () => {
    expect(visibleBounds({ x: -50, y: -50, width: 3000, height: 2000 }, [PRIMARY])).toEqual(
      PRIMARY,
    );
  });

  it('puts a window on the screen it overlaps most; the first listed when two tie', () => {
    // 200 pixels across lie on the left screen, 600 on the primary one.
    expect(visibleBounds({ x: -200, y: 100, width: 800, height: 600 }, [LEFT, PRIMARY])).toEqual({
      x: 0,
      y: 100,
      width: 800,
      height: 600,
    });
    const twins: SavedBounds[] = [
      { x: 0, y: 0, width: 1000, height: 800 },
      { x: 1000, y: 0, width: 1000, height: 800 },
    ];
    expect(visibleBounds({ x: 600, y: 0, width: 800, height: 600 }, twins)).toEqual({
      x: 200,
      y: 0,
      width: 800,
      height: 600,
    });
  });

  it('opens a window on no screen there is now at the default place', () => {
    expect(visibleBounds({ x: 4000, y: 100, width: 800, height: 600 }, [PRIMARY])).toBeNull();
    // Touching an edge is not being on the screen.
    expect(visibleBounds({ x: 1920, y: 100, width: 800, height: 600 }, [PRIMARY])).toBeNull();
    expect(visibleBounds(BOUNDS, [])).toBeNull();
  });

  it.each([
    ['too small', { ...BOUNDS, width: 100 }],
    ['not whole', { ...BOUNDS, x: 0.5 }],
    ['no number', { ...BOUNDS, height: Number.NaN }],
    ['endless', { ...BOUNDS, width: Infinity }],
  ])('opens a window whose bounds are %s at the default place', (_what, bounds) => {
    expect(visibleBounds(bounds, [PRIMARY])).toBeNull();
  });

  it('keeps a window inside a work area that is not whole, in whole numbers', () => {
    expect(
      visibleBounds({ x: 900, y: 0, width: 400, height: 300 }, [
        { x: 0.5, y: 24.6, width: 1000, height: 700.2 },
      ]),
    ).toEqual({ x: 600, y: 25, width: 400, height: 300 });
  });

  it('shrinks a window below the smallest size when the screen itself is smaller', () => {
    expect(visibleBounds(BOUNDS, [{ x: 0, y: 0, width: 160, height: 120 }])).toEqual({
      x: 0,
      y: 0,
      width: 160,
      height: 120,
    });
  });

  it('passes over work areas that have no room or are no numbers', () => {
    const odd = [
      { x: 0, y: 0, width: 0, height: 800 },
      { x: Number.NaN, y: 0, width: 1000, height: 800 },
      null,
      { x: 0, y: 0, width: -1000, height: -800 },
    ] as unknown as SavedBounds[];
    expect(visibleBounds(BOUNDS, odd)).toBeNull();
    expect(visibleBounds(BOUNDS, [...odd, PRIMARY])).toEqual(BOUNDS);
  });
});

describe('cascadedBounds', () => {
  const SCREEN: SavedBounds = { x: 0, y: 25, width: 1440, height: 875 };
  const SECOND_SCREEN: SavedBounds = { x: 1440, y: 0, width: 1920, height: 1080 };
  const STEP = 24;

  it('is a step down and across, as large as the window it is opened from', () => {
    expect(cascadedBounds({ x: 100, y: 100, width: 800, height: 600 }, [SCREEN], STEP)).toEqual({
      x: 124,
      y: 124,
      width: 800,
      height: 600,
    });
  });

  it('may end exactly at the edges of the screen', () => {
    const from = { x: 1440 - 800 - STEP, y: 25 + 875 - 600 - STEP, width: 800, height: 600 };
    expect(cascadedBounds(from, [SCREEN], STEP)).toEqual({ ...from, x: 640, y: 300 });
  });

  it.each<[string, SavedBounds]>([
    ['past the right edge', { x: 1440 - 800 - STEP + 1, y: 100, width: 800, height: 600 }],
    ['past the bottom edge', { x: 100, y: 25 + 875 - 600 - STEP + 1, width: 800, height: 600 }],
    ['past both', { x: 640, y: 300, width: 800, height: 600 }],
  ])('starts again at the top left of the screen when the step would go %s', (_where, from) => {
    expect(cascadedBounds(from, [SCREEN], STEP)).toEqual({ x: 0, y: 25, width: 800, height: 600 });
  });

  it('never ends where it started, so a row of windows walks across the screen again and again', () => {
    let at: SavedBounds = { x: 0, y: 25, width: 800, height: 600 };
    const seen = new Set<string>();
    for (let n = 0; n < 40; n += 1) {
      const next = cascadedBounds(at, [SCREEN], STEP);
      expect(next).not.toEqual(at);
      expect(next.x + next.width).toBeLessThanOrEqual(1440);
      expect(next.y + next.height).toBeLessThanOrEqual(900);
      seen.add(`${next.x},${next.y}`);
      at = next;
    }
    // 11 steps fit before the bottom edge, and then it is back at the corner.
    expect(seen.size).toBe(12);
  });

  it('keeps to the screen the window is on', () => {
    const from = { x: 1440 + 1920 - 800 - 10, y: 100, width: 800, height: 600 };
    expect(cascadedBounds(from, [SCREEN, SECOND_SCREEN], STEP)).toEqual({
      x: 1440,
      y: 0,
      width: 800,
      height: 600,
    });
  });

  it('only moves a window that is on no screen, or whose bounds are no bounds', () => {
    const off = { x: 9000, y: 9000, width: 800, height: 600 };
    expect(cascadedBounds(off, [SCREEN], STEP)).toEqual({ ...off, x: 9024, y: 9024 });
    expect(cascadedBounds(off, [], STEP)).toEqual({ ...off, x: 9024, y: 9024 });
    const none = { x: 10, y: 10, width: 0, height: 0 };
    expect(cascadedBounds(none, [SCREEN], STEP)).toEqual({ ...none, x: 34, y: 34 });
  });
});

describe('keptMaximized', () => {
  const at = (maximized: boolean, minimized = false, fullscreen = false) => ({
    maximized,
    minimized,
    fullscreen,
  });

  it('is what the window says while it is neither minimized nor in full screen', () => {
    expect(keptMaximized(at(true), false)).toBe(true);
    expect(keptMaximized(at(false), true)).toBe(false);
  });

  it('is what the window was before, while it is minimized or in full screen', () => {
    // A maximized window says it is not, once it is in the dock or has the whole screen.
    expect(keptMaximized(at(false, true), true)).toBe(true);
    expect(keptMaximized(at(false, false, true), true)).toBe(true);
    expect(keptMaximized(at(false, true, true), true)).toBe(true);
    expect(keptMaximized(at(false, true), false)).toBe(false);
    expect(keptMaximized(at(false, false, true), false)).toBe(false);
  });
});
