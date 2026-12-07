import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import type { BookmarkTree, OriBookmark } from '@oriel/contract';
import { mockBridge } from '../../../testing/mock';
import { BookmarkMove, type BookmarkMoveData, type BookmarkMoveResult } from './bookmark-move';
import {
  field,
  loadState,
  named,
  NO_MOTION,
  openDialog,
  recordAnnouncements,
  refuse,
  sent,
  settle,
  textOf,
} from './page-testing';

const TIDES: OriBookmark = {
  id: 'b1',
  title: 'Tide times',
  url: 'https://tides.example/za/hout-bay',
};
const SIGNALS: OriBookmark = {
  id: 'b2',
  title: 'Signals guide',
  url: 'https://docs.example/guide/signals',
};
const LATER: OriBookmark = { id: 'f2', title: 'Later', children: [] };
const READING: OriBookmark = { id: 'f1', title: 'Reading', children: [SIGNALS, LATER] };
const RECIPES: OriBookmark = { id: 'f3', title: 'Recipes', children: [] };
const TREE: BookmarkTree = [TIDES, READING, RECIPES];

async function open(node: OriBookmark, items: BookmarkTree = TREE) {
  const announcements = recordAnnouncements();
  TestBed.configureTestingModule({ providers: [NO_MOTION, announcements.provider] });
  await loadState();
  mockBridge().set('bookmarks', { items });
  const app = TestBed.inject(ApplicationRef);
  const ref = TestBed.inject(MatDialog).open<BookmarkMove, BookmarkMoveData, BookmarkMoveResult>(
    BookmarkMove,
    { data: { node } },
  );
  /** What the dialog closed with: empty while it is open. */
  const closed: (BookmarkMoveResult | undefined)[] = [];
  ref.afterClosed().subscribe((result) => closed.push(result));
  await settle(app);
  return { app, dialog: openDialog(), closed, said: announcements.said };
}

function places(dialog: HTMLElement): HTMLInputElement[] {
  return [...dialog.querySelectorAll<HTMLInputElement>('input[type=radio]')];
}

describe('BookmarkMove', () => {
  it('offers the bookmarks bar and every folder as one named group, with where it is now chosen', async () => {
    const { dialog } = await open(SIGNALS);
    expect(textOf(dialog.querySelector('h2'))).toBe('Move “Signals guide”');

    const group = dialog.querySelector('[role=radiogroup]');
    const label = dialog.ownerDocument.getElementById(group?.getAttribute('aria-labelledby') ?? '');
    expect(textOf(label)).toBe('Move to');

    expect(places(dialog).map((place) => textOf(place.labels?.[0]))).toEqual([
      'Bookmarks bar',
      'Reading',
      'Reading / Later',
      'Recipes',
    ]);
    expect(places(dialog).map((place) => place.checked)).toEqual([false, true, false, false]);
  });

  it('never offers a folder itself or anything it holds', async () => {
    const { dialog } = await open(READING);
    expect(places(dialog).map((place) => textOf(place.labels?.[0]))).toEqual([
      'Bookmarks bar',
      'Recipes',
    ]);
  });

  it('moves it to the end of the chosen folder and closes with where it went', async () => {
    const { app, dialog, closed } = await open(TIDES);
    field(dialog, 'Reading').click();
    await settle(app);
    named(dialog, 'button', 'Move').click();
    await settle(app);

    expect(sent('bookmarks:move')).toEqual([{ id: 'b1', parentId: 'f1', index: 2 }]);
    expect(closed).toEqual([{ parentId: 'f1', label: 'Reading' }]);
  });

  it('moves it out to the bookmarks bar', async () => {
    const { app, dialog, closed } = await open(SIGNALS);
    field(dialog, 'Bookmarks bar').click();
    await settle(app);
    named(dialog, 'button', 'Move').click();
    await settle(app);

    expect(sent('bookmarks:move')).toEqual([{ id: 'b2', parentId: null, index: 3 }]);
    expect(closed).toEqual([{ parentId: null, label: 'Bookmarks bar' }]);
  });

  it('asks for nothing when it stays where it is', async () => {
    const stay = await open(TIDES);
    named(stay.dialog, 'button', 'Move').click();
    await settle(stay.app);
    expect(stay.closed).toEqual([undefined]);
    expect(sent('bookmarks:move')).toEqual([]);
  });

  it('closes without moving on "Cancel"', async () => {
    const { app, dialog, closed } = await open(TIDES);
    field(dialog, 'Reading').click();
    await settle(app);
    named(dialog, 'button', 'Cancel').click();
    await settle(app);
    expect(closed).toEqual([undefined]);
    expect(sent('bookmarks:move')).toEqual([]);
  });

  it('says so when the chosen folder has gone meanwhile, and does not ask for the move', async () => {
    const { app, dialog, closed } = await open(TIDES);
    field(dialog, 'Recipes').click();
    await settle(app);
    mockBridge().set('bookmarks', { items: [TIDES, READING] });
    await settle(app);

    expect(textOf(dialog.querySelector('[role=alert]'))).toBe(
      'That folder is no longer there. Choose another.',
    );
    named(dialog, 'button', 'Move').click();
    await settle(app);
    expect(sent('bookmarks:move')).toEqual([]);
    expect(closed).toEqual([]);
  });

  it('says at once when it has been removed meanwhile, and asks for no move', async () => {
    const { app, dialog, closed, said } = await open(TIDES);
    field(dialog, 'Reading').click();
    await settle(app);
    // Another window removes it.
    mockBridge().set('bookmarks', { items: [READING, RECIPES] });
    await settle(app);

    const gone = '“Tide times” has been removed, so it cannot be moved. Cancel, then add it again.';
    expect(textOf(dialog.querySelector('[role=alert]'))).toBe(gone);

    named(dialog, 'button', 'Move').click();
    await settle(app);
    expect(sent('bookmarks:move')).toEqual([]);
    expect(closed).toEqual([]);
    // The press is answered: the reason is said again.
    expect(said).toEqual([gone]);
  });

  it('goes by where it is now, not where it was when the dialog opened', async () => {
    const { app, dialog, closed } = await open(TIDES);
    // Another window moves it into "Recipes". The dialog still has the bookmarks bar chosen.
    mockBridge().set('bookmarks', {
      items: [READING, { ...RECIPES, children: [TIDES] }],
    });
    await settle(app);
    expect(field(dialog, 'Bookmarks bar').checked).toBe(true);

    // "Move" with the bar chosen is a move by now: what the dialog shows is where it ends up.
    named(dialog, 'button', 'Move').click();
    await settle(app);
    expect(sent('bookmarks:move')).toEqual([{ id: 'b1', parentId: null, index: 2 }]);
    expect(closed).toEqual([{ parentId: null, label: 'Bookmarks bar' }]);
  });

  it('shows a refusal by the main process and stays open for another try', async () => {
    const { app, dialog, closed } = await open(TIDES);
    const accept = refuse('bookmarks:move');
    field(dialog, 'Reading').click();
    await settle(app);
    named(dialog, 'button', 'Move').click();
    await settle(app);

    expect(textOf(dialog.querySelector('[role=alert]'))).toBe(
      '“Tide times” was not moved. Choose another folder, or try again.',
    );
    expect(closed).toEqual([]);

    accept();
    named(dialog, 'button', 'Move').click();
    await settle(app);
    expect(closed).toEqual([{ parentId: 'f1', label: 'Reading' }]);
  });
});
