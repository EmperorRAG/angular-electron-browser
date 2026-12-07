import { Component, input } from '@angular/core';
import type { TabState } from '@oriel/contract';

/** What the page area shows when a page's process has stopped. */
@Component({
  selector: 'ori-crashed',
  template: `
    <h1 class="page-title">This page stopped working</h1>
    <p class="page-lead">Reload the page to try again.</p>
  `,
})
export class Crashed {
  readonly tab = input.required<TabState>();
}
