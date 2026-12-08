import { CdkConnectedOverlay, CdkOverlayOrigin } from '@angular/cdk/overlay';
import { Component, computed, inject, input, linkedSignal, signal, viewChild } from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import {
  bookmarkForUrl,
  findBookmark,
  fitText,
  placeOfBookmark,
  type TabState,
} from '@oriel/contract';
import { OriToolbarAction } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../../../bridge/bridge';
import { UiCommands } from '../../../commands/ui-commands';
import { FocusHandOff } from '../../../focus/hand-off';
import { BrowserState } from '../../../state/browser-state';
import { Notifier } from '../../../state/notifier';
import { TOOLBAR_POPUP } from '../popup/popup';
import { tooltipSide } from '../tooltip-side';
import { BookmarkEditor, type EditedBookmark } from './bookmark-editor';

/**
 * The bookmark star of a web page. An outline star bookmarks the tab at once and opens the editor on the new
 * bookmark; a filled star opens the editor on the bookmark the page already has. The `bookmarks.add` command
 * (its shortcut, the application menu) does what choosing the star does.
 */
@Component({
  selector: 'ori-bookmark-star',
  imports: [
    CdkConnectedOverlay,
    CdkOverlayOrigin,
    MatIconButton,
    MatIcon,
    OriToolbarAction,
    BookmarkEditor,
  ],
  template: `
    <button
      matIconButton
      type="button"
      cdkOverlayOrigin
      #origin="cdkOverlayOrigin"
      aria-haspopup="dialog"
      [oriToolbarAction]="bookmark() ? 'Edit bookmark' : 'Bookmark this tab'"
      [actionShortcut]="keys()"
      [tooltipPosition]="side()"
      [attr.aria-expanded]="editing() !== null"
      (click)="choose()"
    >
      <mat-icon aria-hidden="true" [svgIcon]="bookmark() ? 'ori:star-fill' : 'ori:star'" />
    </button>
    <ng-template
      [cdkConnectedOverlay]="popup"
      [cdkConnectedOverlayOrigin]="origin"
      [cdkConnectedOverlayOpen]="editing() !== null"
      (backdropClick)="editing.set(null)"
      (detach)="editing.set(null)"
    >
      @if (editing(); as edited) {
        <ori-bookmark-editor [bookmark]="edited" (finished)="editing.set(null)" />
      }
    </ng-template>
  `,
  styles: `
    :host {
      display: contents;
    }
  `,
})
export class BookmarkStar {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly commands = inject(UiCommands);
  private readonly notifier = inject(Notifier);
  private readonly handOff = inject(FocusHandOff);
  protected readonly side = tooltipSide();
  protected readonly popup = TOOLBAR_POPUP;

  /** The active tab. The star shows only while it holds a web page. */
  readonly tab = input.required<TabState>();

  private readonly button = viewChild.required(CdkOverlayOrigin);
  protected readonly keys = computed(() => this.commands.keys('bookmarks.add'));
  /** The first bookmark of the page's address, if it has one. */
  protected readonly bookmark = computed(() =>
    bookmarkForUrl(this.state.bookmarks(), this.tab().url),
  );
  /** The bookmark in the editor, or `null` while the editor is closed. Another tab closes the editor. */
  protected readonly editing = linkedSignal<string, EditedBookmark | null>({
    source: () => this.tab().id,
    computation: () => null,
  });
  /** The new bookmark is on its way to the main process: a second request would add a second bookmark. */
  private readonly adding = signal(false);

  private readonly onAdd = this.commands.handle('bookmarks.add', () => {
    // The editor gives focus back to what had it when it opened. The command can come from anywhere.
    const star: HTMLElement = this.button().elementRef.nativeElement;
    star.focus();
    void this.choose();
  });

  protected async choose(): Promise<void> {
    if (this.editing() || this.adding()) {
      return;
    }
    const existing = this.bookmark();
    if (existing) {
      this.edit(existing.id, false, existing.title);
      return;
    }
    const tab = this.tab();
    this.adding.set(true);
    // The editor opens on the answer. Until then the keyboard stays where it is: handed to the page now, it
    // would be in the page while the editor shows its caret, and after a shortcut pressed in the page the
    // editor would not be known for what that shortcut opened.
    const answered = this.handOff.hold();
    try {
      // A page's title can be any length, and the main process takes a bookmark's name only so long: an
      // over-long title would have the page refused as a bookmark for good, with no word of why.
      const id = await this.bridge.invoke('bookmarks:add', {
        title: fitText(tab.title),
        url: tab.url,
      });
      // The answer took a moment: the person may be on another tab by now.
      if (this.tab().id === tab.id) {
        this.edit(id, true, tab.title);
      }
    } catch {
      this.notifier.show({ message: 'This tab was not bookmarked. Try again.' });
    } finally {
      this.adding.set(false);
      answered();
    }
  }

  /** Opens the editor on a bookmark. `title` stands in until the main process has reported the bookmark. */
  private edit(id: string, added: boolean, title: string): void {
    const tree = this.state.bookmarks();
    this.editing.set({
      id,
      added,
      title: findBookmark(tree, id)?.title ?? title,
      folder: placeOfBookmark(tree, id)?.parentId ?? '',
    });
  }
}
