import {
  type BookmarkTree,
  insertBookmark,
  MAX_BOOKMARK_DEPTH,
  moveBookmark,
  type OriBookmark,
} from '@oriel/contract';
import {
  ancestorsOf,
  canMoveBy,
  childrenOf,
  countInside,
  destinations,
  folderLabel,
  heightOfBookmark,
  neighboursOf,
  searchBookmarks,
} from './bookmark-view';
import { searchTerms } from './page-text';

const WALKS: OriBookmark = {
  id: 'b3',
  title: 'Lighthouse walks',
  url: 'https://walks.example/lighthouses',
};
const LATER: OriBookmark = { id: 'f2', title: 'Later', children: [WALKS] };
const SIGNALS: OriBookmark = {
  id: 'b2',
  title: 'Signals guide',
  url: 'https://docs.example/guide/signals',
};
const READING: OriBookmark = { id: 'f1', title: 'Reading', children: [SIGNALS, LATER] };
const NOTES: OriBookmark = { id: 'b1', title: 'Orchard Notes', url: 'https://notes.example/' };
const EMPTY: OriBookmark = { id: 'f3', title: 'Recipes', children: [] };
const MAIL: OriBookmark = { id: 'b4', title: 'Fieldwork Mail', url: 'https://mail.example/inbox' };
const TREE: BookmarkTree = [NOTES, READING, EMPTY, MAIL];

/** Folders inside folders, one per level, as deep as the main process allows: `c1` holds `c2`, and so on. */
function chain(level = 1): BookmarkTree {
  return [
    {
      id: `c${level}`,
      title: `Level ${level}`,
      children: level < MAX_BOOKMARK_DEPTH ? chain(level + 1) : [],
    },
  ];
}

/** A bookmark (height 0), or a folder with that many levels of folders, itself included. */
function ofHeight(height: number, id = 'm'): OriBookmark {
  return height === 0
    ? { id, title: 'A bookmark', url: 'https://example.com/' }
    : { id, title: 'A folder', children: height > 1 ? [ofHeight(height - 1, `${id}-in`)] : [] };
}

const CHAIN_IDS = Array.from({ length: MAX_BOOKMARK_DEPTH }, (_, index) => `c${index + 1}`);

describe('bookmark view', () => {
  describe('searching', () => {
    it('finds bookmarks by title or address, with the folders around each', () => {
      expect(searchBookmarks(TREE, searchTerms('lighthouse'))).toEqual([
        { node: WALKS, path: ['Reading', 'Later'] },
      ]);
      expect(searchBookmarks(TREE, searchTerms('docs.example'))).toEqual([
        { node: SIGNALS, path: ['Reading'] },
      ]);
    });

    it('wants every word, in any order, whatever the case', () => {
      expect(searchBookmarks(TREE, searchTerms('EXAMPLE  orchard'))).toEqual([
        { node: NOTES, path: [] },
      ]);
      expect(searchBookmarks(TREE, searchTerms('orchard lighthouse'))).toEqual([]);
    });

    it('never gives a folder as a result, and finds nothing for no words', () => {
      expect(searchBookmarks(TREE, searchTerms('reading'))).toEqual([]);
      expect(searchBookmarks(TREE, [])).toEqual([]);
    });

    it('keeps the order of the tree', () => {
      const found = searchBookmarks(TREE, searchTerms('example'));
      expect(found.map((match) => match.node.id)).toEqual(['b1', 'b2', 'b3', 'b4']);
    });
  });

  it('measures how many levels of folders a node brings and how much a folder holds', () => {
    expect(heightOfBookmark(NOTES)).toBe(0);
    expect(heightOfBookmark(EMPTY)).toBe(1);
    expect(heightOfBookmark(READING)).toBe(2);
    expect(countInside(NOTES)).toBe(0);
    expect(countInside(EMPTY)).toBe(0);
    expect(countInside(READING)).toBe(3);
  });

  describe('where something may go', () => {
    it('lists the bookmarks bar first, then every folder in tree order', () => {
      expect(destinations(TREE, 0)).toEqual([
        { id: null, path: [], depth: 0 },
        { id: 'f1', path: ['Reading'], depth: 1 },
        { id: 'f2', path: ['Reading', 'Later'], depth: 2 },
        { id: 'f3', path: ['Recipes'], depth: 1 },
      ]);
    });

    it('never offers a folder itself or anything inside it', () => {
      const offered = destinations(TREE, heightOfBookmark(READING), READING.id);
      expect(offered.map((folder) => folder.id)).toEqual([null, 'f3']);
    });

    it('offers a new node exactly the places where the main process accepts it', () => {
      const tree = chain();
      for (const height of [0, 1, 2, 3]) {
        const offered = destinations(tree, height).map((folder) => folder.id);
        for (const place of [null, ...CHAIN_IDS]) {
          const accepted = insertBookmark(tree, ofHeight(height), place) !== null;
          expect(offered.includes(place), `height ${height} into ${place}`).toBe(accepted);
        }
      }
    });

    it('offers a move exactly the places where the main process accepts it', () => {
      const moving = ofHeight(2);
      const tree: BookmarkTree = [...chain(), moving];
      const offered = destinations(tree, heightOfBookmark(moving), moving.id).map(
        (folder) => folder.id,
      );
      for (const place of [null, ...CHAIN_IDS, 'm', 'm-in']) {
        const accepted = moveBookmark(tree, moving.id, place, 0) !== null;
        expect(offered.includes(place), `into ${place}`).toBe(accepted);
      }
    });

    it('names a place for people', () => {
      expect(folderLabel([])).toBe('Bookmarks bar');
      expect(folderLabel(['Reading', 'Later'])).toBe('Reading / Later');
    });
  });

  it('finds what a folder holds, and the folders around a node', () => {
    expect(childrenOf(TREE, null)).toBe(TREE);
    expect(childrenOf(TREE, 'f2')).toEqual([WALKS]);
    expect(childrenOf(TREE, 'b1')).toBeUndefined();
    expect(childrenOf(TREE, 'gone')).toBeUndefined();

    expect(ancestorsOf(TREE, 'b1')).toEqual([]);
    expect(ancestorsOf(TREE, 'b3')).toEqual(['f1', 'f2']);
    expect(ancestorsOf(TREE, 'gone')).toBeUndefined();
  });

  it('knows whether a row has a neighbour to change places with', () => {
    expect(canMoveBy(TREE, 'b1', -1)).toBe(false);
    expect(canMoveBy(TREE, 'b1', 1)).toBe(true);
    expect(canMoveBy(TREE, 'b4', 1)).toBe(false);
    expect(canMoveBy(TREE, 'b3', -1)).toBe(false);
    expect(canMoveBy(TREE, 'b3', 1)).toBe(false);
    expect(canMoveBy(TREE, 'gone', 1)).toBe(false);
  });

  it('gives the rows to go to when one leaves: the next, the one before, then its folder', () => {
    expect(neighboursOf(TREE, 'b1')).toEqual(['f1']);
    expect(neighboursOf(TREE, 'f1')).toEqual(['f3', 'b1']);
    expect(neighboursOf(TREE, 'b2')).toEqual(['f2', 'f1']);
    expect(neighboursOf(TREE, 'b3')).toEqual(['f2']);
    expect(neighboursOf(TREE, 'b4')).toEqual(['f3']);
    expect(neighboursOf(TREE, 'gone')).toEqual([]);
  });
});
