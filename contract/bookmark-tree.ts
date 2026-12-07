/**
 * Arithmetic on the bookmark tree, shared by the main process's store and the mock bridge so the two cannot
 * drift. Every function returns a new tree and leaves its argument alone; a change that cannot be made (an
 * unknown id, a folder moved into itself) returns `null`.
 */
import type { OriBookmark } from '../projects/oriel-ui/src/lib/models';

export type BookmarkTree = readonly OriBookmark[];

/** Where a node sits: its parent folder (`null` for the bookmarks bar itself) and its place among its siblings. */
export interface BookmarkPlace {
  readonly parentId: string | null;
  readonly index: number;
}

export interface RemovedBookmark extends BookmarkPlace {
  readonly node: OriBookmark;
  /** The sibling that came right after it, or `null` when it was the last of its folder. */
  readonly beforeId: string | null;
}

/** Folders deeper than this are refused: nobody means to nest that far, and it bounds every walk. */
export const MAX_BOOKMARK_DEPTH = 8;

export function isBookmarkFolder(node: OriBookmark): boolean {
  return node.children !== undefined;
}

export function findBookmark(tree: BookmarkTree, id: string): OriBookmark | undefined {
  for (const node of tree) {
    if (node.id === id) {
      return node;
    }
    const inside = node.children && findBookmark(node.children, id);
    if (inside) {
      return inside;
    }
  }
  return undefined;
}

export function placeOfBookmark(
  tree: BookmarkTree,
  id: string,
  parentId: string | null = null,
): BookmarkPlace | undefined {
  for (const [index, node] of tree.entries()) {
    if (node.id === id) {
      return { parentId, index };
    }
    const inside = node.children && placeOfBookmark(node.children, id, node.id);
    if (inside) {
      return inside;
    }
  }
  return undefined;
}

/** Every bookmark that has an address, in tree order. Folders themselves are left out. */
export function flattenBookmarks(tree: BookmarkTree): readonly OriBookmark[] {
  return tree.flatMap((node) => (node.children ? flattenBookmarks(node.children) : [node]));
}

/** The first bookmark of an address: what the star in the address bar reflects. */
export function bookmarkForUrl(tree: BookmarkTree, url: string): OriBookmark | undefined {
  return flattenBookmarks(tree).find((node) => node.url === url);
}

function depthOf(tree: BookmarkTree, parentId: string | null, depth = 1): number | undefined {
  if (parentId === null) {
    return 0;
  }
  for (const node of tree) {
    if (node.id === parentId) {
      return node.children ? depth : undefined;
    }
    const inside = node.children && depthOf(node.children, parentId, depth + 1);
    if (inside !== undefined) {
      return inside;
    }
  }
  return undefined;
}

function heightOf(node: OriBookmark): number {
  return node.children ? 1 + Math.max(0, ...node.children.map(heightOf)) : 0;
}

/** Applies `change` to the children of one folder (or to the top level), wherever it is. */
function withChildren(
  tree: BookmarkTree,
  parentId: string | null,
  change: (children: BookmarkTree) => BookmarkTree,
): BookmarkTree {
  if (parentId === null) {
    return change(tree);
  }
  return tree.map((node) => {
    if (!node.children) {
      return node;
    }
    return node.id === parentId
      ? { ...node, children: change(node.children) }
      : { ...node, children: withChildren(node.children, parentId, change) };
  });
}

/** Puts `node` into the folder `parentId` at `index` (last when left out or too large). */
export function insertBookmark(
  tree: BookmarkTree,
  node: OriBookmark,
  parentId: string | null = null,
  index?: number,
): BookmarkTree | null {
  const depth = depthOf(tree, parentId);
  if (
    depth === undefined ||
    depth + heightOf(node) > MAX_BOOKMARK_DEPTH ||
    findBookmark(tree, node.id)
  ) {
    return null;
  }
  return withChildren(tree, parentId, (children) => {
    const at = Math.min(Math.max(Math.trunc(index ?? children.length), 0), children.length);
    return [...children.slice(0, at), node, ...children.slice(at)];
  });
}

/** Changes a title, an address or both. A folder has no address to change. */
export function updateBookmark(
  tree: BookmarkTree,
  id: string,
  change: { readonly title?: string; readonly url?: string },
): BookmarkTree | null {
  const node = findBookmark(tree, id);
  if (!node || (change.url !== undefined && isBookmarkFolder(node))) {
    return null;
  }
  const replace = (nodes: BookmarkTree): BookmarkTree =>
    nodes.map((each) => {
      if (each.id === id) {
        return {
          ...each,
          ...(change.title === undefined ? {} : { title: change.title }),
          ...(change.url === undefined ? {} : { url: change.url }),
        };
      }
      return each.children ? { ...each, children: replace(each.children) } : each;
    });
  return replace(tree);
}

/** Takes a bookmark, or a folder with all it holds, out of the tree and says where it was. */
export function removeBookmark(
  tree: BookmarkTree,
  id: string,
): { readonly tree: BookmarkTree; readonly removed: RemovedBookmark } | null {
  const node = findBookmark(tree, id);
  const place = placeOfBookmark(tree, id);
  if (!node || !place) {
    return null;
  }
  const siblings = place.parentId === null ? tree : findBookmark(tree, place.parentId)?.children;
  return {
    tree: withChildren(tree, place.parentId, (children) =>
      children.filter((each) => each.id !== id),
    ),
    removed: { node, ...place, beforeId: siblings?.[place.index + 1]?.id ?? null },
  };
}

/**
 * Puts back what `removeBookmark` took, into the tree as it is by now: in its folder, before the sibling that
 * followed it when that one is still there, and otherwise at the index it had. So removals that are put back in
 * another order than they were made still come back in the order they had. When its folder has gone, or lies too
 * deep by now, it comes back at the end of the bookmarks bar itself. `null` when its id is in the tree again.
 */
export function restoreBookmark(tree: BookmarkTree, removed: RemovedBookmark): BookmarkTree | null {
  const { node, parentId, index, beforeId } = removed;
  const siblings = parentId === null ? tree : findBookmark(tree, parentId)?.children;
  const before =
    beforeId === null ? -1 : (siblings ?? []).findIndex((each) => each.id === beforeId);
  return (
    insertBookmark(tree, node, parentId, before >= 0 ? before : index) ??
    insertBookmark(tree, node, null)
  );
}

/** Moves a node to `index` among the children of `parentId`, counted without the node itself. */
export function moveBookmark(
  tree: BookmarkTree,
  id: string,
  parentId: string | null,
  index: number,
): BookmarkTree | null {
  const taken = removeBookmark(tree, id);
  if (!taken || parentId === id) {
    return null;
  }
  // The target folder is gone from the tree if it was inside the node being moved: the insert refuses that.
  return insertBookmark(taken.tree, taken.removed.node, parentId, index);
}
