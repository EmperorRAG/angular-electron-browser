import { Component, input } from '@angular/core';
import type { TabContent, TabState } from '@oriel/contract';

/** What the page area shows when a page could not be loaded. */
@Component({
  selector: 'ori-load-error',
  template: `
    <h1 class="page-title">This site can’t be reached</h1>
    <p class="page-lead">{{ error().failedUrl }} ({{ error().description }})</p>
  `,
})
export class LoadError {
  readonly tab = input.required<TabState>();
  readonly error = input.required<Extract<TabContent, { kind: 'error' }>>();
}
