import { describe, expect, it } from 'vitest';
import {
  commandSpec,
  DEFAULT_SETTINGS,
  MAX_URL_LENGTH,
  NO_PICTURES,
  type PicturesPhase,
  searchUrl,
  type Settings,
  type TranslationPhase,
} from '@oriel/contract';
import { type PageMenuFacts, type PageMenuItem, pageMenuItems } from './page-menu-items';

const NO_EDITING = {
  canUndo: false,
  canRedo: false,
  canCut: false,
  canCopy: false,
  canPaste: false,
  canSelectAll: false,
};

/**
 * A right-click on a web page itself, with nothing under the pointer. Oriel has not translated the page, nor
 * the text in its pictures.
 */
function facts(changes: Partial<PageMenuFacts> = {}): PageMenuFacts {
  return {
    private: false,
    webPage: true,
    translation: 'none',
    pictures: NO_PICTURES,
    linkURL: '',
    mediaType: 'none',
    srcURL: '',
    hasImageContents: false,
    selectionText: '',
    isEditable: false,
    formControlType: 'none',
    misspelledWord: '',
    dictionarySuggestions: [],
    editFlags: NO_EDITING,
    canGoBack: false,
    canGoForward: false,
    settings: DEFAULT_SETTINGS,
    ...changes,
  };
}

/** The menu as a person reads it: labels, `-` for a separator, and `(off)` after an item that is greyed out. */
function shown(items: readonly PageMenuItem[]): string[] {
  return items.map((each) =>
    each.kind === 'separator' ? '-' : `${each.label}${each.enabled ? '' : ' (off)'}`,
  );
}

function find(items: readonly PageMenuItem[], label: string) {
  const found = items.find((each) => each.kind === 'item' && each.label === label);
  if (found?.kind !== 'item') {
    throw new Error(`No item "${label}" in: ${shown(items).join(' | ')}`);
  }
  return found;
}

const LINK = 'https://harbour.example/tides?day=monday';
const IMAGE = 'https://harbour.example/ferry.png';

describe('a click on the page', () => {
  it('offers the page’s own items, then "Inspect"', () => {
    expect(shown(pageMenuItems(facts()))).toEqual([
      'Back (off)',
      'Forward (off)',
      'Reload',
      '-',
      'Print',
      '-',
      'Translate page…',
      '-',
      'Inspect',
    ]);
  });

  it('goes back and forward only where the page has been', () => {
    const items = pageMenuItems(facts({ canGoBack: true, canGoForward: true }));
    expect(shown(items).slice(0, 2)).toEqual(['Back', 'Forward']);
    expect(items.map((each) => (each.kind === 'item' ? each.id : '-'))).toEqual([
      'page.back',
      'page.forward',
      'page.reload',
      '-',
      'page.print',
      '-',
      'page.translate',
      '-',
      'inspect',
    ]);
  });

  it('offers the page’s items for what has no group of its own: a video, a canvas', () => {
    for (const mediaType of ['video', 'audio', 'canvas', 'plugin']) {
      expect(shown(pageMenuItems(facts({ mediaType, srcURL: IMAGE })))[2]).toBe('Reload');
    }
  });
});

describe('a click on a link', () => {
  it('opens it in a new tab or window, or copies its address', () => {
    const items = pageMenuItems(facts({ linkURL: LINK }));
    expect(shown(items)).toEqual([
      'Open link in new tab',
      'Open link in new window',
      'Open link in private window',
      'Copy link address',
      '-',
      'Inspect',
    ]);
    // Every item acts on the address that was checked, as it was given.
    for (const each of items.slice(0, 4)) {
      expect(each).toMatchObject({ value: LINK, enabled: true });
    }
    expect(items.map((each) => (each.kind === 'item' ? each.id : '-'))).toEqual([
      'link.openTab',
      'link.openWindow',
      'link.openPrivateWindow',
      'link.copyAddress',
      '-',
      'inspect',
    ]);
  });

  it('offers no private window from a private window: a new window from there is private', () => {
    expect(shown(pageMenuItems(facts({ linkURL: LINK, private: true })))).toEqual([
      'Open link in new tab',
      'Open link in new window',
      'Copy link address',
      '-',
      'Inspect',
    ]);
  });

  it.each([
    ['a file', 'file:///etc/passwd'],
    ['the browser’s own page', 'oriel://chrome/settings'],
    ['a script', 'javascript:alert(document.cookie)'],
    ['a script in capitals', 'JaVaScRiPt:alert(1)'],
    ['a page made of data', 'data:text/html,<script>alert(1)</script>'],
    ['another app', 'mailto:harbourmaster@harbour.example'],
    ['Chromium’s own pages', 'chrome://settings'],
    ['source to view', 'view-source:https://harbour.example/'],
    ['an address that is too long', `https://harbour.example/${'a'.repeat(MAX_URL_LENGTH)}`],
  ])('offers nothing for a link to %s', (_what, linkURL) => {
    const items = pageMenuItems(facts({ linkURL }));
    expect(items.some((each) => each.kind === 'item' && each.id.startsWith('link.'))).toBe(false);
    expect(JSON.stringify(items)).not.toContain(linkURL.slice(0, 40));
    // What is left is the page's own menu.
    expect(shown(items)[2]).toBe('Reload');
  });

  it('offers a link that a page may follow itself', () => {
    for (const linkURL of [
      'http://harbour.example/',
      'about:blank',
      'blob:https://harbour.example/7d3c',
    ]) {
      expect(find(pageMenuItems(facts({ linkURL })), 'Open link in new tab').value).toBe(linkURL);
    }
  });
});

describe('a click on an image', () => {
  it('opens, saves and copies the image, or copies its address', () => {
    const items = pageMenuItems(
      facts({ mediaType: 'image', srcURL: IMAGE, hasImageContents: true }),
    );
    expect(shown(items)).toEqual([
      'Open image in new tab',
      'Save image',
      'Copy image',
      'Copy image address',
      '-',
      'Inspect',
    ]);
    expect(find(items, 'Open image in new tab')).toMatchObject({
      id: 'image.openTab',
      value: IMAGE,
    });
    expect(find(items, 'Save image')).toMatchObject({ id: 'image.save', value: IMAGE });
    expect(find(items, 'Copy image address')).toMatchObject({
      id: 'image.copyAddress',
      value: IMAGE,
    });
  });

  it('copies no picture that has not loaded', () => {
    const items = pageMenuItems(facts({ mediaType: 'image', srcURL: IMAGE }));
    expect(find(items, 'Copy image').enabled).toBe(false);
  });

  it('saves an image a page made, but opens it in no tab', () => {
    const srcURL = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>';
    expect(
      shown(pageMenuItems(facts({ mediaType: 'image', srcURL, hasImageContents: true }))),
    ).toEqual(['Save image', 'Copy image', 'Copy image address', '-', 'Inspect']);
  });

  it.each([
    ['a file', 'file:///Users/ada/Documents/passport.png'],
    ['the browser’s own', 'oriel://chrome/_favicon/abc'],
    ['Chromium’s own', 'chrome://theme/IDR_LOGO'],
  ])('neither opens nor saves an image that is %s', (_what, srcURL) => {
    const items = pageMenuItems(facts({ mediaType: 'image', srcURL }));
    expect(shown(items)).toEqual(['Copy image (off)', 'Copy image address', '-', 'Inspect']);
  });

  it('has nothing to offer for an image without an address', () => {
    expect(shown(pageMenuItems(facts({ mediaType: 'image' })))[2]).toBe('Reload');
  });

  it('puts the link first, then the image, for an image in a link', () => {
    const items = pageMenuItems(facts({ linkURL: LINK, mediaType: 'image', srcURL: IMAGE }));
    expect(shown(items)).toEqual([
      'Open link in new tab',
      'Open link in new window',
      'Open link in private window',
      'Copy link address',
      '-',
      'Open image in new tab',
      'Save image',
      'Copy image (off)',
      'Copy image address',
      '-',
      'Inspect',
    ]);
  });
});

describe('a click on selected text', () => {
  const COPYING = { ...NO_EDITING, canCopy: true };

  it('copies it, or searches for it in a tab in front', () => {
    const selectionText = 'tide tables';
    const items = pageMenuItems(facts({ selectionText, editFlags: COPYING }));
    expect(shown(items)).toEqual(['Copy', 'Search DuckDuckGo for “tide tables”', '-', 'Inspect']);
    expect(find(items, 'Copy').id).toBe('selection.copy');
    expect(find(items, 'Search DuckDuckGo for “tide tables”')).toMatchObject({
      id: 'selection.search',
      value: 'https://duckduckgo.com/?q=tide%20tables',
    });
  });

  it('searches the engine the person chose, a custom one too', () => {
    const custom: Settings = {
      ...DEFAULT_SETTINGS,
      searchEngine: 'custom',
      customSearchUrl: 'https://search.harbour.example/find?words=%s',
    };
    const items = pageMenuItems(
      facts({ selectionText: 'ferry', editFlags: COPYING, settings: custom }),
    );
    expect(find(items, 'Search search.harbour.example for “ferry”').value).toBe(
      'https://search.harbour.example/find?words=ferry',
    );
    const ecosia: Settings = { ...DEFAULT_SETTINGS, searchEngine: 'ecosia' };
    expect(shown(pageMenuItems(facts({ selectionText: 'ferry', settings: ecosia })))[1]).toBe(
      'Search Ecosia for “ferry”',
    );
  });

  it('shows thirty characters of a long selection, the ellipsis among them, and searches for all of it', () => {
    const selectionText =
      'Harbour Radio reads the tide tables at six each morning, before the ferries leave.';
    const items = pageMenuItems(facts({ selectionText }));
    const search = items[1];
    expect(search).toMatchObject({
      label: 'Search DuckDuckGo for “Harbour Radio reads the tide…”',
      value: searchUrl(selectionText, 'https://duckduckgo.com/?q=%s'),
    });
  });

  it('cuts between characters as they are read, not inside one', () => {
    // Each flag is two code points: cutting by code unit, or by code point, would leave half a flag.
    const flags = '🇳🇴'.repeat(31);
    const search = pageMenuItems(facts({ selectionText: flags }))[1];
    expect(search?.kind === 'item' && search.label).toBe(
      `Search DuckDuckGo for “${'🇳🇴'.repeat(29)}…”`,
    );
  });

  it('quotes the selection without its own quotation marks, and searches for it with them', () => {
    const selectionText = 'the \u201Clow tide\u201D at "six"';
    const search = pageMenuItems(facts({ selectionText }))[1];
    expect(search).toMatchObject({
      label: 'Search DuckDuckGo for “the low tide at six”',
      value: searchUrl(selectionText, 'https://duckduckgo.com/?q=%s'),
    });
  });

  it('shows the selection on one line, without marks that turn the text around', () => {
    const selectionText = '\n\t  low tide\r\n at   six‮  ';
    const items = pageMenuItems(facts({ selectionText }));
    expect(find(items, 'Search DuckDuckGo for “low tide at six”').value).toBe(
      'https://duckduckgo.com/?q=low%20tide%20at%20six',
    );
    // A page cannot make the label say something else.
    const spoof = pageMenuItems(facts({ selectionText: 'x‮”rof oGkcuDkcuD hcraeS' }));
    expect(JSON.stringify(spoof)).not.toMatch(/‮/);
  });

  it('searches for no more than the first thousand characters of a huge selection', () => {
    const selectionText = 'a'.repeat(2_000_000);
    const search = pageMenuItems(facts({ selectionText }))[1];
    expect(search?.kind === 'item' && search.value).toBe(
      searchUrl('a'.repeat(1000), 'https://duckduckgo.com/?q=%s'),
    );
  });

  it('offers nothing for a selection of nothing but spaces', () => {
    expect(shown(pageMenuItems(facts({ selectionText: ' \n\t‏ ' })))[2]).toBe('Reload');
  });

  it('copies only what the page lets be copied', () => {
    expect(find(pageMenuItems(facts({ selectionText: 'tide' })), 'Copy').enabled).toBe(false);
  });
});

describe('a click in an editable field', () => {
  const ALL = {
    canUndo: true,
    canRedo: true,
    canCut: true,
    canCopy: true,
    canPaste: true,
    canSelectAll: true,
  };

  it('offers undo and redo, then the clipboard, each as the field allows', () => {
    expect(
      shown(pageMenuItems(facts({ isEditable: true, formControlType: 'input-text' }))),
    ).toEqual([
      'Undo (off)',
      'Redo (off)',
      '-',
      'Cut (off)',
      'Copy (off)',
      'Paste (off)',
      'Paste as plain text (off)',
      'Select all (off)',
      '-',
      'Inspect',
    ]);
    const items = pageMenuItems(facts({ isEditable: true, editFlags: ALL }));
    expect(shown(items).filter((each) => each.endsWith('(off)'))).toEqual([]);
    expect(items.map((each) => (each.kind === 'item' ? each.id : '-'))).toEqual([
      'edit.undo',
      'edit.redo',
      '-',
      'edit.cut',
      'edit.copy',
      'edit.paste',
      'edit.pasteAsText',
      'edit.selectAll',
      '-',
      'inspect',
    ]);
  });

  it('pastes as plain text whenever it can paste', () => {
    const items = pageMenuItems(
      facts({ isEditable: true, editFlags: { ...NO_EDITING, canPaste: true } }),
    );
    expect(find(items, 'Paste').enabled).toBe(true);
    expect(find(items, 'Paste as plain text').enabled).toBe(true);
  });

  it('searches for text selected in a field, and has one "Copy"', () => {
    const items = pageMenuItems(
      facts({
        isEditable: true,
        selectionText: 'ferry',
        editFlags: ALL,
        formControlType: 'text-area',
      }),
    );
    expect(shown(items)).toEqual([
      'Search DuckDuckGo for “ferry”',
      '-',
      'Undo',
      'Redo',
      '-',
      'Cut',
      'Copy',
      'Paste',
      'Paste as plain text',
      'Select all',
      '-',
      'Inspect',
    ]);
  });

  it('never sends what is in a password field to a search engine', () => {
    const items = pageMenuItems(
      facts({ isEditable: true, selectionText: 'hunter2', formControlType: 'input-password' }),
    );
    expect(JSON.stringify(items)).not.toContain('hunter2');
    expect(shown(items)[0]).toBe('Undo (off)');
  });
});

describe('a click on a misspelt word', () => {
  const spelling = (changes: Partial<PageMenuFacts>): PageMenuFacts =>
    facts({ isEditable: true, misspelledWord: 'harbur', ...changes });

  it('offers up to five suggestions, then "Add to dictionary", before the field’s items', () => {
    const items = pageMenuItems(
      spelling({
        dictionarySuggestions: ['harbour', 'harbor', 'arbour', 'barbour', 'harbours', 'herbal'],
      }),
    );
    expect(shown(items).slice(0, 8)).toEqual([
      'harbour',
      'harbor',
      'arbour',
      'barbour',
      'harbours',
      '-',
      'Add to dictionary',
      '-',
    ]);
    expect(shown(items)[8]).toBe('Undo (off)');
    expect(find(items, 'harbour')).toMatchObject({ id: 'spelling.replace', value: 'harbour' });
    expect(find(items, 'Add to dictionary')).toMatchObject({ id: 'spelling.add', value: 'harbur' });
  });

  it('offers to add the word when there is nothing to suggest', () => {
    expect(shown(pageMenuItems(spelling({}))).slice(0, 2)).toEqual(['Add to dictionary', '-']);
  });

  it('cleans what it shows, drops empty and repeated suggestions', () => {
    const items = pageMenuItems(
      spelling({ dictionarySuggestions: ['har‮bour', '  ', 'harbour', 'harbor\n'] }),
    );
    expect(shown(items).slice(0, 3)).toEqual(['harbour', 'harbor', '-']);
    expect(find(items, 'harbor').value).toBe('harbor');
  });

  it('has no spelling outside an editable field', () => {
    const items = pageMenuItems(
      facts({ misspelledWord: 'harbur', dictionarySuggestions: ['harbour'] }),
    );
    expect(items.some((each) => each.kind === 'item' && each.id.startsWith('spelling.'))).toBe(
      false,
    );
  });
});

describe('translation in the page’s menu', () => {
  /** The ids of the menu's items, `-` for a separator. */
  const ids = (items: readonly PageMenuItem[]): string[] =>
    items.map((each) => (each.kind === 'item' ? each.id : '-'));
  const TRANSLATION_IDS = ['page.translate', 'page.showOriginal'];

  it('offers "Translate page…" in a group of its own after the page’s items, before "Inspect"', () => {
    const items = pageMenuItems(facts({ translation: 'offered' }));
    expect(shown(items).slice(3)).toEqual(['-', 'Print', '-', 'Translate page…', '-', 'Inspect']);
    expect(find(items, 'Translate page…')).toEqual({
      kind: 'item',
      id: 'page.translate',
      label: 'Translate page…',
      enabled: true,
    });
  });

  it.each<TranslationPhase>(['working', 'translated'])(
    'offers "Show original" after it while the translation is %s',
    (translation) => {
      const items = pageMenuItems(facts({ translation }));
      expect(shown(items).slice(5)).toEqual([
        '-',
        'Translate page…',
        'Show original',
        '-',
        'Inspect',
      ]);
      expect(find(items, 'Show original')).toEqual({
        kind: 'item',
        id: 'page.showOriginal',
        label: 'Show original',
        enabled: true,
      });
    },
  );

  it.each<TranslationPhase>(['none', 'offered', 'fetching', 'failed'])(
    'has no "Show original" while the translation is %s: the page holds none of Oriel’s text',
    (translation) => {
      const items = pageMenuItems(facts({ translation }));
      expect(ids(items)).toContain('page.translate');
      expect(ids(items)).not.toContain('page.showOriginal');
    },
  );

  it('labels both entries as the command table does, as the application menu shows them', () => {
    const items = pageMenuItems(facts({ translation: 'translated' }));
    for (const id of ['page.translate', 'page.showOriginal'] as const) {
      expect(items.find((each) => each.kind === 'item' && each.id === id)).toMatchObject({
        label: commandSpec(id).label,
      });
    }
  });

  it.each<TranslationPhase>(['none', 'offered', 'working', 'translated'])(
    'offers neither on a page that is not a web page (one of Oriel’s own, an error), translation %s',
    (translation) => {
      expect(shown(pageMenuItems(facts({ webPage: false, translation })))).toEqual([
        'Back (off)',
        'Forward (off)',
        'Reload',
        '-',
        'Print',
        '-',
        'Inspect',
      ]);
    },
  );

  it.each<[string, Partial<PageMenuFacts>]>([
    ['a link', { linkURL: LINK }],
    ['an image', { mediaType: 'image', srcURL: IMAGE }],
    ['selected text', { selectionText: 'tide' }],
    ['an editable field', { isEditable: true }],
    ['a misspelt word', { isEditable: true, misspelledWord: 'harbur' }],
  ])('offers neither for a click on %s, which has a menu of its own', (_what, changes) => {
    const items = pageMenuItems(
      facts({
        ...changes,
        translation: 'translated',
        pictures: { ...NO_PICTURES, phase: 'done', lines: 4 },
      }),
    );
    expect(ids(items).filter((id) => TRANSLATION_IDS.includes(id))).toEqual([]);
  });
});

describe('the text in pictures in the page’s menu', () => {
  const ids = (items: readonly PageMenuItem[]): string[] =>
    items.map((each) => (each.kind === 'item' ? each.id : '-'));
  const pictures = (phase: PicturesPhase, lines: number): PageMenuFacts['pictures'] => ({
    ...NO_PICTURES,
    phase,
    lines,
  });

  it.each<[string, PageMenuFacts['pictures']]>([
    ['are being read', pictures('working', 0)],
    ['were read and show translated lines', pictures('done', 3)],
  ])(
    'offers "Show original" while the pictures %s, the page’s text untranslated',
    (_what, state) => {
      const items = pageMenuItems(facts({ translation: 'offered', pictures: state }));
      expect(shown(items).slice(-5)).toEqual([
        '-',
        'Translate page…',
        'Show original',
        '-',
        'Inspect',
      ]);
      expect(find(items, 'Show original')).toEqual({
        kind: 'item',
        id: 'page.showOriginal',
        label: 'Show original',
        enabled: true,
      });
    },
  );

  it.each<[string, PageMenuFacts['pictures']]>([
    ['nothing was asked', pictures('none', 0)],
    ['the files are being fetched', pictures('fetching', 0)],
    ['a run found no lines', pictures('done', 0)],
    ['a run failed', pictures('failed', 0)],
  ])('has no "Show original" when %s and the page’s text is untranslated', (_what, state) => {
    expect(ids(pageMenuItems(facts({ pictures: state })))).not.toContain('page.showOriginal');
  });

  it('offers "Show original" once when both the text and the pictures are translated', () => {
    const items = pageMenuItems(
      facts({ translation: 'translated', pictures: pictures('done', 3) }),
    );
    expect(ids(items).filter((id) => id === 'page.showOriginal')).toEqual(['page.showOriginal']);
  });

  it('offers it on no page that is not a web page', () => {
    const items = pageMenuItems(facts({ webPage: false, pictures: pictures('working', 2) }));
    expect(ids(items)).not.toContain('page.showOriginal');
  });
});

describe('the shape of every menu', () => {
  const kinds: Partial<PageMenuFacts>[] = [
    {},
    { translation: 'translated' },
    { webPage: false, translation: 'working' },
    { linkURL: LINK },
    { linkURL: 'javascript:void(0)' },
    { mediaType: 'image', srcURL: IMAGE },
    { mediaType: 'image', srcURL: 'file:///x.png' },
    { selectionText: 'tide' },
    { isEditable: true },
    { isEditable: true, misspelledWord: 'harbur' },
    { isEditable: true, misspelledWord: 'harbur', dictionarySuggestions: ['harbour'] },
    { isEditable: true, selectionText: 'x', formControlType: 'input-password' },
    { linkURL: LINK, mediaType: 'image', srcURL: IMAGE, selectionText: 'tide', private: true },
  ];

  it.each(kinds)(
    'keeps groups apart by single separators and ends with "Inspect": %j',
    (changes) => {
      const items = pageMenuItems(facts(changes));
      const marks = shown(items).join('|');
      expect(marks.startsWith('-')).toBe(false);
      expect(marks).not.toContain('-|-');
      expect(items.at(-1)).toMatchObject({
        kind: 'item',
        id: 'inspect',
        label: 'Inspect',
        enabled: true,
      });
      expect(items.at(-2)).toEqual({ kind: 'separator' });
      // Sentence case, no icons, no shortcuts: a label is plain text that starts with a capital.
      for (const each of items) {
        if (each.kind === 'item' && !each.id.startsWith('spelling.replace')) {
          expect(each.label).toMatch(/^[A-Z][a-z]/);
        }
      }
    },
  );
});
