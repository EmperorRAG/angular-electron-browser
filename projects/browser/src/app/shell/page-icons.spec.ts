import {
  INTERNAL_PAGES,
  NO_PICTURES,
  NO_TRANSLATION,
  type TabContent,
  type TabState,
} from '@oriel/contract';
import { ORI_FAVICON_FALLBACK, ORI_ICONS } from 'oriel-ui';
import { PAGE_ICONS, withPageIcons } from './page-icons';

const IMAGE = 'data:image/svg+xml,';
const SITE_ICON = 'oriel://chrome/_favicon/abc';

function tab(id: string, content: TabContent, favicon: string | null = null): TabState {
  return {
    id,
    title: id,
    url: content.kind === 'internal' ? `oriel://${content.page}/` : 'https://tides.example/',
    favicon,
    content,
    pendingUrl: null,
    canGoBack: false,
    canGoForward: false,
    security: 'secure',
    zoomPercent: 100,
    find: null,
    blockedPopups: 0,
    translation: NO_TRANSLATION,
    pictures: NO_PICTURES,
  };
}

const drawingOf = (icon: string): string => decodeURIComponent(icon.slice(IMAGE.length));

describe("the icons of Oriel's own pages", () => {
  it.each(INTERNAL_PAGES)(
    'draws the page "%s" with an icon of the library, in the tone of its globe',
    (page) => {
      const icon = PAGE_ICONS[page];
      expect(icon.startsWith(IMAGE)).toBe(true);
      const drawing = drawingOf(icon);
      expect(drawing).toMatch(/^<svg [^>]*viewBox=/);
      expect(drawing).toContain('fill="#6f7975"');
      expect(drawing).not.toContain('currentColor');
      // The same tone as the globe a site without an icon gets: the two sit side by side in the strip.
      expect(drawingOf(ORI_FAVICON_FALLBACK)).toContain('fill="#6f7975"');
    },
  );

  it('gives every page an icon of its own, and none the globe of a site without an icon', () => {
    const icons = INTERNAL_PAGES.map((page) => PAGE_ICONS[page]);
    expect(new Set(icons).size).toBe(INTERNAL_PAGES.length);
    expect(icons).not.toContain(ORI_FAVICON_FALLBACK);
  });

  it.each([
    ['newtab', 'tab'],
    ['history', 'history'],
    ['bookmarks', 'bookmark'],
    ['downloads', 'download'],
    ['settings', 'settings'],
  ] as const)(
    'draws "%s" as the Oriel menu draws the command that opens it: the icon "%s"',
    (page, name) => {
      expect(drawingOf(PAGE_ICONS[page]).replace('#6f7975', 'currentColor')).toBe(ORI_ICONS[name]);
    },
  );

  it('draws the Extensions page with the icon "extension" of the set', () => {
    expect(drawingOf(PAGE_ICONS.extensions).replace('#6f7975', 'currentColor')).toBe(
      ORI_ICONS['extension'],
    );
  });

  it("puts the icon on a tab that shows one of Oriel's pages, whatever the tab carried before", () => {
    const tabs = [
      tab('a', { kind: 'internal', page: 'newtab', path: '/' }),
      tab('b', { kind: 'internal', page: 'settings', path: '/privacy' }, SITE_ICON),
    ];
    const shown = withPageIcons(tabs);
    expect(shown.map((each) => each.favicon)).toEqual([PAGE_ICONS.newtab, PAGE_ICONS.settings]);
    // Nothing else about the tab changes, and what the main process sent is left as it was.
    expect(shown[1]).toEqual({ ...tabs[1], favicon: PAGE_ICONS.settings });
    expect(tabs[1]?.favicon).toBe(SITE_ICON);
  });

  it('hands every other tab on as it is', () => {
    const tabs = [
      tab('site', { kind: 'web' }, SITE_ICON),
      tab('plain', { kind: 'web' }),
      tab('failed', {
        kind: 'error',
        code: -105,
        description: 'ERR_NAME_NOT_RESOLVED',
        failedUrl: 'https://tides.example/',
      }),
      tab('gone', { kind: 'crashed', reason: 'crashed' }, SITE_ICON),
    ];
    const shown = withPageIcons(tabs);
    expect(shown).toHaveLength(tabs.length);
    shown.forEach((each, at) => expect(each).toBe(tabs[at]));
  });
});
