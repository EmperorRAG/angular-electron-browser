import { LiveAnnouncer } from '@angular/cdk/a11y';
import { TestBed } from '@angular/core/testing';
import { MAX_TEXT_LENGTH, type OriBookmark } from '@oriel/contract';
import { mockBridge } from '../../../../testing/mock';
import { provideOverlayWatch } from '../../../overlay/overlay-watch';
import { Notifier } from '../../../state/notifier';
import {
  action,
  callsTo,
  overlay,
  overlayButton,
  PAGE,
  patchTab,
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

    const announce = vi.spyOn(TestBed.inject(LiveAnnouncer), 'announce');
    notice?.action?.run();
    await settle(fixture);
    // It asks for its own bookmark back, by id, and says that it is back: the editor has gone by now.
    expect(callsTo('bookmarks:undo-remove')).toEqual([{ id: 'b1' }]);
    expect(star.getAttribute('aria-label')).toBe('Edit bookmark');
    expect(announce).toHaveBeenCalledWith('Bookmark put back');
  });

  it('says so when "Undo" can no longer put the bookmark back', async () => {
    const fixture = await renderPage(TREE);
    action(fixture, 'Edit bookmark').click();
    await settle(fixture);
    overlayButton('Remove').click();
    await settle(fixture);
    const notifier = TestBed.inject(Notifier);
    const removed = notifier.current();
    // Something else is removed after it, in another window. The main process is asked for this one by id.
    await mockBridge().invoke('bookmarks:remove', { id: 'f1' });
    await settle(fixture);

    const announce = vi.spyOn(TestBed.inject(LiveAnnouncer), 'announce');
    // The main process no longer has it (it keeps only the last few removals), and answers `false`.
    const invoke = vi.spyOn(mockBridge(), 'invoke').mockResolvedValueOnce(false);
    removed?.action?.run();
    await settle(fixture);

    expect(invoke).toHaveBeenCalledWith('bookmarks:undo-remove', { id: 'b1' });
    // Nothing else came back in its place, and the person is told what to do: in place of the notice acted on.
    expect(mockBridge().slice('bookmarks').items).toEqual([]);
    expect(notifier.current()?.message).toBe(
      'The bookmark was not put back. Bookmark the page again.',
    );
    expect(announce).not.toHaveBeenCalledWith('Bookmark put back');
  });

  it('takes the bookmark for put back when it is there again already', async () => {
    const fixture = await renderPage(TREE);
    const star = action(fixture, 'Edit bookmark');
    star.click();
    await settle(fixture);
    overlayButton('Remove').click();
    await settle(fixture);
    const notifier = TestBed.inject(Notifier);
    const removed = notifier.current();
    // Another window's "Undo" was quicker: the main process has nothing left to put back.
    await mockBridge().invoke('bookmarks:undo-remove', { id: 'b1' });
    await settle(fixture);

    const announce = vi.spyOn(TestBed.inject(LiveAnnouncer), 'announce');
    removed?.action?.run();
    await settle(fixture);

    expect(star.getAttribute('aria-label')).toBe('Edit bookmark');
    expect(announce).toHaveBeenCalledWith('Bookmark put back');
    // No complaint took the notice's place.
    expect(notifier.current()).toBe(removed);
  });

  it('bookmarks a page whose title is longer than a name may be, under a name cut to fit', async () => {
    const fixture = await renderPage();
    // A wave is two units long, and the words before them an odd number: a cut at the very limit would fall
    // inside a wave, so the name ends one unit short of it, on a whole wave.
    const words = 'Tide tables: ';
    const wave = '\u{1F30A}';
    const long = words + wave.repeat(MAX_TEXT_LENGTH);
    const whole = Math.floor((MAX_TEXT_LENGTH - words.length) / wave.length);
    await patchTab(fixture, { title: long });

    action(fixture, 'Bookmark this tab').click();
    await settle(fixture);

    const [added] = callsTo('bookmarks:add') as { title: string; url: string }[];
    expect(added?.url).toBe(PAGE);
    expect(words.length % 2).toBe(1);
    expect(added?.title).toBe(words + wave.repeat(whole));
    expect(added?.title).toHaveLength(MAX_TEXT_LENGTH - 1);
    // The main process took it: the page is bookmarked and its editor is open.
    expect(heading()).toBe('Bookmark added');
    expect(TestBed.inject(Notifier).current()).toBeNull();
  });

  it('holds a name to the length the main process takes, and says so', async () => {
    const fixture = await renderPage(TREE);
    action(fixture, 'Edit bookmark').click();
    await settle(fixture);

    typeName('x'.repeat(MAX_TEXT_LENGTH + 1));
    overlayButton('Done').click();
    await settle(fixture);

    expect(callsTo('bookmarks:update')).toEqual([]);
    expect(overlay('[role="dialog"] mat-error')?.textContent?.trim()).toBe('Use a shorter name.');
    expect(document.activeElement).toBe(nameField());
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

  // The editor opens on the main process's answer, a moment after the shortcut or the click. The keyboard is
  // not handed on in that moment, and the editor is known for what the shortcut or the click opened.
  describe('the keyboard, while the new bookmark is on its way and after', () => {
    beforeEach(() => TestBed.configureTestingModule({ providers: [provideOverlayWatch()] }));

    /** Has the main process take its time over the new bookmark, as it does when it is busy. */
    function answerSlowly(): void {
      const bridge = mockBridge();
      const invoke = bridge.invoke.bind(bridge) as (...args: unknown[]) => Promise<unknown>;
      vi.spyOn(bridge, 'invoke').mockImplementation((async (...args: unknown[]) => {
        if (args[0] === 'bookmarks:add') {
          await new Promise((resolve) => setTimeout(resolve, 40));
        }
        return invoke(...args);
      }) as typeof bridge.invoke);
    }
    const editorOpen = (): Promise<void> =>
      vi.waitFor(() => expect(heading()).toBe('Bookmark added'));

    it('goes back to the page when the editor that a shortcut pressed there opened has closed', async () => {
      const fixture = await renderPage();
      answerSlowly();

      mockBridge().emit('command', { id: 'bookmarks.add', from: 'page' });
      await editorOpen();
      await settle(fixture);
      expect(callsTo('focus:page')).toEqual([]);

      pressEscape();
      await settle(fixture);

      expect(overlay('[role="dialog"]')).toBeNull();
      await vi.waitFor(() => expect(callsTo('focus:page')).toHaveLength(1));
    });

    it('stays with the editor that a click on the star opened, and goes to the page when it has closed', async () => {
      const fixture = await renderPage();
      answerSlowly();
      const star = action(fixture, 'Bookmark this tab');

      star.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      star.focus();
      star.dispatchEvent(new Event('pointerup', { bubbles: true }));
      star.click();
      await editorOpen();
      await settle(fixture);
      // Not while the editor shows its caret: what is typed would go to the page.
      expect(callsTo('focus:page')).toEqual([]);

      // "Done", with the pointer.
      const done = overlayButton('Done');
      done.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      done.dispatchEvent(new Event('pointerup', { bubbles: true }));
      done.click();
      await settle(fixture);

      expect(overlay('[role="dialog"]')).toBeNull();
      await vi.waitFor(() => expect(callsTo('focus:page')).toHaveLength(1));
    });

    it('stays on the star when the shortcut bookmarked nothing: the notice says to try again', async () => {
      const fixture = await renderPage();
      vi.spyOn(mockBridge(), 'invoke').mockRejectedValueOnce(new Error('refused'));

      mockBridge().emit('command', { id: 'bookmarks.add', from: 'page' });
      await settle(fixture);
      await settle(fixture);
      await settle(fixture);

      expect(TestBed.inject(Notifier).current()?.message).toBe(
        'This tab was not bookmarked. Try again.',
      );
      expect(document.activeElement).toBe(action(fixture, 'Bookmark this tab'));
      expect(callsTo('focus:page')).toEqual([]);
    });

    it('goes to the page when a click on the star bookmarked nothing', async () => {
      const fixture = await renderPage();
      vi.spyOn(mockBridge(), 'invoke').mockRejectedValueOnce(new Error('refused'));
      const star = action(fixture, 'Bookmark this tab');

      star.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      star.focus();
      star.dispatchEvent(new Event('pointerup', { bubbles: true }));
      star.click();
      await settle(fixture);

      // As after a click on any button of the toolbar.
      await vi.waitFor(() => expect(callsTo('focus:page')).toHaveLength(1));
    });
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
