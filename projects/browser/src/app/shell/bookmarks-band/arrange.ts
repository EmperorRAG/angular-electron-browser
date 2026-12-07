import type { OriBookmark } from '@oriel/contract';

/** The folder that holds the bookmarks the bar has no room for. Its id is one no saved bookmark has. */
export const OVERFLOW_FOLDER = {
  id: 'ori:bookmarks-overflow',
  title: 'All bookmarks',
} as const satisfies OriBookmark;

/**
 * What a folder's menu lists. The bar's menu is one flat list with no menus inside it, so a folder inside a
 * folder gives its bookmarks in its place, each named with the folders it came through:
 * "Later / Lighthouse walks". A folder with nothing in it gives nothing.
 */
export function menuItems(
  nodes: readonly OriBookmark[],
  path: readonly string[] = [],
): readonly OriBookmark[] {
  return nodes.flatMap((node) => {
    if (node.children) {
      return menuItems(node.children, [...path, node.title]);
    }
    return path.length ? [{ ...node, title: [...path, node.title].join(' / ') }] : [node];
  });
}

/**
 * How many of the leading items fit in `available` pixels. When they do not all fit, the folder that takes the
 * rest needs `overflow` pixels of its own after them, so fewer fit; the answer may be none at all.
 */
export function fitCount(
  widths: readonly number[],
  overflow: number,
  gap: number,
  available: number,
): number {
  const all = widths.reduce((sum, width) => sum + width, 0) + gap * Math.max(widths.length - 1, 0);
  if (all <= available) {
    return widths.length;
  }
  let used = overflow;
  let count = 0;
  for (const width of widths) {
    used += width + gap;
    if (used > available) {
      break;
    }
    count += 1;
  }
  return count;
}

/**
 * The items to give the bar when only the first `count` fit: those, then one folder with everything else in
 * it. With `count` of `null` (nothing is measured yet), or one that takes in every item, the bar gets them all
 * and no such folder.
 */
export function arrange(
  items: readonly OriBookmark[],
  count: number | null,
): readonly OriBookmark[] {
  const shown = items.map((item) =>
    item.children ? { ...item, children: menuItems(item.children) } : item,
  );
  if (count === null || count >= items.length) {
    return shown;
  }
  const kept = Math.max(count, 0);
  return [...shown.slice(0, kept), { ...OVERFLOW_FOLDER, children: menuItems(items.slice(kept)) }];
}
