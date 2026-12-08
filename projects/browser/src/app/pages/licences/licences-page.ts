import { Component, input } from '@angular/core';
import type { TabState } from '@oriel/contract';
import { PageHeading } from '../../shared/page-heading';

/**
 * The Licences page (`oriel://licences`): everything Oriel is made of and ships with, each part under the
 * licence it comes with. The list and every text belong to the main process (`licences:list`,
 * `licences:text`); the page draws them as plain text.
 */
@Component({
  selector: 'ori-licences-page',
  imports: [PageHeading],
  template: `<h1 class="page-title" [oriPageHeading]="tab()">Licences</h1>`,
})
export class LicencesPage {
  /** The tab this page is shown in. */
  readonly tab = input.required<TabState>();
  /** The part of the page the address names. The page has one view, so nothing reads it. */
  readonly path = input('/');
}
