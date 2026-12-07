import { Component, input } from '@angular/core';
import type { TabState } from '@oriel/contract';

/** The Downloads page. Not built yet. */
@Component({
  selector: 'ori-downloads-page',
  template: `<h1 class="page-title">Downloads</h1>`,
})
export class DownloadsPage {
  /** The tab this page is shown in. */
  readonly tab = input.required<TabState>();
  /** The part of the page the address names: `/` or, say, `/privacy`. */
  readonly path = input('/');
}
