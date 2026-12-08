import { OriBookmark } from '../models';
import { arrange, fitCount, menuItems, OVERFLOW_ID } from './arrange';

const NOTES: OriBookmark = { id: 'a', title: 'Orchard Notes', url: 'https://orchard.example/' };
const TIDES: OriBookmark = { id: 'b', title: 'Tide times', url: 'https://tides.example/' };
const WALKS: OriBookmark = { id: 'c21', title: 'Lighthouse walks', url: 'https://walks.example/' };
const GUIDE: OriBookmark = { id: 'c1', title: 'Signals guide', url: 'https://angular.dev/' };
const READING: OriBookmark = {
  id: 'c',
  title: 'Reading',
  children: [GUIDE, { id: 'c2', title: 'Later', children: [WALKS] }],
};
const MAIL: OriBookmark = { id: 'd', title: 'Fieldwork Mail', url: 'https://mail.example/' };

const titles = (items: readonly OriBookmark[]): string[] => items.map((item) => item.title);
const ALL = 'All bookmarks';

describe('menuItems', () => {
  it('gives the bookmarks of a folder as they are', () => {
    expect(menuItems([NOTES, TIDES])).toEqual([NOTES, TIDES]);
  });

  it('puts the bookmarks of an inner folder in its place, named with the folders they came through', () => {
    const items = menuItems([NOTES, READING, MAIL]);
    expect(titles(items)).toEqual([
      'Orchard Notes',
      'Reading / Signals guide',
      'Reading / Later / Lighthouse walks',
      'Fieldwork Mail',
    ]);
    // Still the same bookmarks: the bar opens them by their address and tells them apart by their id.
    expect(items.map((item) => item.id)).toEqual(['a', 'c1', 'c21', 'd']);
    expect(items.every((item) => item.url && !item.children)).toBe(true);
  });

  it('gives nothing for a folder with nothing in it', () => {
    expect(menuItems([{ id: 'e', title: 'Empty', children: [] }])).toEqual([]);
  });
});

describe('fitCount', () => {
  it('is every item when they all fit, with no room kept for the folder', () => {
    expect(fitCount([100, 100, 100], 150, 4, 308)).toBe(3);
  });

  it('counts the gaps between items', () => {
    expect(fitCount([100, 100, 100], 150, 4, 307)).toBeLessThan(3);
  });

  it('keeps room for the folder when they do not all fit', () => {
    // 150 for the folder, then 104 for each item with its gap: two fit in 358, and only one in 357.
    expect(fitCount([100, 100, 100, 100], 150, 4, 358)).toBe(2);
    expect(fitCount([100, 100, 100, 100], 150, 4, 357)).toBe(1);
  });

  it('stops at the first item that does not fit, even when a later one would', () => {
    expect(fitCount([100, 300, 20], 150, 4, 300)).toBe(1);
  });

  it('is none when not even the first item fits beside the folder', () => {
    expect(fitCount([100, 100], 150, 4, 200)).toBe(0);
  });

  it('is none for no items', () => {
    expect(fitCount([], 150, 4, 500)).toBe(0);
  });
});

describe('arrange', () => {
  const items = [NOTES, TIDES, READING, MAIL];

  it('gives every item and no folder of its own before anything is measured', () => {
    expect(titles(arrange(items, null, ALL))).toEqual(['Orchard Notes', 'Tide times', 'Reading', 'Fieldwork Mail']);
  });

  it('gives every item and no folder of its own when they all fit', () => {
    expect(titles(arrange(items, 4, ALL))).toEqual(titles(items));
    expect(titles(arrange(items, 9, ALL))).toEqual(titles(items));
  });

  it('gives the items that fit, then one folder with the rest', () => {
    const shown = arrange(items, 2, ALL);
    expect(titles(shown)).toEqual(['Orchard Notes', 'Tide times', 'All bookmarks']);
    const folder = shown.at(-1);
    expect(folder?.id).toBe(OVERFLOW_ID);
    expect(titles(folder?.children ?? [])).toEqual([
      'Reading / Signals guide',
      'Reading / Later / Lighthouse walks',
      'Fieldwork Mail',
    ]);
  });

  it('names the folder with the words it is given', () => {
    expect(arrange(items, 1, 'Alle Lesezeichen').at(-1)?.title).toBe('Alle Lesezeichen');
  });

  it('gives only the folder when nothing fits', () => {
    for (const count of [0, -1]) {
      const shown = arrange(items, count, ALL);
      expect(titles(shown)).toEqual(['All bookmarks']);
      // The five bookmarks of the four items: the folder gives its two.
      expect(shown[0]?.children).toHaveLength(5);
    }
  });

  it('lists what is in a folder on the bar without its inner folders', () => {
    const reading = arrange(items, null, ALL)[2];
    expect(titles(reading?.children ?? [])).toEqual(['Signals guide', 'Later / Lighthouse walks']);
  });

  it('gives nothing for no bookmarks', () => {
    expect(arrange([], null, ALL)).toEqual([]);
    expect(arrange([], 0, ALL)).toEqual([]);
  });
});
