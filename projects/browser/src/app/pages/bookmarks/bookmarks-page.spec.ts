import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { BookmarkTree } from '@oriel/contract';
import { leaveAsChromium } from '../../../testing/leaving-focus';
import { mockBridge } from '../../../testing/mock';
import { Notifier } from '../../state/notifier';
import { BookmarksPage } from './bookmarks-page';
import {
  field,
  loadState,
  named,
  nameOf,
  NO_MOTION,
  openDialog,
  openMenu,
  pauseTyping,
  recordAnnouncements,
  refuse,
  sent,
  settle,
  textOf,
  type,
} from './page-testing';

const TREE: BookmarkTree = [
  { id: 'b1', title: 'Orchard Notes', url: 'https://notes.example/' },
  { id: 'b2', title: 'Tide times', url: 'https://tides.example/za/hout-bay' },
  {
    id: 'f1',
    title: 'Reading',
    children: [
      { id: 'b3', title: 'Signals guide', url: 'https://docs.example/guide/signals' },
      {
        id: 'f2',
        title: 'Later',
        children: [
          { id: 'b4', title: 'Lighthouse walks', url: 'https://walks.example/lighthouses' },
        ],
      },
    ],
  },
  { id: 'b5', title: 'Fieldwork Mail', url: 'https://mail.example/inbox' },
];

async function render(items: BookmarkTree = TREE) {
  const announcements = recordAnnouncements();
  TestBed.configureTestingModule({ providers: [NO_MOTION, announcements.provider] });
  const tab = await loadState();
  mockBridge().set('bookmarks', { items });
  const fixture = TestBed.createComponent(BookmarksPage);
  fixture.componentRef.setInput('tab', tab);
  await settle(fixture);
  return {
    fixture,
    page: fixture.nativeElement as HTMLElement,
    tab,
    said: announcements.said,
    notifier: TestBed.inject(Notifier),
  };
}

/** The titles of the rows of one list, in order, without the rows of the lists inside it. */
function titlesIn(list: Element | null): readonly string[] {
  return [...(list?.querySelectorAll(':scope > li') ?? [])].map((row) =>
    textOf(row.querySelector('.page-row__title')),
  );
}

function list(page: HTMLElement, label: string): HTMLElement | null {
  return page.querySelector<HTMLElement>(`ul[aria-label="${label}"]`);
}

function folderButton(page: HTMLElement, title: string): HTMLElement {
  const button = [...page.querySelectorAll<HTMLElement>('button[aria-expanded]')].find(
    (each) => textOf(each.querySelector('.page-row__title')) === title,
  );
  if (!button) {
    throw new Error(`There is no folder called "${title}"`);
  }
  return button;
}

/** Opens a row's menu and chooses from it, and from the menu that opens from that. */
async function choose(
  fixture: ComponentFixture<unknown>,
  page: HTMLElement,
  title: string,
  ...items: readonly string[]
): Promise<void> {
  named(page, 'button[data-ori-part="more"]', `More actions for ${title}`).click();
  await settle(fixture);
  for (const item of items) {
    named(openMenu(), '[role=menuitem]', item).click();
    await settle(fixture);
  }
}

function search(page: HTMLElement): HTMLInputElement {
  return field(page, 'Search bookmarks');
}

function focused(): string {
  const active = document.activeElement;
  return active ? nameOf(active) : '';
}

describe('BookmarksPage', () => {
  describe('the tree', () => {
    it('lists the bookmarks bar in order, with each bookmark as a link to its address', async () => {
      const { page } = await render();
      expect(textOf(page.querySelector('h1'))).toBe('Bookmarks');
      expect(titlesIn(list(page, 'Bookmarks bar'))).toEqual([
        'Orchard Notes',
        'Tide times',
        'Reading',
        'Fieldwork Mail',
      ]);

      const link = named(page, 'a', 'Tide times');
      expect(link.getAttribute('href')).toBe('https://tides.example/za/hout-bay');
      expect(textOf(link.closest('li')?.querySelector('.page-row__detail'))).toBe(
        'tides.example/za/hout-bay',
      );
    });

    it('opens a bookmark in the tab the page is shown in', async () => {
      const { page, tab } = await render();
      named(page, 'a', 'Tide times').click();
      expect(sent('nav:go')).toEqual([{ id: tab.id, url: 'https://tides.example/za/hout-bay' }]);
    });

    it('keeps folders shut until they are opened, and says how much each holds', async () => {
      const { fixture, page } = await render();
      const reading = folderButton(page, 'Reading');
      expect(reading.getAttribute('aria-expanded')).toBe('false');
      expect(textOf(reading.querySelector('.page-row__detail'))).toBe('2 items');
      expect(list(page, 'Reading')).toBeNull();

      reading.click();
      await settle(fixture);
      expect(reading.getAttribute('aria-expanded')).toBe('true');
      expect(reading.getAttribute('aria-controls')).toBe(list(page, 'Reading')?.id);
      expect(titlesIn(list(page, 'Reading'))).toEqual(['Signals guide', 'Later']);

      folderButton(page, 'Later').click();
      await settle(fixture);
      expect(titlesIn(list(page, 'Later'))).toEqual(['Lighthouse walks']);

      reading.click();
      await settle(fixture);
      expect(reading.getAttribute('aria-expanded')).toBe('false');
      expect(list(page, 'Reading')).toBeNull();
    });

    it('says that an empty folder is empty', async () => {
      const { fixture, page } = await render([{ id: 'f9', title: 'Recipes', children: [] }]);
      const recipes = folderButton(page, 'Recipes');
      expect(textOf(recipes.querySelector('.page-row__detail'))).toBe('Empty');
      recipes.click();
      await settle(fixture);
      expect(textOf(list(page, 'Recipes'))).toBe('This folder is empty');
    });

    it('follows the main process when the bookmarks change there', async () => {
      const { fixture, page } = await render();
      mockBridge().set('bookmarks', { items: TREE.slice(0, 1) });
      await settle(fixture);
      expect(titlesIn(list(page, 'Bookmarks bar'))).toEqual(['Orchard Notes']);
    });

    it('says what to do when there are no bookmarks, with the shortcut for it', async () => {
      const { page } = await render([]);
      expect(list(page, 'Bookmarks bar')).toBeNull();
      const empty = page.querySelector('.page-empty');
      expect(textOf(empty)).toContain('Bookmarks you add appear here');
      expect(textOf(empty?.querySelector('kbd'))).toMatch(/D$/);
    });
  });

  describe('searching', () => {
    it('shows the bookmarks that hold every word, flat, each with the folders it is in', async () => {
      const { fixture, page } = await render();
      type(search(page), 'EXAMPLE li');
      await settle(fixture);

      expect(list(page, 'Bookmarks bar')).toBeNull();
      const results = list(page, 'Search results');
      expect(titlesIn(results)).toEqual(['Lighthouse walks']);
      expect(textOf(results?.querySelector('.bookmark-list__where'))).toBe('In Reading / Later');
      expect(textOf(page.querySelector('.page-lead'))).toBe('1 bookmark matches “EXAMPLE li”');
    });

    it('says so when nothing matches', async () => {
      const { fixture, page } = await render();
      type(search(page), 'no such thing');
      await settle(fixture);
      expect(list(page, 'Search results')).toBeNull();
      expect(textOf(page.querySelector('.page-empty'))).toBe('No bookmarks match “no such thing”');
    });

    it('announces the number of results once typing has paused, not on every key', async () => {
      const { fixture, page } = await render();
      const status = page.querySelector('[role=status]');
      type(search(page), 'example');
      await settle(fixture);
      expect(titlesIn(list(page, 'Search results'))).toHaveLength(5);
      expect(textOf(status)).toBe('');

      await pauseTyping();
      await settle(fixture);
      expect(textOf(status)).toBe('5 bookmarks match “example”');
    });

    it('brings the tree back as it was when the field is cleared, and goes back to the field', async () => {
      const { fixture, page } = await render();
      folderButton(page, 'Reading').click();
      await settle(fixture);
      type(search(page), 'mail');
      await settle(fixture);
      expect(titlesIn(list(page, 'Search results'))).toEqual(['Fieldwork Mail']);

      named(page, 'button', 'Clear search').click();
      await settle(fixture);
      expect(search(page).value).toBe('');
      expect(document.activeElement).toBe(search(page));
      expect(titlesIn(list(page, 'Bookmarks bar'))).toHaveLength(4);
      expect(titlesIn(list(page, 'Reading'))).toEqual(['Signals guide', 'Later']);
    });
  });

  describe('the menu of a row', () => {
    it('offers a bookmark its actions, and a folder its own', async () => {
      const { fixture, page } = await render();
      await choose(fixture, page, 'Tide times');
      expect([...openMenu().querySelectorAll('[role=menuitem]')].map(textOf)).toEqual([
        'Open in new tab',
        'Edit',
        'Move',
        'Remove',
      ]);
      // Escape closes the menu, as a person would.
      openMenu().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await settle(fixture);

      await choose(fixture, page, 'Reading');
      expect([...openMenu().querySelectorAll('[role=menuitem]')].map(textOf)).toEqual([
        'Rename',
        'Add bookmark here',
        'Move',
        'Remove',
      ]);
    });

    it('opens a bookmark in a background tab next to this one, and says so', async () => {
      const { fixture, page, tab, said } = await render();
      await choose(fixture, page, 'Tide times', 'Open in new tab');
      expect(sent('tab:new')).toEqual([
        { url: 'https://tides.example/za/hout-bay', background: true, afterId: tab.id },
      ]);
      expect(said).toEqual(['Opened in a new tab']);
    });
  });

  describe('removing', () => {
    it('removes at once, says so with a way back, and goes to the next row', async () => {
      const { fixture, page, notifier } = await render();
      await choose(fixture, page, 'Tide times', 'Remove');

      expect(sent('bookmarks:remove')).toEqual([{ id: 'b2' }]);
      expect(titlesIn(list(page, 'Bookmarks bar'))).not.toContain('Tide times');
      expect(notifier.current()?.message).toBe('“Tide times” removed');
      expect(notifier.current()?.action?.label).toBe('Undo');
      expect(focused()).toBe('More actions for Reading');
    });

    it('puts it back where it was on "Undo", and goes to it', async () => {
      const { fixture, page, notifier } = await render();
      await choose(fixture, page, 'Tide times', 'Remove');
      notifier.current()?.action?.run();
      await settle(fixture);

      expect(sent('bookmarks:undo-remove')).toEqual([{ id: 'b2' }]);
      expect(titlesIn(list(page, 'Bookmarks bar'))).toEqual([
        'Orchard Notes',
        'Tide times',
        'Reading',
        'Fieldwork Mail',
      ]);
      expect(focused()).toBe('More actions for Tide times');
    });

    it('says how many things went with a folder', async () => {
      const { fixture, page, notifier } = await render();
      await choose(fixture, page, 'Reading', 'Remove');
      expect(sent('bookmarks:remove')).toEqual([{ id: 'f1' }]);
      expect(notifier.current()?.message).toBe('“Reading” and the 3 items in it removed');
    });

    it('goes to the row before when the last one is removed, and to "Add bookmark" after the only one', async () => {
      const { fixture, page } = await render(TREE.slice(0, 2));
      await choose(fixture, page, 'Tide times', 'Remove');
      expect(focused()).toBe('More actions for Orchard Notes');

      await choose(fixture, page, 'Orchard Notes', 'Remove');
      expect(focused()).toBe('Add bookmark');
    });

    it('shows the newest removal in place of the one before, and each "Undo" puts back its own', async () => {
      const { fixture, page, notifier } = await render();
      await choose(fixture, page, 'Orchard Notes', 'Remove');
      const first = notifier.current();
      await choose(fixture, page, 'Tide times', 'Remove');
      // The first notice made way for the second: removals in a row leave one notice, not a row of them.
      expect(notifier.current()?.message).toBe('“Tide times” removed');
      const second = notifier.current();
      notifier.dismiss();
      expect(notifier.current()).toBeNull();

      // Whichever "Undo" is chosen asks for its own bookmark, and each comes back where it was.
      first?.action?.run();
      await settle(fixture);
      expect(sent('bookmarks:undo-remove')).toEqual([{ id: 'b1' }]);
      expect(titlesIn(list(page, 'Bookmarks bar'))).toEqual([
        'Orchard Notes',
        'Reading',
        'Fieldwork Mail',
      ]);
      second?.action?.run();
      await settle(fixture);
      expect(titlesIn(list(page, 'Bookmarks bar'))).toEqual([
        'Orchard Notes',
        'Tide times',
        'Reading',
        'Fieldwork Mail',
      ]);
    });

    it('says so when a removal can no longer be put back, and puts nothing else back', async () => {
      const { fixture, page, notifier } = await render();
      await choose(fixture, page, 'Orchard Notes', 'Remove');
      const removed = notifier.current();
      notifier.dismiss();
      // The main process keeps only the last few removals; this one it no longer has.
      const invoke = vi.spyOn(mockBridge(), 'invoke').mockResolvedValueOnce(false);

      removed?.action?.run();
      await settle(fixture);

      expect(invoke).toHaveBeenCalledWith('bookmarks:undo-remove', { id: 'b1' });
      expect(notifier.current()?.message).toBe('“Orchard Notes” was not put back. Add it again.');
      expect(titlesIn(list(page, 'Bookmarks bar'))).not.toContain('Orchard Notes');
    });

    it('goes to a bookmark that another window has put back already, with no complaint', async () => {
      const { fixture, page, notifier } = await render();
      await choose(fixture, page, 'Tide times', 'Remove');
      const removed = notifier.current();
      notifier.dismiss();
      await mockBridge().invoke('bookmarks:undo-remove', { id: 'b2' });
      await settle(fixture);

      removed?.action?.run();
      await settle(fixture);

      expect(notifier.current()).toBeNull();
      expect(focused()).toBe('More actions for Tide times');
    });

    it('says so when the main process refuses, and leaves the row where it is', async () => {
      const { fixture, page, notifier } = await render();
      refuse('bookmarks:remove');
      await choose(fixture, page, 'Tide times', 'Remove');
      expect(notifier.current()?.message).toBe('“Tide times” was not removed. Try again.');
      expect(titlesIn(list(page, 'Bookmarks bar'))).toContain('Tide times');
    });
  });

  describe('focus, when the bookmarks change somewhere else', () => {
    // As in the browser the page runs in: a control that leaves the page is told that it has lost focus.
    let asBefore = (): void => undefined;
    beforeEach(() => {
      asBefore = leaveAsChromium();
    });
    afterEach(() => asBefore());

    /** The main process sends the bookmarks again: another window, or the bookmarks bar, has changed them. */
    async function treeNow(fixture: ComponentFixture<unknown>, items: BookmarkTree): Promise<void> {
      mockBridge().set('bookmarks', { items });
      await settle(fixture);
    }
    const more = (page: HTMLElement, title: string): HTMLElement =>
      named(page, 'button[data-ori-part="more"]', `More actions for ${title}`);
    const [NOTES, TIDES, READING, MAIL] = TREE;

    it('goes to the row after one that is removed, on the same kind of control', async () => {
      const { fixture, page } = await render();
      more(page, 'Tide times').focus();
      await treeNow(fixture, [NOTES, READING, MAIL] as BookmarkTree);
      expect(focused()).toBe('More actions for Reading');

      named(page, 'a', 'Orchard Notes').focus();
      await treeNow(fixture, [READING, MAIL] as BookmarkTree);
      expect(document.activeElement).toBe(folderButton(page, 'Reading'));
    });

    it('goes to the row before the last one of a folder, and then to the folder', async () => {
      const { fixture, page } = await render();
      folderButton(page, 'Reading').click();
      await settle(fixture);
      more(page, 'Later').focus();

      const guide = { id: 'b3', title: 'Signals guide', url: 'https://docs.example/guide/signals' };
      await treeNow(fixture, [
        NOTES,
        TIDES,
        { id: 'f1', title: 'Reading', children: [guide] },
        MAIL,
      ] as BookmarkTree);
      expect(focused()).toBe('More actions for Signals guide');

      await treeNow(fixture, [
        NOTES,
        TIDES,
        { id: 'f1', title: 'Reading', children: [] },
        MAIL,
      ] as BookmarkTree);
      expect(focused()).toBe('More actions for Reading');
    });

    it('goes to "Add bookmark" when the last bookmark is removed', async () => {
      const { fixture, page } = await render([NOTES] as BookmarkTree);
      more(page, 'Orchard Notes').focus();
      await treeNow(fixture, []);
      expect(focused()).toBe('Add bookmark');
    });

    it('stays on a row that is moved among its siblings', async () => {
      const { fixture, page } = await render();
      more(page, 'Tide times').focus();
      await treeNow(fixture, [TIDES, NOTES, READING, MAIL] as BookmarkTree);
      expect(titlesIn(list(page, 'Bookmarks bar')).slice(0, 2)).toEqual([
        'Tide times',
        'Orchard Notes',
      ]);
      expect(focused()).toBe('More actions for Tide times');
    });

    it('finds a row that is moved into a folder that is open', async () => {
      const { fixture, page } = await render();
      folderButton(page, 'Reading').click();
      await settle(fixture);
      more(page, 'Tide times').focus();

      await treeNow(fixture, [
        NOTES,
        { id: 'f1', title: 'Reading', children: [TIDES] },
        MAIL,
      ] as BookmarkTree);

      expect(titlesIn(list(page, 'Reading'))).toEqual(['Tide times']);
      expect(focused()).toBe('More actions for Tide times');
    });

    it('goes to the next result of a search, and to the search field when none is left', async () => {
      const { fixture, page } = await render();
      type(search(page), 'example');
      await settle(fixture);
      more(page, 'Tide times').focus();

      await treeNow(fixture, [NOTES, READING, MAIL] as BookmarkTree);
      expect(focused()).toBe('More actions for Signals guide');

      await treeNow(fixture, []);
      expect(document.activeElement).toBe(search(page));
    });

    it('takes no focus that the person has let go of', async () => {
      const { fixture, page } = await render();
      const button = more(page, 'Tide times');
      button.focus();
      button.blur();
      await treeNow(fixture, [NOTES, READING, MAIL] as BookmarkTree);
      expect(document.activeElement).toBe(document.body);
    });
  });

  describe('moving', () => {
    it('moves a row one place up or down among its siblings, and stays on it', async () => {
      const { fixture, page, said } = await render();
      await choose(fixture, page, 'Tide times', 'Move', 'Move up');
      expect(sent('bookmarks:move')).toEqual([{ id: 'b2', parentId: null, index: 0 }]);
      expect(titlesIn(list(page, 'Bookmarks bar')).slice(0, 2)).toEqual([
        'Tide times',
        'Orchard Notes',
      ]);
      expect(focused()).toBe('More actions for Tide times');

      await choose(fixture, page, 'Tide times', 'Move', 'Move down');
      expect(sent('bookmarks:move')[1]).toEqual({ id: 'b2', parentId: null, index: 1 });
      expect(titlesIn(list(page, 'Bookmarks bar')).slice(0, 2)).toEqual([
        'Orchard Notes',
        'Tide times',
      ]);
      expect(said).toEqual(['Moved up', 'Moved down']);
    });

    it('shows a move that cannot be made as unavailable, and does nothing when it is pressed', async () => {
      const { fixture, page } = await render();
      await choose(fixture, page, 'Orchard Notes', 'Move');
      const up = named(openMenu(), '[role=menuitem]', 'Move up');
      const down = named(openMenu(), '[role=menuitem]', 'Move down');
      expect(up.getAttribute('aria-disabled')).toBe('true');
      expect(down.getAttribute('aria-disabled')).not.toBe('true');

      up.click();
      await settle(fixture);
      expect(sent('bookmarks:move')).toEqual([]);
    });

    it('moves a row into the folder chosen in the dialog, opens that folder and goes to the row', async () => {
      const { fixture, page, said } = await render();
      await choose(fixture, page, 'Tide times', 'Move', 'Move to…');
      const dialog = openDialog();
      expect(textOf(dialog.querySelector('h2'))).toBe('Move “Tide times”');
      const places = [...dialog.querySelectorAll('input[type=radio]')] as HTMLInputElement[];
      expect(places.map((place) => textOf(place.labels?.[0]))).toEqual([
        'Bookmarks bar',
        'Reading',
        'Reading / Later',
      ]);

      field(dialog, 'Reading').click();
      await settle(fixture);
      named(dialog, 'button', 'Move').click();
      await settle(fixture);

      expect(sent('bookmarks:move')).toEqual([{ id: 'b2', parentId: 'f1', index: 2 }]);
      expect(titlesIn(list(page, 'Reading'))).toEqual(['Signals guide', 'Later', 'Tide times']);
      expect(focused()).toBe('More actions for Tide times');
      expect(said).toEqual(['Moved to Reading']);
    });

    it('offers a search result only "Move to…", as results have no order of their own', async () => {
      const { fixture, page } = await render();
      type(search(page), 'walks');
      await settle(fixture);
      await choose(fixture, page, 'Lighthouse walks');
      expect([...openMenu().querySelectorAll('[role=menuitem]')].map(textOf)).toEqual([
        'Open in new tab',
        'Edit',
        'Move to…',
        'Remove',
      ]);
    });
  });

  describe('adding and editing', () => {
    it('adds a bookmark from the header to the bookmarks bar, and goes to the new row', async () => {
      const { fixture, page } = await render();
      named(page, 'button', 'Add bookmark').click();
      await settle(fixture);
      const dialog = openDialog();
      expect(textOf(dialog.querySelector('h2'))).toBe('Add bookmark');

      type(field(dialog, 'Name'), 'Tide tables');
      type(field(dialog, 'Address'), 'https://tides.example/tables');
      named(dialog, 'button', 'Add').click();
      await settle(fixture);

      expect(sent('bookmarks:add')).toEqual([
        { title: 'Tide tables', url: 'https://tides.example/tables' },
      ]);
      expect(document.querySelector('mat-dialog-container')).toBeNull();
      expect(titlesIn(list(page, 'Bookmarks bar')).at(-1)).toBe('Tide tables');
      expect(document.activeElement).toBe(named(page, 'a', 'Tide tables'));
    });

    it('adds a bookmark to the folder whose menu asked for it, and opens that folder', async () => {
      const { fixture, page } = await render();
      await choose(fixture, page, 'Reading', 'Add bookmark here');
      const dialog = openDialog();
      type(field(dialog, 'Name'), 'Tide tables');
      type(field(dialog, 'Address'), 'https://tides.example/tables');
      named(dialog, 'button', 'Add').click();
      await settle(fixture);

      expect(sent('bookmarks:add')).toEqual([
        { title: 'Tide tables', url: 'https://tides.example/tables', parentId: 'f1' },
      ]);
      expect(titlesIn(list(page, 'Reading'))).toEqual(['Signals guide', 'Later', 'Tide tables']);
      expect(document.activeElement).toBe(named(page, 'a', 'Tide tables'));
    });

    it('adds a folder, and goes to it', async () => {
      const { fixture, page } = await render();
      named(page, 'button', 'Add folder').click();
      await settle(fixture);
      const dialog = openDialog();
      expect(textOf(dialog.querySelector('h2'))).toBe('Add folder');
      type(field(dialog, 'Name'), 'Recipes');
      named(dialog, 'button', 'Add').click();
      await settle(fixture);

      expect(sent('bookmarks:add-folder')).toEqual([{ title: 'Recipes' }]);
      expect(document.activeElement).toBe(folderButton(page, 'Recipes'));
    });

    it('shows a bookmark that was added while searching, by leaving the search', async () => {
      const { fixture, page } = await render();
      type(search(page), 'mail');
      await settle(fixture);
      named(page, 'button', 'Add bookmark').click();
      await settle(fixture);
      const dialog = openDialog();
      type(field(dialog, 'Name'), 'Tide tables');
      type(field(dialog, 'Address'), 'https://tides.example/tables');
      named(dialog, 'button', 'Add').click();
      await settle(fixture);

      expect(search(page).value).toBe('');
      expect(document.activeElement).toBe(named(page, 'a', 'Tide tables'));
    });

    it('edits a bookmark, sends only what changed, and goes back to its row', async () => {
      const { fixture, page } = await render();
      await choose(fixture, page, 'Tide times', 'Edit');
      const dialog = openDialog();
      expect(textOf(dialog.querySelector('h2'))).toBe('Edit bookmark');
      expect(field(dialog, 'Name').value).toBe('Tide times');
      expect(field(dialog, 'Address').value).toBe('https://tides.example/za/hout-bay');

      type(field(dialog, 'Name'), 'Tides');
      named(dialog, 'button', 'Save').click();
      await settle(fixture);

      expect(sent('bookmarks:update')).toEqual([{ id: 'b2', title: 'Tides' }]);
      expect(titlesIn(list(page, 'Bookmarks bar'))).toContain('Tides');
      expect(focused()).toBe('More actions for Tides');
    });

    it('renames a folder, which has no address to change', async () => {
      const { fixture, page } = await render();
      await choose(fixture, page, 'Reading', 'Rename');
      const dialog = openDialog();
      expect(textOf(dialog.querySelector('h2'))).toBe('Rename folder');
      expect(dialog.querySelectorAll('input')).toHaveLength(1);

      type(field(dialog, 'Name'), 'Read later');
      named(dialog, 'button', 'Rename').click();
      await settle(fixture);

      expect(sent('bookmarks:update')).toEqual([{ id: 'f1', title: 'Read later' }]);
      expect(focused()).toBe('More actions for Read later');
    });
  });
});
