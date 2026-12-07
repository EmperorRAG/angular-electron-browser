import { Component, input } from '@angular/core';
import type { TabState } from '@oriel/contract';

/** The Settings page. Not built yet. */
@Component({
  selector: 'ori-settings-page',
  template: `<h1 class="page-title">Settings</h1>`,
})
export class SettingsPage {
  /** The tab this page is shown in. */
  readonly tab = input.required<TabState>();
  /** The part of the page the address names: `/` or, say, `/privacy`. */
  readonly path = input('/');
}
