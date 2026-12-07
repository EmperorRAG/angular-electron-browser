import { Component, input, model } from '@angular/core';

/**
 * What Oriel knows about the site in the active tab, opened from the lock at the start of the address bar: how
 * safe the connection is, what the site may do, and a way to forget its data. Not built yet.
 */
@Component({
  selector: 'ori-site-info',
  template: '',
})
export class SiteInfo {
  /** Whether the popup shows. The address bar's lock opens it; closing it sets this back to `false`. */
  readonly open = model(false);
  /** The address bar: the popup opens under its start. */
  readonly anchor = input<HTMLElement | null>(null);
}
