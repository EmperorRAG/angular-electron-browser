import { Component, input } from '@angular/core';
import type { TabState } from '@oriel/contract';

/** The History page. Not built yet. */
@Component({
  selector: 'ori-history-page',
  template: `<h1 class="page-title">History</h1>`,
})
export class HistoryPage {
  /** The tab this page is shown in. */
  readonly tab = input.required<TabState>();
  /** The part of the page the address names: `/` or, say, `/privacy`. */
  readonly path = input('/');
}
