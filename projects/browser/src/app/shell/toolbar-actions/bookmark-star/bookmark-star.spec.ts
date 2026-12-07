import { TestBed } from '@angular/core/testing';
import type { OriBookmark } from '@oriel/contract';
import { mockBridge } from '../../../../testing/mock';
import { Notifier } from '../../../state/notifier';
import {
  action,
  callsTo,
  overlay,
  overlayButton,
  PAGE,
  pressEscape,
  renderActions,
  settle,
  showWebPage,
} from '../spec-helpers';

const TREE: readonly OriBookmark[] = [
  { id: 'b1', title: 'Example page', url: PAGE },
  {
    id: 'f1',
    title: 'Reading',
    children: [
      { id: 'b2', title: 'Signals guide', url: 'https://docs.example/signals' },
      { id: 'f2', title: 'Later', children: [] },
    ],
  },
];

/** A web page, with the bookmarks in `tree`. */
async function renderPage(tree: readonly OriBookmark[] = []) {
  const fixture = await renderActions();
  mockBridge().set('bookmarks', { items: tree });
  await showWebPage(fixture);
  return fixture;
}

const heading = (): string | undefined => overlay('[role="dialog"] h2')?.textContent?.trim();
const nameField = (): HTMLInputElement | null => overlay<HTMLInputElement>('[role="dialog"] input');
const form = (): HTMLFormElement | null => overlay<HTMLFormElement>('[role="dialog"] form');

function typeName(value: string): void {
  const field = nameField();
  if (!field) {
    throw new Error('The editor is not open.');
  }
  field.value = value;
  field.dispatchEvent(new Event('input'));
}

/** Opens the folder list and chooses a folder by its name. */
async function chooseFolder(fixture: Parameters<typeof settle>[0], title: string): Promise<void> {
  overlay<HTMLElement>('[role="dialog"] .mat-mdc-select-trigger')?.click();
  await settle(fixture);
  const option = [...document.querySelectorAll<HTMLElement>('mat-option')].find((each) =>
    each.textContent?.trim().startsWith(title),
  );
  if (!option) {
    throw new Error(`No folder "${title}" in the list.`);
  }
  option.click();
  await settle(fixture);
}

describe('BookmarkStar', () => {
  it('bookmarks a page at once and opens the editor on the new bookmark', async () => {
    const fixture = await renderPage();
    const star = action(fixture, 'Bookmark this tab');
    expect(star.querySelector('mat-icon')?.getAttribute('data-mat-icon-name')).toBe('star');
    expect(star.getAttribute('aria-haspopup')).toBe('dialog');
    expect(star.getAttribute('aria-keyshortcuts')).toBe('Control+D');
    star.focus();

    star.click();
    await settle(fixture);

    // Where focus goes inside the editor needs layout, which this document lacks: the accessibility gate's
    // "bookmark added" state checks it in Chromium.
    expect(callsTo('bookmarks:add')).toEqual([{ title: 'example.com', url: PAGE }]);
    expect(heading()).toBe('Bookmark added');
    expect(nameField()?.value).toBe('example.com');
    const filled = action(fixture, 'Edit bookmark');
    expect(filled).toBe(star);
    expect(filled.getAttribute('aria-expanded')).toBe('true');
    expect(filled.querySelector('mat-icon')?.getAttribute('data-mat-icon-name')).toBe('star-fill');
  });

  it('opens the editor on the bookmark the page already has, without adding one', async () => {
    const fixture = await renderPage(TREE);

    action(fixture, 'Edit bookmark').click();
    await settle(fixture);

    expect(callsTo('bookmarks:add')).toEqual([]);
    expect(heading()).toBe('Edit bookmark');
    const dialog = overlay('[role="dialog"]');
    expect(dialog?.getAttribute('aria-labelledby')).toBe(overlay('[role="dialog"] h2')?.id);
    expect(nameField()?.value).toBe('Example page');
    expect(overlay('[role="dialog"] mat-select')?.textContent).toContain('Bookmarks bar');
  });

  it('offers the bookmarks bar and every folder, indented by depth', async () => {
    const fixture = await renderPage(TREE);
    action(fixture, 'Edit bookmark').click();
    await settle(fixture);

    overlay<HTMLElement>('[role="dialog"] .mat-mdc-select-trigger')?.click();
    await settle(fixture);

    const options = [...document.querySelectorAll<HTMLElement>('mat-option')];
    expect(options.map((option) => option.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
      'Bookmarks bar',
      'Reading',
      'Later, in Reading',
    ]);
    const indent = (option: HTMLElement | undefined): string | undefined =>
      option?.querySelector<HTMLElement>('.bookmark-editor__folder')?.style.paddingInlineStart;
    expect(options.map(indent)).toEqual(['0px', '16px', '32px']);
    pressEscape();
    await settle(fixture);
  });

  it('keeps a new name and folder when the person chooses Done, then gives focus back', async () => {
    const fixture = await renderPage(TREE);
    const star = action(fixture, 'Edit bookmark');
    star.focus();
    star.click();
    await settle(fixture);

    typeName('  Example, read later  ');
    await chooseFolder(fixture, 'Later');
    overlayButton('Done').click();
    await settle(fixture);

    expect(callsTo('bookmarks:update')).toEqual([{ id: 'b1', title: 'Example, read later' }]);
    // Last in the folder: it was empty.
    expect(callsTo('bookmarks:move')).toEqual([{ id: 'b1', parentId: 'f2', index: 0 }]);
    expect(overlay('[role="dialog"]')).toBeNull();
    expect(star.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(star);
  });

  it('keeps the edits when the form is sent, as Enter in the name does, and asks only for what changed', async () => {
    const fixture = await renderPage(TREE);
    action(fixture, 'Edit bookmark').click();
    await settle(fixture);

    typeName('Example');
    form()?.requestSubmit();
    await settle(fixture);

    expect(callsTo('bookmarks:update')).toEqual([{ id: 'b1', title: 'Example' }]);
    expect(callsTo('bookmarks:move')).toEqual([]);
    expect(overlay('[role="dialog"]')).toBeNull();
  });

  it('moves a bookmark to the end of the bookmarks bar', async () => {
    const tree: readonly OriBookmark[] = [
      { id: 'b0', title: 'First', url: 'https://first.example/' },
      { id: 'f1', title: 'Reading', children: [{ id: 'b1', title: 'Example page', url: PAGE }] },
    ];
    const fixture = await renderPage(tree);
    action(fixture, 'Edit bookmark').click();
    await settle(fixture);

    await chooseFolder(fixture, 'Bookmarks bar');
    overlayButton('Done').click();
    await settle(fixture);

    expect(callsTo('bookmarks:update')).toEqual([]);
    expect(callsTo('bookmarks:move')).toEqual([{ id: 'b1', parentId: null, index: 2 }]);
  });

  it('closes on Escape and on a click outside without keeping the edits', async () => {
    const fixture = await renderPage(TREE);
    const star = action(fixture, 'Edit bookmark');
    star.focus();
    star.click();
    await settle(fixture);
    typeName('Not kept');

    pressEscape();
    await settle(fixture);
    expect(overlay('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(star);

    star.click();
    await settle(fixture);
    expect(nameField()?.value).toBe('Example page');
    typeName('Not kept either');
    overlay('.cdk-overlay-backdrop')?.click();
    await settle(fixture);

    expect(overlay('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(star);
    expect(callsTo('bookmarks:update')).toEqual([]);
    expect(callsTo('bookmarks:move')).toEqual([]);
  });

  it('refuses an empty name, says why and puts focus on the field', async () => {
    const fixture = await renderPage(TREE);
    action(fixture, 'Edit bookmark').click();
    await settle(fixture);

    typeName('   ');
    overlayButton('Done').click();
    await settle(fixture);

    expect(callsTo('bookmarks:update')).toEqual([]);
    expect(overlay('[role="dialog"]')).not.toBeNull();
    expect(overlay('[role="dialog"] mat-error')?.textContent?.trim()).toBe(
      'Enter a name for this bookmark.',
    );
    expect(document.activeElement).toBe(nameField());
    expect(nameField()?.getAttribute('aria-invalid')).toBe('true');
  });

  it('removes the bookmark and offers to undo that', async () => {
    const fixture = await renderPage(TREE);
    const star = action(fixture, 'Edit bookmark');
    star.focus();
    star.click();
    await settle(fixture);

    overlayButton('Remove').click();
    await settle(fixture);

    expect(callsTo('bookmarks:remove')).toEqual([{ id: 'b1' }]);
    expect(overlay('[role="dialog"]')).toBeNull();
    expect(star.getAttribute('aria-label')).toBe('Bookmark this tab');
    expect(document.activeElement).toBe(star);
    const notice = TestBed.inject(Notifier).current();
    expect(notice?.message).toBe('Bookmark removed');
    expect(notice?.action?.label).toBe('Undo');

    notice?.action?.run();
    await settle(fixture);
    expect(callsTo('bookmarks:undo-remove')).toEqual([undefined]);
    expect(star.getAttribute('aria-label')).toBe('Edit bookmark');
  });

  it('carries out the bookmarks.add command as the star would, and closes onto the star', async () => {
    const fixture = await renderPage();

    mockBridge().emit('command', { id: 'bookmarks.add', from: 'page' });
    await settle(fixture);

    expect(callsTo('bookmarks:add')).toEqual([{ title: 'example.com', url: PAGE }]);
    expect(heading()).toBe('Bookmark added');

    // The shortcut was pressed in the page, so nothing in this document had focus: the star is where it returns.
    pressEscape();
    await settle(fixture);
    expect(overlay('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(action(fixture, 'Edit bookmark'));
  });

  it('closes the editor when another tab becomes active', async () => {
    const fixture = await renderPage(TREE);
    action(fixture, 'Edit bookmark').click();
    await settle(fixture);

    const other = await mockBridge().invoke('tab:new', { url: 'https://other.example/' });
    await settle(fixture);

    expect(mockBridge().slice('tabs').activeId).toBe(other);
    expect(overlay('[role="dialog"]')).toBeNull();
    expect(action(fixture, 'Bookmark this tab').getAttribute('aria-expanded')).toBe('false');
  });
});
