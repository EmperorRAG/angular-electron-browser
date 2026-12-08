import { LiveAnnouncer } from '@angular/cdk/a11y';
import type { ComponentType } from '@angular/cdk/portal';
import {
  afterRenderEffect,
  Component,
  computed,
  ElementRef,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { debounce, form, FormField, FormRoot } from '@angular/forms/signals';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormField, MatLabel, MatPrefix, MatSuffix } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatInput } from '@angular/material/input';
import { MatMenu, MatMenuContent, MatMenuItem, MatMenuTrigger } from '@angular/material/menu';
import { MatTooltip } from '@angular/material/tooltip';
import {
  type BookmarkTree,
  findBookmark,
  type OriBookmark,
  placeOfBookmark,
  type TabState,
} from '@oriel/contract';
import { OriKeys } from 'oriel-ui';
import { firstValueFrom } from 'rxjs';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { UiCommands } from '../../commands/ui-commands';
import { listControl, listEntry, ListFocus } from '../../shared/list-focus';
import { PageHeading } from '../../shared/page-heading';
import { BrowserState } from '../../state/browser-state';
import { Notifier } from '../../state/notifier';
import {
  BookmarkEditor,
  type BookmarkEditorData,
  type BookmarkEditorResult,
} from './bookmark-editor';
import { BookmarkList } from './bookmark-list';
import { BookmarkMove, type BookmarkMoveData, type BookmarkMoveResult } from './bookmark-move';
import {
  ancestorsOf,
  canMoveBy,
  countInside,
  destinations,
  folderLabel,
  heightOfBookmark,
  neighboursOf,
  searchBookmarks,
} from './bookmark-view';
import { counted, searchTerms, shortTitle } from './page-text';

/** How long typing must pause before the number of results is announced, so each key is not. */
const ANNOUNCE_AFTER_MS = 700;

/**
 * Where focus goes once the tree shows a change the page asked for. The main process answers a request and
 * sends the new tree separately, in either order, so the wish waits until the tree shows the change.
 */
interface FocusWish {
  readonly ready: (tree: BookmarkTree) => boolean;
  /** Rows to try, in order: the first one on the page takes focus. */
  readonly rows: readonly string[];
  /** The row's link or disclosure button, or the button for its menu. */
  readonly part: 'primary' | 'more';
  /** Where to go when none of the rows is on the page. */
  readonly otherwise: 'add' | 'search' | null;
}

/**
 * The Bookmarks page: everything on the bookmarks bar as nested lists, a search over all of it, and every way
 * to change it. The tree belongs to the main process; the page keeps only what is open and what is typed.
 */
@Component({
  selector: 'ori-bookmarks-page',
  imports: [
    PageHeading,
    FormField,
    FormRoot,
    MatButton,
    MatIconButton,
    MatFormField,
    MatLabel,
    MatPrefix,
    MatSuffix,
    MatInput,
    MatIcon,
    MatMenu,
    MatMenuContent,
    MatMenuItem,
    MatMenuTrigger,
    MatTooltip,
    OriKeys,
    BookmarkList,
    ListFocus,
  ],
  templateUrl: './bookmarks-page.html',
  styleUrl: './bookmarks-page.scss',
})
export class BookmarksPage {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly commands = inject(UiCommands);
  private readonly notifier = inject(Notifier);
  private readonly announcer = inject(LiveAnnouncer);
  private readonly dialog = inject(MatDialog);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** The tab this page is shown in. */
  readonly tab = input.required<TabState>();
  /** The part of the page the address names: `/` or, say, `/privacy`. */
  readonly path = input('/');

  private readonly searchField = viewChild<ElementRef<HTMLElement>>('searchField');
  private readonly addButton = viewChild('addButton', { read: ElementRef<HTMLElement> });

  protected readonly tree = this.state.bookmarks;
  /** The folders that are open. Searching leaves it alone, so the tree comes back as it was. */
  protected readonly open = signal<ReadonlySet<string>>(new Set());
  /** The shortcut that bookmarks the page a tab shows, for the empty page. */
  protected readonly addKeys = computed(() => this.commands.keys('bookmarks.add'));

  private readonly search = signal({ text: '' });
  /**
   * The list follows the field key by key (`controlValue`); the model behind it is held back until typing
   * pauses, and that is what the announcement of the result reads.
   */
  protected readonly searchForm = form(this.search, (path) => {
    debounce(path.text, ANNOUNCE_AFTER_MS);
  });
  /** What is being searched for, as typed. Empty when the tree shows. */
  protected readonly query = computed(() => this.searchForm.text().controlValue().trim());
  protected readonly searching = computed(() => this.query() !== '');
  private readonly matches = computed(() =>
    searchBookmarks(this.tree(), searchTerms(this.query())),
  );
  /** The bookmarks the search found, as one flat level. */
  protected readonly found = computed(() => this.matches().map((match) => match.node));
  /** The folder each of them is in, by bookmark id. */
  protected readonly foundIn = computed(
    () => new Map(this.matches().map((match) => [match.node.id, folderLabel(match.path)])),
  );
  protected readonly summary = computed(() => this.resultOf(this.query(), this.found().length));
  /** Said by a screen reader once typing has paused. */
  protected readonly announcement = computed(() => {
    const said = this.searchForm.text().value().trim();
    const terms = searchTerms(said);
    return terms.length ? this.resultOf(said, searchBookmarks(this.tree(), terms).length) : '';
  });

  /**
   * Where focus goes from a row that has left the page without the page asking for it (`ListFocus`). The
   * results of a search are one flat list, in order. The tree says itself which rows are next to one: the same
   * ones the page tries after a removal of its own.
   */
  protected readonly neighbours = computed(() => {
    if (this.searching()) {
      return this.found().map((node) => node.id);
    }
    const tree = this.tree();
    return (id: string): readonly string[] => neighboursOf(tree, id);
  });
  /** Where it goes when no row is left to take it. */
  protected readonly otherwise = computed(() => this.fallback(this.searching() ? 'search' : 'add'));

  private readonly wish = signal<FocusWish | null>(null);
  /** Carries out the wish once the tree shows the change and the page has been drawn from it. */
  private readonly focusKeeper = afterRenderEffect(() => {
    const wish = this.wish();
    if (!wish || !wish.ready(this.tree())) {
      return;
    }
    untracked(() => {
      this.wish.set(null);
      const row = wish.rows
        .map((id) => this.control(id, wish.part))
        .find((control) => control !== null);
      const target = row ?? this.fallback(wish.otherwise);
      target?.focus();
    });
  });

  protected toggle(id: string): void {
    this.open.update((open) => {
      const next = new Set(open);
      if (!next.delete(id)) {
        next.add(id);
      }
      return next;
    });
  }

  protected clearSearch(): void {
    this.emptySearch();
    // The button that was pressed is gone with the text.
    this.searchField()?.nativeElement.focus();
  }

  /** Whether a row has a neighbour to change places with, one up (`-1`) or one down (`1`). */
  protected canMove(node: OriBookmark, by: -1 | 1): boolean {
    return canMoveBy(this.tree(), node.id, by);
  }

  /** Whether there is anywhere to move a row to besides where it is. */
  protected hasOtherPlace(node: OriBookmark): boolean {
    return destinations(this.tree(), heightOfBookmark(node), node.id).length > 1;
  }

  /** "Add bookmark" in the header (`parentId` is `null`) or "Add bookmark here" in a folder's menu. */
  protected async addBookmark(parentId: string | null): Promise<void> {
    this.showAdded(
      await this.ask<BookmarkEditorData, BookmarkEditorResult>(
        BookmarkEditor,
        { kind: 'add-bookmark', parentId },
        parentId,
      ),
    );
  }

  protected async addFolder(): Promise<void> {
    this.showAdded(
      await this.ask<BookmarkEditorData, BookmarkEditorResult>(
        BookmarkEditor,
        { kind: 'add-folder', parentId: null },
        null,
      ),
    );
  }

  /** "Edit" for a bookmark, "Rename" for a folder. */
  protected async edit(node: OriBookmark): Promise<void> {
    const before = this.tree();
    const saved = await this.ask<BookmarkEditorData, BookmarkEditorResult>(
      BookmarkEditor,
      { kind: 'edit', node },
      node.id,
    );
    if (saved) {
      // While searching, a bookmark that was changed may no longer be among the results.
      this.wish.set({
        ready: (tree) => tree !== before,
        rows: [node.id],
        part: 'more',
        otherwise: this.searching() ? 'search' : null,
      });
    }
  }

  protected openInNewTab(node: OriBookmark): void {
    if (!node.url) {
      return;
    }
    void this.bridge.invoke('tab:new', {
      url: node.url,
      background: true,
      afterId: this.tab().id,
    });
    // The new tab does not take focus, so nothing else tells a screen reader that it opened.
    void this.announcer.announce('Opened in a new tab');
  }

  /** "Move up" (`-1`) and "Move down" (`1`): one place among its siblings. */
  protected async moveBy(node: OriBookmark, by: -1 | 1): Promise<void> {
    const place = placeOfBookmark(this.tree(), node.id);
    // The items stay focusable when they can do nothing, so that they can be found: a press does nothing.
    if (!place || !this.canMove(node, by)) {
      return;
    }
    const index = place.index + by;
    const moved = await this.request(
      () => this.bridge.invoke('bookmarks:move', { id: node.id, parentId: place.parentId, index }),
      `“${shortTitle(node.title)}” was not moved. Try again.`,
    );
    if (moved) {
      // The row is drawn again in its new place, which takes focus off its menu button.
      this.wish.set({
        ready: (tree) => placeOfBookmark(tree, node.id)?.index === index,
        rows: [node.id],
        part: 'more',
        otherwise: null,
      });
      void this.announcer.announce(by < 0 ? 'Moved up' : 'Moved down');
    }
  }

  /** "Move to…": another folder, chosen in a dialog. */
  protected async moveTo(node: OriBookmark): Promise<void> {
    if (!this.hasOtherPlace(node)) {
      return;
    }
    const moved = await this.ask<BookmarkMoveData, BookmarkMoveResult>(
      BookmarkMove,
      { node },
      node.id,
    );
    if (!moved) {
      return;
    }
    const { parentId, label } = moved;
    if (!this.searching()) {
      this.openAround(parentId);
    }
    this.wish.set({
      ready: (tree) => placeOfBookmark(tree, node.id)?.parentId === parentId,
      rows: [node.id],
      part: 'more',
      otherwise: this.searching() ? 'search' : null,
    });
    void this.announcer.announce(`Moved to ${label}`);
  }

  /** Removes at once. The notice's "Undo" is the safety, so nothing is asked first. */
  protected async remove(node: OriBookmark): Promise<void> {
    const tree = this.tree();
    const around = ancestorsOf(tree, node.id);
    if (!around) {
      return;
    }
    const searching = this.searching();
    const rows = searching ? this.resultsAround(node.id) : neighboursOf(tree, node.id);
    const removed = await this.request(
      () => this.bridge.invoke('bookmarks:remove', { id: node.id }),
      `“${shortTitle(node.title)}” was not removed. Try again.`,
    );
    if (!removed) {
      return;
    }
    this.wish.set({
      ready: (now) => findBookmark(now, node.id) === undefined,
      rows,
      part: 'more',
      otherwise: searching ? 'search' : 'add',
    });
    this.sayRemoved(node, around);
  }

  private sayRemoved(node: OriBookmark, around: readonly string[]): void {
    // The newest notice takes the place of the one on show, so several removals in a row leave one notice,
    // for the last of them. Each "Undo" asks for its own bookmark by id.
    const title = `“${shortTitle(node.title)}”`;
    const inside = countInside(node);
    this.notifier.show({
      message: inside
        ? `${title} and the ${counted(inside, 'item')} in it removed`
        : `${title} removed`,
      action: { label: 'Undo', run: () => void this.undoRemoval(node, around) },
    });
  }

  private async undoRemoval(node: OriBookmark, around: readonly string[]): Promise<void> {
    const restored = await this.bridge
      .invoke('bookmarks:undo-remove', { id: node.id })
      .catch(() => false);
    // Back already (another window's "Undo" was quicker) is back all the same.
    if (!restored && !findBookmark(this.tree(), node.id)) {
      this.notifier.show({
        message: `“${shortTitle(node.title)}” was not put back. Add it again.`,
      });
      return;
    }
    if (!this.searching()) {
      this.open.update((open) => new Set([...open, ...around]));
    }
    this.wish.set({
      ready: (tree) => findBookmark(tree, node.id) !== undefined,
      rows: [node.id],
      part: 'more',
      otherwise: null,
    });
  }

  /** Shows what was just added, where it went, and puts focus on it. */
  private showAdded(added: BookmarkEditorResult | undefined): void {
    if (!added) {
      return;
    }
    this.emptySearch();
    this.openAround(added.parentId ?? null);
    this.wish.set({
      ready: (tree) => findBookmark(tree, added.id) !== undefined,
      rows: [added.id],
      part: 'primary',
      otherwise: null,
    });
  }

  /**
   * Empties the search field. Text that was typed a moment ago has not reached the model yet (see `searchForm`),
   * so setting the model would leave it in the field: `reset` drops it as well.
   */
  private emptySearch(): void {
    this.searchForm.text().reset('');
  }

  /** Opens a folder and every folder around it, so that what it holds is on the page. */
  private openAround(folderId: string | null): void {
    if (folderId === null) {
      return;
    }
    const around = ancestorsOf(this.tree(), folderId) ?? [];
    this.open.update((open) => new Set([...open, ...around, folderId]));
  }

  /** The results after and before one of them, to go to when it leaves. */
  private resultsAround(id: string): readonly string[] {
    const ids = this.found().map((node) => node.id);
    const at = ids.indexOf(id);
    return [ids[at + 1], ids[at - 1]].filter((each): each is string => each !== undefined);
  }

  private resultOf(query: string, count: number): string {
    return count
      ? `${counted(count, 'bookmark')} ${count === 1 ? 'matches' : 'match'} “${query}”`
      : `No bookmarks match “${query}”`;
  }

  /**
   * Opens a dialog and resolves with what it closed with. `from` is the row whose menu opened it: the menu item
   * that was pressed is gone by the time the dialog closes, so focus is told to return to the row's menu button.
   */
  private ask<D, R>(
    component: ComponentType<unknown>,
    data: D,
    from: string | null,
  ): Promise<R | undefined> {
    const opener = from === null ? null : this.control(from, 'more');
    const dialog = this.dialog.open<unknown, D, R>(component, {
      data,
      restoreFocus: opener ?? true,
    });
    return firstValueFrom(dialog.afterClosed());
  }

  /** Asks the main process for a change. When it refuses, says so in a notice and resolves `false`. */
  private async request(change: () => Promise<unknown>, refused: string): Promise<boolean> {
    try {
      await change();
      return true;
    } catch {
      this.notifier.show({ message: refused });
      return false;
    }
  }

  /** A row's link or disclosure button (`primary`) or its menu button (`more`), if the row is on the page. */
  private control(id: string, part: 'primary' | 'more'): HTMLElement | null {
    const row = listEntry(this.host.nativeElement, id);
    return row && listControl(row, part);
  }

  private fallback(place: 'add' | 'search' | null): HTMLElement | null {
    if (place === 'add') {
      return this.addButton()?.nativeElement ?? null;
    }
    return place === 'search' ? (this.searchField()?.nativeElement ?? null) : null;
  }
}
