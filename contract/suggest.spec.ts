import { describe, expect, it } from 'vitest';

import type {
  OriBookmark,
  OriSuggestion,
  OriTabSuggestion,
} from '../projects/oriel-ui/src/lib/models';
import { MAX_URL_LENGTH } from './guards';
import { resolveNavigation, searchUrl } from './navigation';
import type { HistoryIndexEntry } from './history';
import {
  MAX_SUGGESTIONS,
  MAX_TAB_SUGGESTIONS,
  suggest,
  type SuggestSources,
  type SuggestTab,
} from './suggest';

const TEMPLATE = 'https://search.example/?q=%s';
const DOCS = 'https://docs.example/guide/signals';

const visit = (url: string, title = '', score = 100): HistoryIndexEntry => ({ url, title, score });
const bookmark = (url: string, title = ''): OriBookmark => ({ id: `b:${url}`, title, url });
const folder = (title: string, children: readonly OriBookmark[]): OriBookmark => ({
  id: `f:${title}`,
  title,
  children,
});
const tab = (id: string, url: string, title = ''): SuggestTab => ({ id, title, url });
const sources = (
  history: readonly HistoryIndexEntry[] = [],
  bookmarks: readonly OriBookmark[] = [],
  tabs: readonly SuggestTab[] = [],
  activeTabId: string | null = null,
): SuggestSources => ({ history, bookmarks, searchTemplate: TEMPLATE, tabs, activeTabId });

const isPage = (entry: OriSuggestion): boolean =>
  entry.kind === 'history' || entry.kind === 'bookmark';
/** The bookmarks and history entries offered, without what Enter does. */
const pages = (text: string, from: SuggestSources, limit?: number): readonly OriSuggestion[] =>
  suggest(text, from, limit).filter(isPage);
const addresses = (text: string, from: SuggestSources, limit?: number): readonly string[] =>
  pages(text, from, limit).map((entry) => entry.url);
const searchEntry = (words: string): OriSuggestion => ({
  id: 'ori-suggest-search',
  kind: 'search',
  title: `${words} — search`,
  url: searchUrl(words, TEMPLATE),
});

describe('suggest: what Enter does comes first', () => {
  it.each(['', '   ', '\t\n'])('offers nothing for blank text %j', (text) => {
    expect(suggest(text, sources([visit(DOCS, 'Signals guide')]))).toEqual([]);
  });

  it('offers a search for words', () => {
    expect(suggest('tide times', sources())).toEqual([
      {
        id: 'ori-suggest-search',
        kind: 'search',
        title: 'tide times — search',
        url: 'https://search.example/?q=tide%20times',
      },
    ]);
  });

  it('offers the address, then a search for the same text', () => {
    expect(suggest('example.com', sources())).toEqual([
      {
        id: 'ori-suggest-url',
        kind: 'url',
        title: 'https://example.com/',
        url: 'https://example.com/',
      },
      {
        id: 'ori-suggest-search',
        kind: 'search',
        title: 'example.com — search',
        url: 'https://search.example/?q=example.com',
      },
    ]);
  });

  it.each([
    'tide times',
    'example.com',
    '  example.com  ',
    'localhost:3000/x',
    'intranet/',
    '192.168.1.1',
    '3.14',
    'https://example.com/a b',
    'HTTP://Example.com',
    'file:///tmp/notes.txt',
    'oriel://settings',
    'oriel://chrome/',
    'about:blank',
    'javascript:alert(1)',
    'data:text/html,<p>hi',
    '?example.com',
    'user@example.com',
  ])('starts with what Enter does for %j', (text) => {
    const enter = resolveNavigation(text, TEMPLATE);
    const [first, second, ...rest] = suggest(text, sources());
    expect(first?.url).toBe(enter?.url);
    expect(first?.kind).toBe(enter?.kind);
    expect(rest).toEqual([]);
    // After an address, a search for the same text; after a search, nothing more.
    expect(second).toEqual(enter?.kind === 'url' ? searchEntry(text.trim()) : undefined);
  });

  it.each([
    ['?tide times', 'tide times'],
    ['? tide', 'tide'],
    ['?', '?'],
    ['?example.com', 'example.com'],
  ])('offers only a search for %j, which asks for one', (text, words) => {
    const from = sources(
      [visit('https://tides.example/', 'Tide times'), visit('https://example.com/', 'Example')],
      [bookmark('https://tides.example/za', 'Tide times, Hout Bay')],
    );
    expect(suggest(text, from)).toEqual([searchEntry(words)]);
  });

  it('uses the search engine it is given, and the default one when that cannot carry a search', () => {
    const engine = { ...sources(), searchTemplate: 'https://find.example/s/%s' };
    expect(suggest('tide times', engine)[0]?.url).toBe('https://find.example/s/tide%20times');
    expect(suggest('example.com', engine)[1]?.url).toBe('https://find.example/s/example.com');
    const broken = { ...sources(), searchTemplate: 'javascript:alert("%s")' };
    expect(suggest('tide times', broken)[0]?.url).toBe(searchUrl('tide times'));
    expect(suggest('example.com', broken)[1]?.url).toBe(searchUrl('example.com'));
  });

  it('cuts a long paste in the title of the search, not in the search itself', () => {
    const words = 'x'.repeat(500);
    const [search] = suggest(words, sources());
    expect(search?.title).toBe(`${'x'.repeat(120)}… — search`);
    expect(search?.url).toBe(searchUrl(words, TEMPLATE));
  });

  it('does not cut between the two halves of one character', () => {
    const [search] = suggest(`${'a'.repeat(119)}😀${'b'.repeat(50)}`, sources());
    expect(search?.title).toBe(`${'a'.repeat(119)}… — search`);
  });
});

describe('suggest: an address that is already known', () => {
  it.each([
    ['its bookmark', [visit(DOCS, 'Page title')], [bookmark(DOCS, 'My notes')], 'My notes'],
    ['its history entry', [visit(DOCS, 'Page title')], [], 'Page title'],
    [
      'the page, when the bookmark has no title',
      [visit(DOCS, 'Page title')],
      [bookmark(DOCS)],
      'Page title',
    ],
    ['the address, when no title is known', [visit(DOCS, '  ')], [bookmark(DOCS, '')], DOCS],
    ['the address, when the page is unknown', [], [], DOCS],
  ])('carries the title of %s', (_, history, bookmarks, title) => {
    const list = suggest('docs.example/guide/signals', sources(history, bookmarks));
    expect(list[0]).toEqual({ id: 'ori-suggest-url', kind: 'url', title, url: DOCS });
    // The page is what Enter goes to: it is not offered a second time.
    expect(list.map((entry) => entry.kind)).toEqual(['url', 'search']);
  });

  it('knows the address with or without the slash that ends its path', () => {
    const from = sources([visit('https://example.com/docs/', 'Docs home')]);
    const list = suggest('example.com/docs', from);
    expect(list[0]).toEqual({
      id: 'ori-suggest-url',
      kind: 'url',
      title: 'Docs home',
      url: 'https://example.com/docs',
    });
    expect(list).toHaveLength(2);
  });

  it('still offers the pages below the address', () => {
    const from = sources([visit(DOCS, 'Signals guide'), visit(`${DOCS}/advanced`, 'Advanced')]);
    expect(suggest('docs.example/guide/signals', from).map((entry) => entry.url)).toEqual([
      DOCS,
      searchUrl('docs.example/guide/signals', TEMPLATE),
      `${DOCS}/advanced`,
    ]);
  });
});

describe('suggest: which bookmarks and history entries match', () => {
  const TIDES = 'https://tides.example/za/hout-bay';
  const FORMS = 'https://docs.example/guide/forms/signals';
  const RADIO = 'https://radio.example/live';
  const CAFE = 'https://www.cafe.example/menu';
  const WIKI = 'https://wiki.example/wiki/Stra%C3%9Fe';
  const NOTES = 'https://notes.example/';
  const world = sources(
    [
      visit(TIDES, 'Tide times, Hout Bay'),
      visit(FORMS, 'Signal forms — Lumen Docs'),
      visit(RADIO, 'Harbour Radio — live'),
      visit(CAFE, 'Café Crème: the menu'),
      visit(WIKI, 'Streets'),
    ],
    [
      folder('Reading', [
        bookmark(DOCS, 'Signals guide — Lumen Docs'),
        folder('Later', [bookmark(NOTES, 'Orchard Notes')]),
      ]),
    ],
  );

  it.each<[string, readonly string[]]>([
    ['tide', [TIDES]],
    ['TIDE', [TIDES]],
    ['Hout', [TIDES]],
    // Every word must be found.
    ['hout bay', [TIDES]],
    ['bay hout', [TIDES]],
    ['tide radio', []],
    ['tide tide', [TIDES]],
    // One word in the title and another in the address.
    ['times za', [TIDES]],
    ['harbour radio.example', [RADIO]],
    // In the middle of a word too.
    ['arbou', [RADIO]],
    // Accents, on either side.
    ['cafe', [CAFE]],
    ['creme', [CAFE]],
    ['CRÈME', [CAFE]],
    ['café crème', [CAFE]],
    ['cafe\u0301', [CAFE]],
    ['hôut', [TIDES]],
    // Full-width letters are the same letters.
    ['ｔｉｄｅ', [TIDES]],
    // An escaped address is found by what it spells, and by its escapes.
    ['straße', [WIKI]],
    ['STRASSE', []],
    ['Stra%C3%9Fe', [WIKI]],
    // A scheme and "www." are not part of what is looked for.
    ['https://docs.ex', [DOCS, FORMS]],
    ['http://docs.ex', [DOCS, FORMS]],
    ['www.cafe', [CAFE]],
    ['cafe.example', [CAFE]],
    ['www.docs', []],
    // Titles and addresses in folders, and parts of a path.
    ['lumen', [DOCS, FORMS]],
    ['/guide', [DOCS, FORMS]],
    ['orchard', [NOTES]],
    ['example', [CAFE, DOCS, FORMS, NOTES, RADIO, TIDES, WIKI]],
    ['xyz', []],
    ['reading', []],
  ])('%j', (text, expected) => {
    expect([...addresses(text, world)].sort()).toEqual([...expected].sort());
  });

  it('takes a percent sign that is not an escape as it is written', () => {
    const from = sources([visit('https://shop.example/sale', '100% wool')]);
    expect(addresses('100%', from)).toEqual(['https://shop.example/sale']);
    expect(addresses('%', from)).toEqual(['https://shop.example/sale']);
    // An escaped space is no word at all.
    expect(addresses('%20', from)).toEqual([]);
  });

  it('lists a page under its title, or under its address when it has none', () => {
    const from = sources([
      visit('https://a.example/tide', '  Tide A  '),
      visit('https://b.example/tide', ' '),
    ]);
    expect(pages('tide', from)).toEqual([
      { id: expect.any(String), kind: 'history', title: 'Tide A', url: 'https://a.example/tide' },
      {
        id: expect.any(String),
        kind: 'history',
        title: 'https://b.example/tide',
        url: 'https://b.example/tide',
      },
    ]);
  });

  it('does not look up text that is too long, or that has too many words', () => {
    const letters = 'a b c d e f g h i j k l m n o p q';
    const from = sources([
      visit('https://long.example/', 'x'.repeat(3000)),
      visit('https://words.example/', letters),
    ]);
    expect(addresses('x'.repeat(2048), from)).toEqual(['https://long.example/']);
    expect(addresses('x'.repeat(2049), from)).toEqual([]);
    expect(addresses(letters.slice(0, 31), from)).toEqual(['https://words.example/']);
    expect(addresses(letters, from)).toEqual([]);
  });
});

describe('suggest: the order', () => {
  it('puts the start of the host before the start of a word, and that before anywhere else', () => {
    const from = sources([
      visit('https://x.example/designals', 'Nothing'),
      visit('https://docs.example/guide/signals', 'Guide'),
      visit('https://news.example/a', 'Signals in the noise'),
      visit('https://www.signal-news.example/', 'News'),
      visit('https://signal.example/', 'Messenger'),
    ]);
    expect(addresses('signal', from)).toEqual([
      'https://signal.example/',
      'https://www.signal-news.example/',
      'https://news.example/a',
      'https://docs.example/guide/signals',
      'https://x.example/designals',
    ]);
  });

  it('counts a word that starts with punctuation as the start of a word', () => {
    const from = sources([
      visit('https://a.example/x', 'the guide'),
      visit('https://b.example/the/guide', 'B'),
    ]);
    // "/guide" starts a part of the path; "guide" in the first title does as well, but "/guide" is not in it.
    expect(addresses('/guide', from)).toEqual(['https://b.example/the/guide']);
    expect(addresses('guide', from)).toEqual([
      'https://a.example/x',
      'https://b.example/the/guide',
    ]);
  });

  it('orders equal matches by frecency', () => {
    const from = sources([
      visit('https://a.example/tide', 'A', 50),
      visit('https://b.example/tide', 'B', 500),
      visit('https://c.example/tide', 'C', 51),
    ]);
    expect(addresses('tide', from)).toEqual([
      'https://b.example/tide',
      'https://c.example/tide',
      'https://a.example/tide',
    ]);
  });

  it('keeps a better match above a page visited ten times as often', () => {
    const from = sources([
      visit('https://weather.example/', 'Tide tables', 1000),
      visit('https://tide.example/', 'Tides', 100),
    ]);
    expect(addresses('tide', from)).toEqual(['https://tide.example/', 'https://weather.example/']);
  });

  it('lets a page visited a thousand times as often pass a better match', () => {
    const from = sources([
      visit('https://tide.example/', 'Tides', 100),
      visit('https://weather.example/', 'Tide tables', 100_000),
    ]);
    expect(addresses('tide', from)).toEqual(['https://weather.example/', 'https://tide.example/']);
  });

  it('counts a bookmark as one recent visit more', () => {
    const marked = [bookmark('https://b.example/tide', 'B')];
    expect(addresses('tide', sources([visit('https://a.example/tide', 'A', 0)], marked))).toEqual([
      'https://b.example/tide',
      'https://a.example/tide',
    ]);
    expect(
      addresses('tide', sources([visit('https://a.example/tide', 'A', 1000)], marked)),
    ).toEqual(['https://a.example/tide', 'https://b.example/tide']);
    const visited = [
      visit('https://a.example/tide', 'A', 1000),
      visit('https://b.example/tide', 'B', 1000),
    ];
    expect(addresses('tide', sources(visited, marked))).toEqual([
      'https://b.example/tide',
      'https://a.example/tide',
    ]);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, -5])(
    'counts a score of %s as no score',
    (score) => {
      const from = sources([
        visit('https://a.example/tide', 'A', score),
        visit('https://b.example/tide', 'B', 1),
      ]);
      expect(addresses('tide', from)).toEqual(['https://b.example/tide', 'https://a.example/tide']);
    },
  );

  it('settles what is level by the shorter address, then alphabetically, whatever the input order', () => {
    const history = [
      visit('https://b.example/x-tide'),
      visit('https://a.example/x-tide'),
      visit('https://c.example/tide'),
      visit('https://a.example/tide'),
    ];
    const expected = [
      'https://a.example/tide',
      'https://c.example/tide',
      'https://a.example/x-tide',
      'https://b.example/x-tide',
    ];
    expect(addresses('tide', sources(history))).toEqual(expected);
    expect(addresses('tide', sources([...history].reverse()))).toEqual(expected);
  });
});

describe('suggest: one entry for one address', () => {
  it('lists a bookmarked page from the history once, as the bookmark', () => {
    const from = sources(
      [visit(DOCS, 'Signals: the page title', 5000)],
      [bookmark(DOCS, 'My signals notes')],
    );
    expect(pages('signals', from)).toEqual([
      { id: expect.any(String), kind: 'bookmark', title: 'My signals notes', url: DOCS },
    ]);
  });

  it('finds a bookmark by the title of its page as well', () => {
    const from = sources([visit(DOCS, 'Signals explained')], [bookmark(DOCS, 'Reading list')]);
    expect(pages('explained', from)).toEqual([
      { id: expect.any(String), kind: 'bookmark', title: 'Reading list', url: DOCS },
    ]);
  });

  it('ranks a bookmark with the visits of its page', () => {
    const from = sources(
      [visit('https://z.example/tide', 'Z', 5000)],
      [bookmark('https://a.example/tide', 'A'), bookmark('https://z.example/tide', 'Z')],
    );
    expect(addresses('tide', from)).toEqual(['https://z.example/tide', 'https://a.example/tide']);
  });

  it('takes an address with and without the slash that ends its path as one', () => {
    const history = [
      visit('https://example.com/docs', 'Docs', 10),
      visit('https://example.com/docs/', 'Docs', 900),
      visit('https://example.com/docs/?tab=api', 'Docs: API', 5),
      visit('https://example.com/docs?tab=api', 'Docs: API', 50),
    ];
    expect(addresses('docs', sources(history))).toEqual([
      'https://example.com/docs/',
      'https://example.com/docs?tab=api',
    ]);
    const marked = [bookmark('https://example.com/docs', 'Docs home')];
    expect(pages('docs', sources(history, marked))[0]).toEqual({
      id: expect.any(String),
      kind: 'bookmark',
      title: 'Docs home',
      url: 'https://example.com/docs',
    });
    expect(pages('docs', sources(history, marked))).toHaveLength(2);
  });

  it('keeps addresses apart that differ in their query or their fragment', () => {
    const history = [
      visit('https://example.com/page?a=1'),
      visit('https://example.com/page?a=2'),
      visit('https://example.com/page#one'),
      visit('https://example.com/page#two'),
    ];
    expect(addresses('page', sources(history))).toHaveLength(4);
  });

  it('lists an address bookmarked twice once, under its first title, and finds it by either', () => {
    const from = sources(
      [],
      [bookmark(DOCS, 'First name'), folder('F', [bookmark(DOCS, 'Second name')])],
    );
    expect(pages('second', from)).toEqual([
      { id: expect.any(String), kind: 'bookmark', title: 'First name', url: DOCS },
    ]);
    expect(pages('name', from)).toHaveLength(1);
  });

  it('reads a bookmark that someone typed as the address it means', () => {
    const from = sources(
      [visit(DOCS, 'Signals guide', 700)],
      [bookmark('HTTPS://Docs.Example:443/guide/../guide/signals', 'Typed by hand')],
    );
    expect(pages('signals', from)).toEqual([
      { id: expect.any(String), kind: 'bookmark', title: 'Typed by hand', url: DOCS },
    ]);
  });

  it('does not repeat the search for the same words', () => {
    const from = sources([visit(searchUrl('tide times', TEMPLATE), 'tide times at Search')]);
    expect(suggest('tide times', from)).toEqual([searchEntry('tide times')]);
  });
});

describe('suggest: what is never listed', () => {
  it.each([
    'javascript:alert("trap")',
    'JavaScript:trap()',
    'data:text/html,<p>trap</p>',
    'vbscript:trap',
    'oriel://chrome/',
    'oriel://settings/',
    'about:blank',
    'chrome://settings/trap',
    'devtools://devtools/trap',
    'view-source:https://trap.example/',
    'blob:https://trap.example/1',
    'filesystem:https://trap.example/temporary/x',
    'ftp://trap.example/',
    'ws://trap.example/',
    'mailto:trap@example.com',
    // A password must not be shown in a list, or sent again by choosing an entry.
    'https://user:secret@trap.example/',
    'https://user@trap.example/',
    'https://',
    'https://trap .example/',
    'trap.example',
    'trap',
    '',
    `https://trap.example/${'a'.repeat(MAX_URL_LENGTH)}`,
  ])('%s', (url) => {
    expect(pages('trap', sources([visit(url, 'Trap')], []))).toEqual([]);
    expect(pages('trap', sources([], [bookmark(url, 'Trap')]))).toEqual([]);
    expect(pages('trap', sources([visit(url, 'Trap')], [bookmark(url, 'Trap')]))).toEqual([]);
  });

  it('lists local files', () => {
    const from = sources(
      [visit('file:///Users/trap/notes.html', 'Notes')],
      [bookmark('file:///C:/trap/report.pdf', 'Report')],
    );
    expect([...addresses('trap', from)].sort()).toEqual([
      'file:///C:/trap/report.pdf',
      'file:///Users/trap/notes.html',
    ]);
  });

  it('walks folders and never lists one', () => {
    const tree = [
      folder('Trap folder', [
        folder('Trap again', [
          folder('Deeper trap', [bookmark('https://deep.example/', 'Trap door')]),
        ]),
      ]),
      { id: 'odd', title: 'Trap with an address', url: 'https://folder.example/', children: [] },
    ];
    expect(addresses('trap', sources([], tree))).toEqual(['https://deep.example/']);
  });

  it('ends on a folder that holds itself', () => {
    const children: OriBookmark[] = [bookmark('https://deep.example/', 'Trap door')];
    const loop: OriBookmark = { id: 'loop', title: 'Loop', children };
    children.push(loop);
    expect(addresses('trap', sources([], [loop, loop]))).toEqual(['https://deep.example/']);
  });
});

describe('suggest: open tabs', () => {
  const TIDES = 'https://tides.example/za/hout-bay';
  const tabs = (text: string, from: SuggestSources): readonly OriTabSuggestion[] =>
    suggest(text, from).filter((entry): entry is OriTabSuggestion => entry.kind === 'tab');

  it('offers a tab that matches, by its own title, to switch to', () => {
    const from = sources(
      [],
      [],
      [tab('t1', 'https://news.example/'), tab('t2', TIDES, 'Tide times')],
    );
    expect(suggest('tide', from)).toEqual([
      searchEntry('tide'),
      {
        id: expect.stringMatching(/^ori-suggest-[a-z0-9]+$/),
        kind: 'tab',
        title: 'Tide times',
        url: TIDES,
        tabId: 't2',
      },
    ]);
  });

  it('matches a tab by its address and by the titles its address is known by', () => {
    const from = sources(
      [visit(TIDES, 'Harbour almanac')],
      [bookmark(TIDES, 'Surf check')],
      [tab('t2', TIDES, 'Tide times')],
    );
    for (const text of ['tides.example', 'hout bay', 'almanac', 'surf check', 'tide times']) {
      expect(tabs(text, from).map((entry) => entry.tabId)).toEqual(['t2']);
    }
    expect(tabs('ferry', from)).toEqual([]);
  });

  it('shows the address of a tab that has no title', () => {
    const from = sources([], [], [tab('t2', TIDES, '  ')]);
    expect(tabs('tides', from)[0]?.title).toBe(TIDES);
  });

  it('never offers the active tab', () => {
    const from = sources([], [], [tab('t1', TIDES, 'Tide times')], 't1');
    expect(tabs('tide', from)).toEqual([]);
  });

  it.each([
    ['a sign-in', 'https://user:pw@tides.example/'],
    ['an Oriel page', 'oriel://history'],
    ['a blank page', 'about:blank'],
    ['data', 'data:text/html,tide'],
    ['a script', 'javascript:tide()'],
    ['no address', ''],
  ])('never offers a tab with %s', (_, url) => {
    const from = sources([], [], [tab('t2', url, 'Tide times')]);
    expect(tabs('tide', from)).toEqual([]);
  });

  it('offers a tab with a file in it', () => {
    const from = sources([], [], [tab('t2', 'file:///Users/a/tide table.html', 'Tide table')]);
    expect(tabs('tide', from).map((entry) => entry.url)).toEqual([
      'file:///Users/a/tide%20table.html',
    ]);
  });

  it('offers no tab to text that asks for a search', () => {
    const from = sources([], [], [tab('t2', TIDES, 'Tide times')]);
    expect(suggest('?tide', from)).toEqual([searchEntry('tide')]);
  });

  it('lists two tabs on one address once, as the first in the strip', () => {
    const from = sources(
      [],
      [],
      [tab('t2', `${TIDES}/`, 'Tide times'), tab('t3', TIDES, 'Tide times again')],
    );
    expect(tabs('tide', from).map((entry) => entry.tabId)).toEqual(['t2']);
    // The first is the active tab: the other one is offered.
    const fromActive = { ...from, activeTabId: 't2' };
    expect(tabs('tide', fromActive).map((entry) => entry.tabId)).toEqual(['t3']);
  });

  it('takes the place of the bookmark and the history entry of its address', () => {
    const OTHER = 'https://tides.example/za/kalk-bay';
    const from = sources(
      [visit(TIDES, 'Tide times, Hout Bay'), visit(OTHER, 'Tide times, Kalk Bay')],
      [bookmark(`${TIDES}/`, 'Hout Bay tides')],
      [tab('t2', TIDES, 'Tide times, Hout Bay')],
    );
    expect(
      suggest('tide', from)
        .slice(1)
        .map((entry) => [entry.kind, entry.url]),
    ).toEqual([
      ['tab', TIDES],
      ['history', OTHER],
    ]);
  });

  it('is worth one recent visit more than its address', () => {
    const OTHER = 'https://tides.example/za/kalk';
    const history = [visit(TIDES, 'Tide times', 100), visit(OTHER, 'Tide times', 100)];
    // The shorter address comes first while neither is open.
    expect(addresses('tide', sources(history))).toEqual([OTHER, TIDES]);
    const from = sources(history, [], [tab('t2', TIDES, 'Tide times')]);
    expect(
      suggest('tide', from)
        .slice(1)
        .map((entry) => entry.url),
    ).toEqual([TIDES, OTHER]);
    // Being open is worth as much as being a bookmark, and a bookmark that is open is worth both.
    const level = sources(history, [bookmark(OTHER, 'Tide times')], [tab('t2', TIDES)]);
    expect(
      suggest('tide', level)
        .slice(1)
        .map((entry) => entry.kind),
    ).toEqual(['bookmark', 'tab']);
    const both = sources(
      history,
      [bookmark(OTHER, 'Tide times'), bookmark(TIDES, 'Tide times')],
      [tab('t2', TIDES)],
    );
    expect(
      suggest('tide', both)
        .slice(1)
        .map((entry) => entry.kind),
    ).toEqual(['tab', 'bookmark']);
  });

  it(`lists at most ${MAX_TAB_SUGGESTIONS} tabs, the best, and the history of the others`, () => {
    const history = Array.from({ length: 5 }, (_, index) =>
      visit(`https://tides.example/${index}`, 'Tide', 10 ** index),
    );
    const open = history.map((entry, index) => tab(`t${index}`, entry.url, 'Tide'));
    const list = suggest('tide', sources(history, [], open));
    expect(list.map((entry) => [entry.kind, entry.url])).toEqual([
      ['search', searchUrl('tide', TEMPLATE)],
      ['tab', 'https://tides.example/4'],
      ['tab', 'https://tides.example/3'],
      ['tab', 'https://tides.example/2'],
      ['history', 'https://tides.example/1'],
      ['history', 'https://tides.example/0'],
    ]);
  });

  it('lists the tab on the typed address after the address, and Enter still loads the address here', () => {
    const from = sources(
      [visit(TIDES, 'Tide times, Hout Bay')],
      [],
      [tab('t2', TIDES, 'Hout Bay (open)')],
    );
    const list = suggest('tides.example/za/hout-bay', from);
    expect(list.map((entry) => [entry.kind, entry.title, entry.url])).toEqual([
      ['url', 'Tide times, Hout Bay', TIDES],
      ['tab', 'Hout Bay (open)', TIDES],
      [
        'search',
        'tides.example/za/hout-bay — search',
        searchUrl('tides.example/za/hout-bay', TEMPLATE),
      ],
    ]);
    expect(list[1]).toMatchObject({ tabId: 't2' });
  });

  it('lists the tab on the typed address however the address was typed', () => {
    const from = sources([], [], [tab('t2', TIDES, 'Hout Bay (open)')]);
    // Neither is found in the tab's address or title as typed: both are that address to the parser.
    for (const typed of ['tides.example:443/za/hout-bay', 'tides.example/za/./hout-bay']) {
      const list = suggest(typed, from);
      expect(list.map((entry) => [entry.kind, entry.url])).toEqual([
        ['url', TIDES],
        ['tab', TIDES],
        ['search', searchUrl(typed, TEMPLATE)],
      ]);
      expect(list[1]).toMatchObject({ tabId: 't2' });
    }
  });

  it('counts the tab on the typed address among the tabs', () => {
    const open = ['', '/a', '/b', '/c', '/d'].map((path, index) =>
      tab(`t${index}`, `https://tides.example/0${path}`, 'Tide'),
    );
    const list = suggest('tides.example/0', sources([], [], open));
    expect(list.map((entry) => [entry.kind, entry.url])).toEqual([
      ['url', 'https://tides.example/0'],
      ['tab', 'https://tides.example/0'],
      ['search', searchUrl('tides.example/0', TEMPLATE)],
      ['tab', 'https://tides.example/0/a'],
      ['tab', 'https://tides.example/0/b'],
    ]);
  });

  it('gives a tab an id of its own, the same every time, with nothing of its address in it', () => {
    const from = sources([], [], [tab('t2', TIDES, 'Tide times')]);
    const [address, open] = suggest('tides.example/za/hout-bay', from);
    expect(open?.id).toMatch(/^ori-suggest-[a-z0-9]+$/);
    expect(open?.id).not.toBe(address?.id);
    expect(tabs('tide', from)[0]?.id).toBe(open?.id);
    expect(tabs('hout', { ...from, tabs: [tab('t9', `${TIDES}/`, 'Tide times')] })[0]?.id).toBe(
      open?.id,
    );
    // The page's own id, were it listed, is not the tab's.
    const page = suggest('hout', sources([visit(TIDES, 'Tide times')])).find(isPage);
    expect(page?.id).toMatch(/^ori-suggest-[a-z0-9]+$/);
    expect(page?.id).not.toBe(open?.id);
  });
});

describe('suggest: ids', () => {
  const world = sources(
    [
      visit('https://docs.example/guide/forms/signals', 'Signal forms'),
      visit('https://user-area.example/account?token=s3cr3t-signal', 'Signal account'),
    ],
    [bookmark(DOCS, 'Signals guide')],
  );

  it('gives an address the same id whatever was typed', () => {
    const idOf = (text: string): string | undefined =>
      suggest(text, world).find((entry) => entry.url === DOCS)?.id;
    expect(idOf('sig')).toMatch(/^ori-suggest-[a-z0-9]+$/);
    expect(idOf('signals guide')).toBe(idOf('sig'));
    expect(idOf('docs.example')).toBe(idOf('sig'));
  });

  it('never puts any of the address in an id', () => {
    for (const entry of suggest('signal', world)) {
      expect(entry.id).toMatch(/^ori-suggest-[a-z0-9]+$/);
      expect(entry.id).not.toMatch(/s3cr3t|token|example|docs|account/);
    }
  });

  it('numbers the later of two addresses whose hashes are the same', () => {
    // Found by search: FNV-1a gives both of these "jvx0oy".
    const first = 'https://example.com/page/1439599';
    const second = 'https://example.com/page/1622382';
    const from = sources([visit(first, 'One', 900), visit(second, 'Two', 100)]);
    expect(pages('page', from).map((entry) => [entry.id, entry.url])).toEqual([
      ['ori-suggest-jvx0oy', first],
      ['ori-suggest-jvx0oy-2', second],
    ]);
  });
});

describe('suggest: every list', () => {
  const world = sources(
    [
      visit('https://tides.example/za/hout-bay', 'Tide times, Hout Bay', 400),
      visit('https://docs.example/guide/forms/signals', 'Signal forms — Lumen Docs', 900),
      visit(DOCS, 'Signals guide', 50),
      visit(`${DOCS}/`, 'Signals guide', 60),
      visit('https://www.cafe.example/menu', 'Café Crème: the menu', 5),
      visit('https://wiki.example/wiki/Stra%C3%9Fe', 'Straße', 5),
      visit('https://wiki.example/wiki/100%', '100% broken escape', 5),
      visit('http://localhost:4200/', 'Local app', 2000),
      visit('http://[::1]:8080/a b', 'IPv6 with a space', 1),
      visit('file:///Users/a/notes file.html', 'Notes', 1),
      visit('https://search.example/?q=tide', 'tide at Search', 1),
      visit('javascript:alert(1)', 'a e example tide docs', 9999),
      visit('data:text/html,example', 'a e example tide docs', 9999),
      visit('oriel://chrome/', 'a e example tide docs', 9999),
      visit('https://user:pw@secret.example/', 'a e example tide docs', 9999),
      visit('nonsense', 'a e example tide docs', 9999),
      visit('https://emoji.example/😀', '😀 page', 3),
    ],
    [
      folder('All', [
        bookmark(DOCS, 'Signals guide — Lumen Docs'),
        bookmark('https://notes.example/', 'Orchard Notes'),
        bookmark('javascript:void(0)', 'a e example tide docs'),
        bookmark('HTTPS://EXAMPLE.COM', 'Example, typed by hand'),
      ]),
    ],
    [
      tab('t1', 'https://example.com/', 'Example (this tab)'),
      tab('t2', 'https://tides.example/za/hout-bay', 'Tide times, Hout Bay'),
      tab('t3', `${DOCS}/`, 'Signals guide'),
      tab('t4', 'https://notes.example/', ''),
      tab('t5', 'file:///Users/a/notes file.html', 'Notes'),
      tab('t6', 'https://user:pw@secret.example/', 'a e example tide docs'),
      tab('t7', 'oriel://settings', 'a e example tide docs'),
      tab('t8', 'about:blank', 'a e example tide docs'),
    ],
    't1',
  );
  const typed = [
    'e',
    'a e',
    'example',
    'tide',
    'docs.example',
    'docs.example/guide/signals',
    `${DOCS}/`,
    'https://example.com',
    'example.com',
    'localhost:4200',
    '[::1]:8080/a b',
    'file:///Users/a/notes file.html',
    'notes file',
    'trap',
    '?example',
    'café',
    'search.example/?q=tide',
    '/',
    '.',
    ':',
    '%',
    '%20',
    '100%',
    '😀',
    'oriel://settings',
    'about:blank',
    'javascript:alert(1)',
  ];

  it.each(typed)('for %j is well formed', (text) => {
    const list = suggest(text, world);
    expect(list.length).toBeGreaterThan(0);
    expect(list.length).toBeLessThanOrEqual(MAX_SUGGESTIONS);
    expect(new Set(list.map((entry) => entry.id)).size).toBe(list.length);
    // An address is listed once, and once more as the tab it is open in.
    const pagesListed = list.filter((entry) => entry.kind !== 'tab');
    const tabsListed = list.filter((entry) => entry.kind === 'tab');
    expect(new Set(pagesListed.map((entry) => entry.url)).size).toBe(pagesListed.length);
    expect(new Set(tabsListed.map((entry) => entry.url)).size).toBe(tabsListed.length);
    expect(tabsListed.length).toBeLessThanOrEqual(MAX_TAB_SUGGESTIONS);
    expect(list[0]?.url).toBe(resolveNavigation(text, TEMPLATE)?.url);
    expect(list.filter((entry) => entry.kind === 'search')).toHaveLength(1);
    for (const entry of list) {
      expect(entry.id).toMatch(/^[a-z][a-z0-9-]*$/);
      expect(entry.title.trim()).not.toBe('');
      // The window sends what is chosen through `resolveNavigation`: it must go exactly there.
      expect(resolveNavigation(entry.url, TEMPLATE)).toEqual({ kind: 'url', url: entry.url });
      if (entry.kind === 'tab') {
        expect(entry.tabId).not.toBe('t1');
        expect(['t2', 't3', 't4', 't5']).toContain(entry.tabId);
      }
      if (isPage(entry) || entry.kind === 'tab') {
        expect(entry.url).toMatch(/^(?:https?|file):\/\//);
        expect(new URL(entry.url).href).toBe(entry.url);
        expect(new URL(entry.url).username).toBe('');
      }
    }
  });

  it.each(typed)('for %j is the same every time, and leaves its sources alone', (text) => {
    const frozen = deepFrozen(world);
    expect(suggest(text, frozen)).toEqual(suggest(text, world));
    expect(suggest(text, frozen)).toEqual(suggest(text, frozen));
  });
});

describe('suggest: the limit', () => {
  const many = sources(
    Array.from({ length: 20 }, (_, index) => visit(`https://tide.example/${index}`, 'Tide', index)),
  );

  it.each([
    [undefined, MAX_SUGGESTIONS],
    [8, 8],
    [3, 3],
    [2.9, 2],
    [1, 1],
    [0, 0],
    [0.5, 0],
    [-1, 0],
    [Number.NaN, 0],
    [100, 21],
    [Number.POSITIVE_INFINITY, 21],
  ])('a limit of %s gives %i suggestions', (limit, expected) => {
    expect(suggest('tide', many, limit)).toHaveLength(expected);
  });

  it('counts what Enter does in the limit, and keeps it', () => {
    expect(suggest('tide.example', many, 1).map((entry) => entry.kind)).toEqual(['url']);
    expect(suggest('tide.example', many, 2).map((entry) => entry.kind)).toEqual(['url', 'search']);
    expect(suggest('tide.example', many, 3).map((entry) => entry.kind)).toEqual([
      'url',
      'search',
      'history',
    ]);
    expect(suggest('tide', many, 2).map((entry) => entry.kind)).toEqual(['search', 'history']);
  });

  it('fills the list with the best matches', () => {
    expect(addresses('tide', many, 4)).toEqual([
      'https://tide.example/19',
      'https://tide.example/18',
      'https://tide.example/17',
    ]);
  });

  it('is not held up by entries that cannot be listed', () => {
    const history = [
      ...Array.from({ length: 50 }, (_, index) =>
        visit(`https://user:pw@tide.example/${index}`, 'Tide', 9000),
      ),
      visit('https://tide.example/listed', 'Tide', 1),
    ];
    expect(addresses('tide', sources(history), 2)).toEqual(['https://tide.example/listed']);
  });
});

describe('suggest: speed', () => {
  const WORDS = [
    'signals',
    'forms',
    'guide',
    'tide',
    'harbour',
    'radio',
    'notes',
    'orchard',
    'café',
  ];
  const HOSTS = ['docs.example', 'www.tides.example', 'radio.example', 'notes.example'];
  // A fixed sequence, so every run measures the same lists.
  let seed = 42;
  const next = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed;
  };
  const pick = (items: readonly string[]): string => items[next() % items.length] ?? '';
  const history = Array.from({ length: 5000 }, (_, index) =>
    visit(
      `https://${pick(HOSTS)}/${pick(WORDS)}/${pick(WORDS)}-${index}?page=${index % 7}`,
      `${pick(WORDS)} ${pick(WORDS)} — ${pick(WORDS)} ${index}`,
      next() % 5000,
    ),
  );
  const bookmarks = Array.from({ length: 50 }, (_, group) =>
    folder(
      `Folder ${group}`,
      Array.from({ length: 10 }, (_, index) =>
        bookmark(
          index === 0
            ? (history[group * 10]?.url ?? '')
            : `https://${pick(HOSTS)}/${pick(WORDS)}/bookmark-${group}-${index}`,
          `${pick(WORDS)} ${pick(WORDS)}`,
        ),
      ),
    ),
  );
  const open = Array.from({ length: 100 }, (_, index) =>
    tab(`t${index}`, history[index * 7]?.url ?? '', `${pick(WORDS)} ${index}`),
  );
  const world = sources(history, bookmarks, open, 't0');

  // The real cost is a few milliseconds. The bound is loose, so that a busy machine does not fail the run.
  it.each(['s', 'signals', 'signals guide', 'docs.example/gui', 'cafe', 'zzzz', 'a b c d e f'])(
    'answers %j from 5,000 history entries, 500 bookmarks and 100 tabs in under 100 ms',
    (text) => {
      suggest(text, world);
      const start = performance.now();
      const list = suggest(text, world);
      expect(performance.now() - start).toBeLessThan(100);
      expect(list.length).toBeGreaterThan(0);
    },
  );
});

function deepFrozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) {
      deepFrozen(inner);
    }
  }
  return value;
}
