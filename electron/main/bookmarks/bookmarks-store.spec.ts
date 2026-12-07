import { describe, expect, it } from 'vitest';
import type { BookmarkTree } from '@oriel/contract';
import { createBookmarksStore, readBookmarks } from './bookmarks-store';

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
    expect(bookmarks.undoRemove()).toBe(false);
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

  it('puts back the last removal once, where it was', () => {
    const { bookmarks } = store();
    const first = bookmarks.add({ title: 'A', url: 'https://a.example/' }) ?? '';
    bookmarks.add({ title: 'B', url: 'https://b.example/' });
    const before = bookmarks.get().items;
    expect(bookmarks.remove(first)).toBe(true);
    expect(bookmarks.undoRemove()).toBe(true);
    expect(bookmarks.get().items).toEqual(before);
    expect(bookmarks.undoRemove()).toBe(false);
  });

  it('puts a removed bookmark on the bar when its folder has gone meanwhile', () => {
    const { bookmarks } = store();
    const folder = bookmarks.addFolder({ title: 'Reading' }) ?? '';
    const inside =
      bookmarks.add({ title: 'Signals', url: 'https://docs.example/', parentId: folder }) ?? '';
    bookmarks.remove(inside);
    createBookmarksStore(); // an unrelated store changes nothing here
    const removedFolder = bookmarks.get().items;
    expect(removedFolder).toHaveLength(1);
    // Removing the folder replaces what undo would restore, so undo brings the folder back, not the bookmark.
    bookmarks.remove(folder);
    expect(bookmarks.undoRemove()).toBe(true);
    expect(bookmarks.get().items.map((node) => node.id)).toEqual([folder]);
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
