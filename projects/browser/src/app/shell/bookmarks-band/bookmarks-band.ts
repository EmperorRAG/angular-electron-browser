import { Component, inject } from '@angular/core';
import type { OriBookmark } from '@oriel/contract';
import { OriBookmarkBar } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { BrowserState } from '../../state/browser-state';

/**
 * The bookmarks bar under the toolbar: the library's bar with the bookmarks the main process reports, or one
 * line that says where they will appear. The bar draws what fits, puts the rest in "All bookmarks" and keeps
 * its one Tab stop by itself.
 */
@Component({
  selector: 'ori-bookmarks-band',
  imports: [OriBookmarkBar],
  template: `
    @if (items().length) {
      <ori-bookmark-bar [bookmarks]="items()" (openBookmark)="open($event)" />
    } @else {
      <p class="bookmarks-band__empty">Bookmarks you add appear here</p>
    }
  `,
  styleUrl: './bookmarks-band.scss',
  host: {
    class: 'bookmarks-band',
    'data-ori-pane': 'bookmarks',
  },
})
export class BookmarksBand {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);

  protected readonly items = this.state.bookmarks;

  protected open(bookmark: OriBookmark): void {
    const url = bookmark.url;
    if (!url) {
      return; // a folder has no address
    }
    const id = this.state.activeId();
    void (id ? this.bridge.invoke('nav:go', { id, url }) : this.bridge.invoke('tab:new', { url }));
  }
}
