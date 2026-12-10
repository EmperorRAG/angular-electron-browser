import { Component, input } from '@angular/core';
import type { TabState } from '@oriel/contract';
import { PageHeading } from '../../shared/page-heading';

/**
 * The Extensions page (`oriel://extensions`): the extensions Oriel has, which are on, what each may do, and the
 * switches and sites the person gave each. Everything on it belongs to the main process (the `extensions` slice),
 * and every grant is a question main asks in a box of the system's.
 *
 * Lead commit: the page's place, behind `@defer`, with its heading alone. P6 writes the page.
 */
@Component({
  selector: 'ori-extensions-page',
  imports: [PageHeading],
  template: `<h1 class="page-title" [oriPageHeading]="tab()">Extensions</h1>`,
  styles: `
    :host {
      display: block;
    }
  `,
})
export class ExtensionsPage {
  /** The tab this page is shown in. */
  readonly tab = input.required<TabState>();
  /** The part of the page the address names. The page has one view, so nothing reads it. */
  readonly path = input('/');
}
