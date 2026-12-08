import { Component, input } from '@angular/core';
import { MatIcon } from '@angular/material/icon';
import type { TabState } from '@oriel/contract';
import { PageHeading } from '../../shared/page-heading';

/**
 * What the three page states share: an icon, the heading, then whatever the state has to say and to offer.
 *
 * When a state takes the place of a page in the tab the person is looking at, its heading takes focus, so a
 * screen reader starts reading there, as it would on a page that had just loaded. Where the person is busy
 * elsewhere, focus stays with them and the heading is announced instead. The same happens when the tab goes on
 * to another failure while the state is still on screen; a retry that fails the same way changes nothing here.
 * The rule itself is the heading's (`PageHeading`), which Oriel's own pages share.
 */
@Component({
  selector: 'ori-state-frame',
  imports: [MatIcon, PageHeading],
  template: `
    <mat-icon class="state-frame__icon" [svgIcon]="icon()" aria-hidden="true" />
    <h1 class="page-title state-frame__title" [oriPageHeading]="tab()">{{ heading() }}</h1>
    <ng-content />
  `,
  styleUrl: './state-frame.scss',
  host: {
    '[class.state-frame--warning]': 'tone() === "warning"',
  },
})
export class StateFrame {
  /** The tab the state is shown in. */
  readonly tab = input.required<TabState>();
  /** An icon of the library's set: `ori:error`. */
  readonly icon = input.required<string>();
  readonly heading = input.required<string>();
  /** `warning` draws the icon in the error colour: the person is being warned, not just told. */
  readonly tone = input<'plain' | 'warning'>('plain');
}
