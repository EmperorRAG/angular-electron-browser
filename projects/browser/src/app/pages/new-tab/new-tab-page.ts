import { Component, input } from '@angular/core';
import type { TabState } from '@oriel/contract';

/** The New tab page. Not built yet. */
@Component({
  selector: 'ori-new-tab-page',
  template: `<h1 class="page-title">New tab</h1>`,
})
export class NewTabPage {
  /** The tab this page is shown in. */
  readonly tab = input.required<TabState>();
  /** The part of the page the address names: `/` or, say, `/privacy`. */
  readonly path = input('/');
}
