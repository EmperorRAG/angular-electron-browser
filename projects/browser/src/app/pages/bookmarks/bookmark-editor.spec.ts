import { ApplicationRef } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { type BookmarkTree, MAX_BOOKMARK_DEPTH, type OriBookmark } from '@oriel/contract';
import { mockBridge } from '../../../testing/mock';
import {
  BookmarkEditor,
  type BookmarkEditorData,
  type BookmarkEditorResult,
} from './bookmark-editor';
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
  type,
} from './page-testing';

const TIDES: OriBookmark = {
  id: 'b1',
  title: 'Tide times',
  url: 'https://tides.example/za/hout-bay',
};
const LATER: OriBookmark = { id: 'f2', title: 'Later', children: [] };
const READING: OriBookmark = { id: 'f1', title: 'Reading', children: [LATER] };
const TREE: BookmarkTree = [TIDES, READING];

async function open(data: BookmarkEditorData, items: BookmarkTree = TREE) {
  const announcements = recordAnnouncements();
  TestBed.configureTestingModule({ providers: [NO_MOTION, announcements.provider] });
  await loadState();
  mockBridge().set('bookmarks', { items });
  const app = TestBed.inject(ApplicationRef);
  const ref = TestBed.inject(MatDialog).open<
    BookmarkEditor,
    BookmarkEditorData,
    BookmarkEditorResult
  >(BookmarkEditor, { data });
  /** What the dialog closed with: empty while it is open. */
  const closed: (BookmarkEditorResult | undefined)[] = [];
  ref.afterClosed().subscribe((result) => closed.push(result));
  await settle(app);
  return { app, dialog: openDialog(), closed, said: announcements.said };
}

function errors(dialog: HTMLElement): readonly string[] {
  return [...dialog.querySelectorAll('mat-error')].map(textOf).filter(Boolean);
}

/** Opens the folder field's list and gives its options. */
async function folderOptions(app: ApplicationRef, dialog: HTMLElement): Promise<HTMLElement[]> {
  dialog.querySelector<HTMLElement>('.mat-mdc-select-trigger')?.click();
  await settle(app);
  return [...document.querySelectorAll<HTMLElement>('mat-option')];
}

describe('BookmarkEditor', () => {
  describe('adding a bookmark', () => {
    it('says what is wrong with each field, goes to the first of them, and sends nothing', async () => {
      const { app, dialog, closed } = await open({ kind: 'add-bookmark', parentId: null });
      type(field(dialog, 'Address'), 'tides.example');
      named(dialog, 'button', 'Add').click();
      await settle(app);

      expect(errors(dialog)).toEqual([
        'Enter a name.',
        'Use a full address that starts with https://',
      ]);
      expect(document.activeElement).toBe(field(dialog, 'Name'));
      expect(sent('bookmarks:add')).toEqual([]);
      expect(closed).toEqual([]);
    });

    it('asks for an address when there is none, and takes a name of spaces for no name', async () => {
      const { app, dialog } = await open({ kind: 'add-bookmark', parentId: null });
      type(field(dialog, 'Name'), '   ');
      named(dialog, 'button', 'Add').click();
      await settle(app);
      expect(errors(dialog)).toEqual(['Enter a name.', 'Enter an address.']);
      expect(sent('bookmarks:add')).toEqual([]);
    });

    it('sends the name without the space around it and the address as a tab reports it', async () => {
      const { app, dialog, closed } = await open({ kind: 'add-bookmark', parentId: null });
      type(field(dialog, 'Name'), '  Tide tables ');
      type(field(dialog, 'Address'), ' https://tides.example ');
      named(dialog, 'button', 'Add').click();
      await settle(app);

      expect(sent('bookmarks:add')).toEqual([
        { title: 'Tide tables', url: 'https://tides.example/' },
      ]);
      expect(closed).toEqual([{ id: expect.any(String), parentId: null }]);
    });

    it('offers the bookmarks bar and every folder, starting from the one it was opened for', async () => {
      const { app, dialog, closed } = await open({ kind: 'add-bookmark', parentId: 'f2' });
      expect(textOf(dialog.querySelector('.mat-mdc-select-value-text'))).toBe('Reading / Later');

      const options = await folderOptions(app, dialog);
      expect(options.map(textOf)).toEqual(['Bookmarks bar', 'Reading', 'Reading / Later']);
      named(document, 'mat-option', 'Reading').click();
      await settle(app);

      type(field(dialog, 'Name'), 'Tide tables');
      type(field(dialog, 'Address'), 'https://tides.example/tables');
      named(dialog, 'button', 'Add').click();
      await settle(app);

      expect(sent('bookmarks:add')).toEqual([
        { title: 'Tide tables', url: 'https://tides.example/tables', parentId: 'f1' },
      ]);
      expect(closed).toEqual([{ id: expect.any(String), parentId: 'f1' }]);
    });

    it('does not ask where to put it when there are no folders', async () => {
      const { dialog } = await open({ kind: 'add-bookmark', parentId: null }, [TIDES]);
      expect(dialog.querySelector('mat-select')).toBeNull();
    });

    it('says so when the chosen folder has gone meanwhile', async () => {
      const { app, dialog, closed } = await open({ kind: 'add-bookmark', parentId: 'f2' });
      type(field(dialog, 'Name'), 'Tide tables');
      type(field(dialog, 'Address'), 'https://tides.example/tables');
      mockBridge().set('bookmarks', { items: [TIDES, { ...READING, children: [] }] });
      await settle(app);

      named(dialog, 'button', 'Add').click();
      await settle(app);
      expect(errors(dialog)).toEqual(['That folder is no longer there. Choose another.']);
      expect(sent('bookmarks:add')).toEqual([]);
      expect(closed).toEqual([]);
    });

    it('shows a refusal by the main process, keeps what was typed, and can be tried again', async () => {
      const { app, dialog, closed } = await open({ kind: 'add-bookmark', parentId: null });
      const accept = refuse('bookmarks:add');
      type(field(dialog, 'Name'), 'Tide tables');
      type(field(dialog, 'Address'), 'https://tides.example/tables');
      named(dialog, 'button', 'Add').click();
      await settle(app);

      expect(textOf(dialog.querySelector('[role=alert]'))).toBe(
        'The bookmark was not added. Choose another folder, or try again.',
      );
      expect(field(dialog, 'Name').value).toBe('Tide tables');
      expect(closed).toEqual([]);

      accept();
      named(dialog, 'button', 'Add').click();
      await settle(app);
      expect(sent('bookmarks:add')).toHaveLength(1);
      expect(closed).toHaveLength(1);
    });

    it('closes without saving on "Cancel"', async () => {
      const { app, dialog, closed } = await open({ kind: 'add-bookmark', parentId: null });
      type(field(dialog, 'Name'), 'Tide tables');
      named(dialog, 'button', 'Cancel').click();
      await settle(app);
      expect(closed).toEqual([undefined]);
      expect(sent('bookmarks:add')).toEqual([]);
    });
  });

  describe('adding a folder', () => {
    it('asks for a name only, and sends it', async () => {
      const { app, dialog, closed } = await open({ kind: 'add-folder', parentId: null });
      expect(textOf(dialog.querySelector('h2'))).toBe('Add folder');
      expect(dialog.querySelectorAll('input')).toHaveLength(1);

      named(dialog, 'button', 'Add').click();
      await settle(app);
      expect(errors(dialog)).toEqual(['Enter a name.']);

      type(field(dialog, 'Name'), 'Recipes');
      named(dialog, 'button', 'Add').click();
      await settle(app);
      expect(sent('bookmarks:add-folder')).toEqual([{ title: 'Recipes' }]);
      expect(closed).toEqual([{ id: expect.any(String), parentId: null }]);
    });

    it('is not offered a folder so deep that a folder inside it would be refused', async () => {
      const chain = (level = 1): BookmarkTree => [
        {
          id: `c${level}`,
          title: `Level ${level}`,
          children: level < MAX_BOOKMARK_DEPTH ? chain(level + 1) : [],
        },
      ];
      const { app, dialog } = await open({ kind: 'add-folder', parentId: null }, chain());
      const options = await folderOptions(app, dialog);
      // The bookmarks bar, and every level but the deepest.
      expect(options).toHaveLength(MAX_BOOKMARK_DEPTH);
      expect(textOf(options.at(-1))).toMatch(new RegExp(`Level ${MAX_BOOKMARK_DEPTH - 1}$`));
    });
  });

  describe('editing', () => {
    it('starts from what the bookmark has, and has no folder to choose', async () => {
      const { dialog } = await open({ kind: 'edit', node: TIDES });
      expect(textOf(dialog.querySelector('h2'))).toBe('Edit bookmark');
      expect(field(dialog, 'Name').value).toBe('Tide times');
      expect(field(dialog, 'Address').value).toBe('https://tides.example/za/hout-bay');
      expect(dialog.querySelector('mat-select')).toBeNull();
    });

    it('sends only what changed', async () => {
      const { app, dialog, closed } = await open({ kind: 'edit', node: TIDES });
      type(field(dialog, 'Address'), 'https://tides.example/za/kalk-bay');
      named(dialog, 'button', 'Save').click();
      await settle(app);
      expect(sent('bookmarks:update')).toEqual([
        { id: 'b1', url: 'https://tides.example/za/kalk-bay' },
      ]);
      expect(closed).toEqual([{ id: 'b1' }]);
    });

    it('closes without asking for anything when nothing was changed', async () => {
      const { app, dialog, closed } = await open({ kind: 'edit', node: TIDES });
      named(dialog, 'button', 'Save').click();
      await settle(app);
      expect(sent('bookmarks:update')).toEqual([]);
      expect(closed).toEqual([undefined]);
    });

    it('takes an address it would not take from the keyboard, as long as it is left as it was', async () => {
      // The star bookmarks the page of a file, and an address of any length.
      const file: OriBookmark = { id: 'b9', title: 'Notes', url: 'file:///Users/crew/notes.html' };
      const { app, dialog, closed } = await open({ kind: 'edit', node: file }, [file]);
      type(field(dialog, 'Name'), 'Crew notes');
      named(dialog, 'button', 'Save').click();
      await settle(app);

      expect(errors(dialog)).toEqual([]);
      // Only the name is sent: the address is neither changed nor read again.
      expect(sent('bookmarks:update')).toEqual([{ id: 'b9', title: 'Crew notes' }]);
      expect(closed).toEqual([{ id: 'b9' }]);
    });

    it('holds an address that was changed to the rule for new ones', async () => {
      const file: OriBookmark = { id: 'b9', title: 'Notes', url: 'file:///Users/crew/notes.html' };
      const { app, dialog, closed } = await open({ kind: 'edit', node: file }, [file]);
      type(field(dialog, 'Address'), 'file:///Users/crew/other.html');
      named(dialog, 'button', 'Save').click();
      await settle(app);

      expect(errors(dialog)).toEqual(['Use a full address that starts with https://']);
      expect(sent('bookmarks:update')).toEqual([]);
      expect(closed).toEqual([]);
    });

    it('says at once when the bookmark has been removed meanwhile, and asks for nothing', async () => {
      const { app, dialog, closed, said } = await open({ kind: 'edit', node: TIDES });
      type(field(dialog, 'Name'), 'Tides');
      // Another window removes it.
      mockBridge().set('bookmarks', { items: [READING] });
      await settle(app);

      const gone =
        'This bookmark has been removed, so it cannot be saved. Cancel, then add it again.';
      expect(textOf(dialog.querySelector('[role=alert]'))).toBe(gone);
      expect(said).toEqual([]);

      named(dialog, 'button', 'Save').click();
      await settle(app);
      expect(sent('bookmarks:update')).toEqual([]);
      expect(closed).toEqual([]);
      // The press is answered: the reason is said again.
      expect(said).toEqual([gone]);
      // What was typed is still there, to copy from.
      expect(field(dialog, 'Name').value).toBe('Tides');

      named(dialog, 'button', 'Cancel').click();
      await settle(app);
      expect(closed).toEqual([undefined]);
    });

    it('says that a folder has been removed in the words for a folder', async () => {
      const { app, dialog } = await open({ kind: 'edit', node: READING });
      mockBridge().set('bookmarks', { items: [TIDES] });
      await settle(app);
      expect(textOf(dialog.querySelector('[role=alert]'))).toBe(
        'This folder has been removed, so it cannot be renamed. Cancel, then add it again.',
      );
    });

    it('gives the removal as the reason when the main process refuses because of it', async () => {
      const { app, dialog, closed } = await open({ kind: 'edit', node: TIDES });
      type(field(dialog, 'Name'), 'Tides');
      // It is removed while the request is on its way: the news of that arrives before the refusal does.
      const bridge = mockBridge();
      const invoke = bridge.invoke.bind(bridge);
      vi.spyOn(bridge, 'invoke').mockImplementation(((channel: string, arg?: unknown) => {
        if (channel === 'bookmarks:update') {
          bridge.set('bookmarks', { items: [READING] });
        }
        return (invoke as (channel: string, arg?: unknown) => Promise<unknown>)(channel, arg);
      }) as typeof bridge.invoke);

      named(dialog, 'button', 'Save').click();
      await settle(app);

      expect(sent('bookmarks:update')).toEqual([{ id: 'b1', title: 'Tides' }]);
      expect(textOf(dialog.querySelector('[role=alert]'))).toBe(
        'This bookmark has been removed, so it cannot be saved. Cancel, then add it again.',
      );
      expect(closed).toEqual([]);
    });

    it('keeps what the dialog shows when another window has changed the bookmark meanwhile', async () => {
      const { app, dialog, closed } = await open({ kind: 'edit', node: TIDES });
      // Renamed elsewhere. The dialog still shows the name it opened with, and "Save" means that name.
      mockBridge().set('bookmarks', { items: [{ ...TIDES, title: 'Tides' }, READING] });
      await settle(app);
      expect(field(dialog, 'Name').value).toBe('Tide times');

      named(dialog, 'button', 'Save').click();
      await settle(app);

      expect(sent('bookmarks:update')).toEqual([{ id: 'b1', title: 'Tide times' }]);
      expect(closed).toEqual([{ id: 'b1' }]);
    });

    it('renames a folder, and says so when the main process refuses', async () => {
      const { app, dialog, closed } = await open({ kind: 'edit', node: READING });
      expect(textOf(dialog.querySelector('h2'))).toBe('Rename folder');
      refuse('bookmarks:update');
      type(field(dialog, 'Name'), 'Read later');
      named(dialog, 'button', 'Rename').click();
      await settle(app);
      expect(textOf(dialog.querySelector('[role=alert]'))).toBe(
        'The folder was not renamed. Try again.',
      );
      expect(closed).toEqual([]);
    });
  });
});
