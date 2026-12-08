import {
  type BookmarksState,
  type BookmarkTree,
  findBookmark,
  insertBookmark,
  moveBookmark,
  type OriBookmark,
  type RemovedBookmark,
  removeBookmark,
  restoreBookmark,
  updateBookmark,
} from '@oriel/contract';
import type { BookmarksStore } from '../services';
import { createStore } from '../store';

export interface BookmarksStoreDeps {
  /** The tree saved last time. Anything that is not a tree is ignored. */
  readonly saved?: unknown;
  /** Called with the tree after every change, to save it. */
  readonly save?: (items: BookmarkTree) => void;
  /** Makes an id no other bookmark has. Tests pass a counter. */
  readonly newId?: () => string;
}

/**
 * How many removals can still be undone. "Undo" is offered by a notice that shows for a few seconds, in the
 * window that removed; a few windows and a few removals in a row are covered, and nothing is kept for long.
 */
export const KEPT_REMOVALS = 16;

let counter = 0;
const defaultId = (): string => `bm-${Date.now().toString(36)}-${(++counter).toString(36)}`;

/** Reads a saved tree, dropping whatever is not a bookmark or a folder. */
export function readBookmarks(value: unknown, seen = new Set<string>(), depth = 0): BookmarkTree {
  if (!Array.isArray(value) || depth > 16) {
    return [];
  }
  const nodes: OriBookmark[] = [];
  for (const raw of value as readonly unknown[]) {
    if (typeof raw !== 'object' || raw === null) {
      continue;
    }
    const { id, title, url, children } = raw as Record<string, unknown>;
    if (typeof id !== 'string' || !id || seen.has(id) || typeof title !== 'string') {
      continue;
    }
    if (Array.isArray(children)) {
      seen.add(id);
      nodes.push({ id, title, children: readBookmarks(children, seen, depth + 1) });
    } else if (typeof url === 'string' && url) {
      seen.add(id);
      nodes.push({ id, title, url });
    }
  }
  return nodes;
}

/** The bookmarks bar and its folders. The tree arithmetic is the contract's; this adds ids, undo and saving. */
export function createBookmarksStore(deps: BookmarksStoreDeps = {}): BookmarksStore {
  const newId = deps.newId ?? defaultId;
  const store = createStore<BookmarksState>({ items: readBookmarks(deps.saved) });
  /** What was removed lately, by the id of the removed item, oldest first. */
  const removed = new Map<string, RemovedBookmark>();

  /** Keeps a change that could be made; says whether it could. */
  function commit(items: BookmarkTree | null): boolean {
    if (!items) {
      return false;
    }
    store.set({ items });
    deps.save?.(items);
    return true;
  }

  function insert(node: OriBookmark, parentId: string | undefined, index?: number): string | null {
    return commit(insertBookmark(store.get().items, node, parentId ?? null, index))
      ? node.id
      : null;
  }

  return {
    get: store.get,
    subscribe: store.subscribe,
    add: ({ title, url, parentId, index }) =>
      insert({ id: newId(), title: title.trim() || url, url }, parentId, index),
    addFolder: ({ title, parentId, index }) =>
      insert({ id: newId(), title: title.trim() || 'New folder', children: [] }, parentId, index),
    update({ id, title, url }) {
      const current = findBookmark(store.get().items, id);
      if (!current) {
        return false;
      }
      return commit(
        updateBookmark(store.get().items, id, {
          ...(title === undefined ? {} : { title: title.trim() || current.title }),
          ...(url === undefined ? {} : { url }),
        }),
      );
    },
    move: ({ id, parentId, index }) => commit(moveBookmark(store.get().items, id, parentId, index)),
    remove(id) {
      const result = removeBookmark(store.get().items, id);
      if (!result) {
        return false;
      }
      removed.set(id, result.removed);
      const oldest = removed.keys().next();
      if (removed.size > KEPT_REMOVALS && !oldest.done) {
        removed.delete(oldest.value);
      }
      return commit(result.tree);
    },
    undoRemove(id) {
      const taken = removed.get(id);
      if (!taken) {
        return false;
      }
      removed.delete(id);
      return commit(restoreBookmark(store.get().items, taken));
    },
  };
}
