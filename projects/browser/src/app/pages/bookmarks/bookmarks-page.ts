import { Component, input } from '@angular/core';
import type { TabState } from '@oriel/contract';

/** The Bookmarks page. Not built yet. */
@Component({
  selector: 'ori-bookmarks-page',
  template: `<h1 class="page-title">Bookmarks</h1>`,
})
export class BookmarksPage {
  /** The tab this page is shown in. */
  readonly tab = input.required<TabState>();
  /** The part of the page the address names: `/` or, say, `/privacy`. */
  readonly path = input('/');
}
