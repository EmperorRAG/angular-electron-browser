import type { InternalPage, TabState } from '@oriel/contract';
import { ORI_ICONS } from 'oriel-ui';

/**
 * The icon of each of Oriel's own pages, by its name in the library's icon set: the one the Oriel menu shows
 * beside the command that opens the page.
 */
const ICON_NAMES: Readonly<Record<InternalPage, string>> = {
  newtab: 'tab',
  history: 'history',
  bookmarks: 'bookmark',
  downloads: 'download',
  settings: 'settings',
  licences: 'description',
  extensions: 'extension',
};

/** The tone of the library's globe for a site without an icon: it reads on light and on dark chrome. */
const TONE = '#6f7975';

/**
 * An icon of the library's set as the address of an image, made the way the library makes its globe
 * (`ORI_FAVICON_FALLBACK`). An image cannot take the colour of the text around it, so the tone is written in.
 */
function asImage(name: string): string {
  const drawing = ORI_ICONS[name];
  if (drawing === undefined) {
    throw new Error(`The icon set has no "${name}".`);
  }
  return `data:image/svg+xml,${encodeURIComponent(drawing.replace('fill="currentColor"', `fill="${TONE}"`))}`;
}

/** What a tab on each of Oriel's pages shows where a site's tab shows the site's icon. */
export const PAGE_ICONS: Readonly<Record<InternalPage, string>> = {
  newtab: asImage(ICON_NAMES.newtab),
  history: asImage(ICON_NAMES.history),
  bookmarks: asImage(ICON_NAMES.bookmarks),
  downloads: asImage(ICON_NAMES.downloads),
  settings: asImage(ICON_NAMES.settings),
  licences: asImage(ICON_NAMES.licences),
  extensions: asImage(ICON_NAMES.extensions),
};

/**
 * The tabs as the strip shows them. A site brings its own icon, which the main process fetches. Oriel's pages
 * have none to fetch, so a tab that shows one gets the page's icon here. Every other tab is handed on as it is.
 */
export function withPageIcons(tabs: readonly TabState[]): readonly TabState[] {
  return tabs.map((tab) =>
    tab.content.kind === 'internal' ? { ...tab, favicon: PAGE_ICONS[tab.content.page] } : tab,
  );
}
