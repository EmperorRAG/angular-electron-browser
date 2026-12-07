import type { HistoryIndexEntry, OriBookmark } from '@oriel/contract';
import { toDisplayUrl } from 'oriel-ui';

/** One link tile on the New tab page. */
export interface Tile {
  /** What tells this tile from the others in its section. */
  readonly key: string;
  readonly url: string;
  readonly title: string;
  readonly favicon: string | null;
}

/** How many tiles a section shows at most. More would push the second section out of sight. */
export const MAX_TILES = 8;

/** What counts as one site: the origin, or the whole address where there is none (a file, for instance). */
function siteOf(url: string): string {
  if (!URL.canParse(url)) {
    return url;
  }
  const { origin } = new URL(url);
  return origin === 'null' ? url : origin;
}

/** The page's own title, or the site's name when the page never gave one. */
function titleOf(title: string, url: string): string {
  const own = title.trim();
  return own && own !== url ? own : toDisplayUrl(url, 'host');
}

/** The most visited sites: the best address of each site, the best site first. */
export function topSites(index: readonly HistoryIndexEntry[]): readonly Tile[] {
  const best = new Map<string, HistoryIndexEntry>();
  for (const entry of [...index].sort((a, b) => b.score - a.score)) {
    const site = siteOf(entry.url);
    if (!best.has(site)) {
      best.set(site, entry);
    }
    if (best.size === MAX_TILES) {
      break;
    }
  }
  return [...best.values()].map(({ url, title, favicon }) => ({
    key: url,
    url,
    title: titleOf(title, url),
    // A site whose icon is not known shows the globe.
    favicon: favicon ?? null,
  }));
}

/** The first bookmarks of the bookmarks bar itself. Folders, and what is inside them, are left out. */
export function firstBookmarks(items: readonly OriBookmark[]): readonly Tile[] {
  const tiles: Tile[] = [];
  for (const { id, url, title, favicon, children } of items) {
    if (url && !children) {
      tiles.push({ key: id, url, title: titleOf(title, url), favicon: favicon ?? null });
    }
    if (tiles.length === MAX_TILES) {
      break;
    }
  }
  return tiles;
}
