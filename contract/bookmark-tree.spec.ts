import { describe, expect, it } from 'vitest';
import {
  bookmarkForUrl,
  type BookmarkTree,
  findBookmark,
  flattenBookmarks,
  insertBookmark,
  MAX_BOOKMARK_DEPTH,
  moveBookmark,
  placeOfBookmark,
  removeBookmark,
  updateBookmark,
} from './bookmark-tree';

const TREE: BookmarkTree = [
  { id: 'a', title: 'Notes', url: 'https://notes.example/' },
  {
    id: 'f',
    title: 'Reading',
    children: [
      { id: 'b', title: 'Signals', url: 'https://docs.example/signals' },
      {
        id: 'g',
        title: 'Later',
        children: [{ id: 'c', title: 'Radio', url: 'https://radio.example/' }],
      },
    ],
  },
  { id: 'd', title: 'Mail', url: 'https://mail.example/' },
];

const ids = (tree: BookmarkTree): string =>
  tree.map((node) => (node.children ? `${node.id}[${ids(node.children)}]` : node.id)).join(' ');

describe('bookmark tree', () => {
  it('finds nodes and their places at any depth', () => {
    expect(findBookmark(TREE, 'c')?.title).toBe('Radio');
    expect(findBookmark(TREE, 'zz')).toBeUndefined();
    expect(placeOfBookmark(TREE, 'a')).toEqual({ parentId: null, index: 0 });
    expect(placeOfBookmark(TREE, 'g')).toEqual({ parentId: 'f', index: 1 });
    expect(placeOfBookmark(TREE, 'c')).toEqual({ parentId: 'g', index: 0 });
  });

  it('lists every bookmark with an address, in order, and finds one by address', () => {
    expect(flattenBookmarks(TREE).map((node) => node.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(bookmarkForUrl(TREE, 'https://radio.example/')?.id).toBe('c');
    expect(bookmarkForUrl(TREE, 'https://nowhere.example/')).toBeUndefined();
  });

  it('inserts at the end by default, at an index when given, and into folders', () => {
    const node = { id: 'n', title: 'New', url: 'https://new.example/' };
    expect(ids(insertBookmark(TREE, node) ?? [])).toBe('a f[b g[c]] d n');
    expect(ids(insertBookmark(TREE, node, null, 0) ?? [])).toBe('n a f[b g[c]] d');
    expect(ids(insertBookmark(TREE, node, 'f', 1) ?? [])).toBe('a f[b n g[c]] d');
    expect(ids(insertBookmark(TREE, node, 'g', 99) ?? [])).toBe('a f[b g[c n]] d');
  });

  it('refuses an insert into a bookmark, an unknown folder, or with an id already in use', () => {
    const node = { id: 'n', title: 'New', url: 'https://new.example/' };
    expect(insertBookmark(TREE, node, 'a')).toBeNull();
    expect(insertBookmark(TREE, node, 'zz')).toBeNull();
    expect(insertBookmark(TREE, { ...node, id: 'c' })).toBeNull();
  });

  it('refuses to nest folders deeper than the limit', () => {
    let tree: BookmarkTree = [];
    let parent: string | null = null;
    for (let depth = 1; depth <= MAX_BOOKMARK_DEPTH; depth++) {
      const next = insertBookmark(tree, { id: `f${depth}`, title: 'Folder', children: [] }, parent);
      expect(next, `depth ${depth}`).not.toBeNull();
      tree = next ?? tree;
      parent = `f${depth}`;
    }
    expect(insertBookmark(tree, { id: 'deep', title: 'Folder', children: [] }, parent)).toBeNull();
    expect(
      insertBookmark(tree, { id: 'leaf', title: 'Leaf', url: 'https://leaf.example/' }, parent),
    ).not.toBeNull();
  });

  it('updates titles and addresses, but a folder has no address', () => {
    const renamed = updateBookmark(TREE, 'c', { title: 'Harbour Radio' });
    expect(findBookmark(renamed ?? [], 'c')).toEqual({
      id: 'c',
      title: 'Harbour Radio',
      url: 'https://radio.example/',
    });
    expect(findBookmark(updateBookmark(TREE, 'f', { title: 'Read' }) ?? [], 'f')?.title).toBe(
      'Read',
    );
    expect(updateBookmark(TREE, 'f', { url: 'https://x.example/' })).toBeNull();
    expect(updateBookmark(TREE, 'zz', { title: 'x' })).toBeNull();
  });

  it('removes a node with everything in it and says where it was', () => {
    const result = removeBookmark(TREE, 'g');
    expect(ids(result?.tree ?? [])).toBe('a f[b] d');
    expect(result?.removed).toMatchObject({ parentId: 'f', index: 1 });
    expect(result?.removed.node.children).toHaveLength(1);
    expect(removeBookmark(TREE, 'zz')).toBeNull();
  });

  it('puts a removed node back where it was', () => {
    const result = removeBookmark(TREE, 'b');
    const { node, parentId, index } = result?.removed ?? {
      node: TREE[0]!,
      parentId: null,
      index: 0,
    };
    expect(insertBookmark(result?.tree ?? [], node, parentId, index)).toEqual(TREE);
  });

  it('moves within a folder, between folders and to the top', () => {
    expect(ids(moveBookmark(TREE, 'd', null, 0) ?? [])).toBe('d a f[b g[c]]');
    expect(ids(moveBookmark(TREE, 'a', null, 2) ?? [])).toBe('f[b g[c]] d a');
    expect(ids(moveBookmark(TREE, 'a', 'g', 0) ?? [])).toBe('f[b g[a c]] d');
    expect(ids(moveBookmark(TREE, 'c', null, 1) ?? [])).toBe('a c f[b g[]] d');
  });

  it('refuses to move a folder into itself or into something it holds', () => {
    expect(moveBookmark(TREE, 'f', 'f', 0)).toBeNull();
    expect(moveBookmark(TREE, 'f', 'g', 0)).toBeNull();
    expect(moveBookmark(TREE, 'zz', null, 0)).toBeNull();
  });

  it('never changes the tree it was given', () => {
    const before = JSON.stringify(TREE);
    insertBookmark(TREE, { id: 'n', title: 'New', url: 'https://new.example/' }, 'f');
    updateBookmark(TREE, 'a', { title: 'x' });
    removeBookmark(TREE, 'f');
    moveBookmark(TREE, 'a', 'g', 0);
    expect(JSON.stringify(TREE)).toBe(before);
  });
});
