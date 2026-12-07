import { describe, expect, it } from 'vitest';
import type { BookmarkTree } from '@oriel/contract';
import { createBookmarksStore, KEPT_REMOVALS, readBookmarks } from './bookmarks-store';

function store(saved?: unknown) {
  let n = 0;
  const saves: BookmarkTree[] = [];
  const bookmarks = createBookmarksStore({
    saved,
    newId: () => `n${++n}`,
    save: (items) => saves.push(items),
  });
  return { bookmarks, saves };
}

describe('bookmarks store', () => {
  it('adds bookmarks and folders, saves each change and tells listeners', () => {
    const { bookmarks, saves } = store();
    let told = 0;
    bookmarks.subscribe(() => told++);
    const folder = bookmarks.addFolder({ title: 'Reading' });
    const inside = bookmarks.add({
      title: 'Signals',
      url: 'https://docs.example/',
      parentId: folder ?? '',
    });
    bookmarks.add({ title: '  ', url: 'https://notes.example/', index: 0 });
    expect(folder).toBe('n1');
    expect(inside).toBe('n2');
    expect(bookmarks.get().items).toEqual([
      { id: 'n3', title: 'https://notes.example/', url: 'https://notes.example/' },
      {
        id: 'n1',
        title: 'Reading',
        children: [{ id: 'n2', title: 'Signals', url: 'https://docs.example/' }],
      },
    ]);
    expect(told).toBe(3);
    expect(saves).toHaveLength(3);
  });

  it('answers null or false for what cannot be done, and changes nothing', () => {
    const { bookmarks, saves } = store();
    expect(
      bookmarks.add({ title: 'x', url: 'https://x.example/', parentId: 'nowhere' }),
    ).toBeNull();
    expect(bookmarks.update({ id: 'nowhere', title: 'x' })).toBe(false);
    expect(bookmarks.move({ id: 'nowhere', parentId: null, index: 0 })).toBe(false);
    expect(bookmarks.remove('nowhere')).toBe(false);
    expect(bookmarks.undoRemove('nowhere')).toBe(false);
    expect(saves).toHaveLength(0);
  });

  it('keeps the old title when the new one is blank', () => {
    const { bookmarks } = store();
    const id = bookmarks.add({ title: 'Notes', url: 'https://notes.example/' }) ?? '';
    bookmarks.update({ id, title: '   ', url: 'https://notes.example/new' });
    expect(bookmarks.get().items).toEqual([
      { id, title: 'Notes', url: 'https://notes.example/new' },
    ]);
  });

  it('puts back a removal once, where it was', () => {
    const { bookmarks } = store();
    const first = bookmarks.add({ title: 'A', url: 'https://a.example/' }) ?? '';
    bookmarks.add({ title: 'B', url: 'https://b.example/' });
    const before = bookmarks.get().items;
    expect(bookmarks.remove(first)).toBe(true);
    expect(bookmarks.undoRemove(first)).toBe(true);
    expect(bookmarks.get().items).toEqual(before);
    expect(bookmarks.undoRemove(first)).toBe(false);
  });

  it('puts back the removal it is asked for, never another', () => {
    const { bookmarks, saves } = store();
    const a = bookmarks.add({ title: 'A', url: 'https://a.example/' }) ?? '';
    const b = bookmarks.add({ title: 'B', url: 'https://b.example/' }) ?? '';
    const c = bookmarks.add({ title: 'C', url: 'https://c.example/' }) ?? '';
    // One window removes A; then another removes B.
    bookmarks.remove(a);
    bookmarks.remove(b);
    const saved = saves.length;

    // The first window's "Undo" brings back A, not what was removed last.
    expect(bookmarks.undoRemove(a)).toBe(true);
    expect(bookmarks.get().items.map((node) => node.id)).toEqual([a, c]);
    // The second window's "Undo" still has its own.
    expect(bookmarks.undoRemove(b)).toBe(true);
    expect(bookmarks.get().items.map((node) => node.id)).toEqual([a, b, c]);
    // What is in the tree was never removed: asking for it changes nothing.
    expect(bookmarks.undoRemove(c)).toBe(false);
    expect(saves).toHaveLength(saved + 2);
  });

  it('puts a removed bookmark on the bar when its folder has gone meanwhile', () => {
    const { bookmarks } = store();
    const folder = bookmarks.addFolder({ title: 'Reading' }) ?? '';
    const inside =
      bookmarks.add({ title: 'Signals', url: 'https://docs.example/', parentId: folder }) ?? '';
    bookmarks.remove(inside);
    bookmarks.remove(folder);
    expect(bookmarks.get().items).toEqual([]);

    expect(bookmarks.undoRemove(inside)).toBe(true);
    expect(bookmarks.get().items.map((node) => node.id)).toEqual([inside]);
    // The folder comes back as it was when it was removed: without the bookmark that had left it already.
    expect(bookmarks.undoRemove(folder)).toBe(true);
    expect(bookmarks.get().items).toEqual([
      { id: folder, title: 'Reading', children: [] },
      { id: inside, title: 'Signals', url: 'https://docs.example/' },
    ]);
  });

  it('keeps only the last removals', () => {
    const { bookmarks } = store();
    const ids = Array.from(
      { length: KEPT_REMOVALS + 1 },
      (_, n) => bookmarks.add({ title: `Page ${n}`, url: `https://example.com/${n}` }) ?? '',
    );
    for (const id of ids) {
      bookmarks.remove(id);
    }
    const [oldest, ...kept] = ids;

    expect(bookmarks.undoRemove(oldest ?? '')).toBe(false);
    for (const id of kept) {
      expect(bookmarks.undoRemove(id)).toBe(true);
    }
    expect(bookmarks.get().items).toHaveLength(KEPT_REMOVALS);
  });

  it('reads a saved tree and drops what is not a bookmark', () => {
    const saved = [
      { id: 'a', title: 'Notes', url: 'https://notes.example/' },
      { id: 'a', title: 'Same id twice', url: 'https://dup.example/' },
      {
        id: 'f',
        title: 'Reading',
        children: [{ id: 'b', title: 'Signals', url: 'https://docs.example/' }, 7],
      },
      { id: 'x', title: 'No address' },
      { title: 'No id', url: 'https://x.example/' },
      'nonsense',
    ];
    expect(readBookmarks(saved)).toEqual([
      { id: 'a', title: 'Notes', url: 'https://notes.example/' },
      {
        id: 'f',
        title: 'Reading',
        children: [{ id: 'b', title: 'Signals', url: 'https://docs.example/' }],
      },
    ]);
    expect(readBookmarks('nonsense')).toEqual([]);
    expect(store(saved).bookmarks.get().items).toHaveLength(2);
  });
});
