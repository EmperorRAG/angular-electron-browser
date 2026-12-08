/**
 * What the Bookmarks page works out from the tree the main process sends: what a search finds, where something
 * may be put, and which row is next to another. Every function only reads the tree.
 */
import {
  type BookmarkTree,
  findBookmark,
  MAX_BOOKMARK_DEPTH,
  type OriBookmark,
  placeOfBookmark,
} from '@oriel/contract';
import { holdsEvery } from './page-text';

/** A bookmark that a search found, with the titles of the folders around it, outermost first. */
export interface BookmarkMatch {
  readonly node: OriBookmark;
  readonly path: readonly string[];
}

/** Somewhere a bookmark or a folder can be put: the bookmarks bar itself (`id` is `null`) or a folder in it. */
export interface BookmarkFolder {
  readonly id: string | null;
  /** The titles of the folders from the bar down to this one. Empty for the bar. */
  readonly path: readonly string[];
  /** 0 for the bar, 1 for a folder on the bar, and so on down. */
  readonly depth: number;
}

/**
 * Every bookmark whose title or address holds all of `terms` (see `searchTerms`), in tree order. Folders are
 * never results.
 */
export function searchBookmarks(
  tree: BookmarkTree,
  terms: readonly string[],
  path: readonly string[] = [],
): readonly BookmarkMatch[] {
  if (!terms.length) {
    return [];
  }
  return tree.flatMap((node): readonly BookmarkMatch[] => {
    if (node.children) {
      return searchBookmarks(node.children, terms, [...path, node.title]);
    }
    return holdsEvery(`${node.title} ${node.url ?? ''}`, terms) ? [{ node, path }] : [];
  });
}

/** How many levels of folders a node brings with it: 0 for a bookmark, 1 for a folder without folders in it. */
export function heightOfBookmark(node: OriBookmark): number {
  return node.children ? 1 + Math.max(0, ...node.children.map(heightOfBookmark)) : 0;
}

/** How many bookmarks and folders a folder holds, at any depth. */
export function countInside(node: OriBookmark): number {
  return (node.children ?? []).reduce((count, child) => count + 1 + countInside(child), 0);
}

/**
 * The bookmarks bar and every folder that something `height` levels tall may go into without nesting deeper than
 * the main process allows, in tree order. Give the id of a folder that is being moved to leave out the folder
 * itself and everything inside it.
 */
export function destinations(
  tree: BookmarkTree,
  height: number,
  movingId?: string,
): readonly BookmarkFolder[] {
  const within = (
    nodes: BookmarkTree,
    path: readonly string[],
    depth: number,
  ): readonly BookmarkFolder[] =>
    nodes.flatMap((node): readonly BookmarkFolder[] => {
      if (!node.children || node.id === movingId || depth + height > MAX_BOOKMARK_DEPTH) {
        return [];
      }
      const here = [...path, node.title];
      return [{ id: node.id, path: here, depth }, ...within(node.children, here, depth + 1)];
    });
  return [{ id: null, path: [], depth: 0 }, ...within(tree, [], 1)];
}

/** A folder's name for people, with the folders around it: "Bookmarks bar", or "Reading / Later". */
export function folderLabel(path: readonly string[]): string {
  return path.length ? path.join(' / ') : 'Bookmarks bar';
}

/** What a folder holds: the bar's own items for `null`. `undefined` when there is no such folder. */
export function childrenOf(
  tree: BookmarkTree,
  parentId: string | null,
): readonly OriBookmark[] | undefined {
  return parentId === null ? tree : findBookmark(tree, parentId)?.children;
}

/** The ids of the folders around a node, outermost first. `undefined` when the tree does not hold the node. */
export function ancestorsOf(
  tree: BookmarkTree,
  id: string,
  around: readonly string[] = [],
): readonly string[] | undefined {
  for (const node of tree) {
    if (node.id === id) {
      return around;
    }
    const inside = node.children && ancestorsOf(node.children, id, [...around, node.id]);
    if (inside) {
      return inside;
    }
  }
  return undefined;
}

/** Whether a node has a sibling one place before it (`by` -1) or after it (`by` 1) to change places with. */
export function canMoveBy(tree: BookmarkTree, id: string, by: -1 | 1): boolean {
  const place = placeOfBookmark(tree, id);
  const siblings = place && childrenOf(tree, place.parentId);
  return !!place && !!siblings && siblings[place.index + by] !== undefined;
}

/**
 * The rows to try, in order, when the row of `id` goes away: the one after it, the one before it, then the
 * folder it is in. Empty when it is the only thing on the bar.
 */
export function neighboursOf(tree: BookmarkTree, id: string): readonly string[] {
  const place = placeOfBookmark(tree, id);
  const siblings = place && childrenOf(tree, place.parentId);
  if (!place || !siblings) {
    return [];
  }
  return [siblings[place.index + 1]?.id, siblings[place.index - 1]?.id, place.parentId].filter(
    (each): each is string => typeof each === 'string',
  );
}
