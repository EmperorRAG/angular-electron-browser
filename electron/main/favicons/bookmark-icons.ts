import type { BookmarksState, OriBookmark } from '@oriel/contract';

/**
 * The bookmarks as the window UI shows them: each one with the icon of its site, where one is known. The store
 * keeps no icons of its own, so a bookmark's icon is always the site's latest. Pure.
 */
export function withBookmarkIcons(
  state: BookmarksState,
  iconOf: (pageUrl: string) => string | null,
): BookmarksState {
  const withIcon = (item: OriBookmark): OriBookmark => {
    if (item.children) {
      return { ...item, children: item.children.map(withIcon) };
    }
    return item.url && !item.favicon ? { ...item, favicon: iconOf(item.url) } : item;
  };
  return { ...state, items: state.items.map(withIcon) };
}
