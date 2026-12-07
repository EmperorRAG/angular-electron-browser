import { Directive, inject, input } from '@angular/core';
import { ORIEL_BRIDGE } from '../../bridge/bridge';

/**
 * A link from one of Oriel's pages to a web address. The window UI's own document never navigates, so the link
 * asks the main process instead: a plain click opens the address in the page's own tab, and a click with Ctrl
 * or Command, or with the middle button, opens it in a new tab behind that one.
 *
 * The `href` stays, so it is a link to a screen reader, and its address can be read and copied.
 *
 * ```html
 * <a [oriPageLink]="visit.url" [tabId]="tab().id">{{ visit.title }}</a>
 * ```
 */
@Directive({
  selector: 'a[oriPageLink]',
  host: {
    '[attr.href]': 'url()',
    '(click)': 'open($event)',
    '(auxclick)': 'openBehind($event)',
  },
})
export class PageLink {
  private readonly bridge = inject(ORIEL_BRIDGE);

  /** The web address the link goes to. */
  readonly url = input.required<string>({ alias: 'oriPageLink' });
  /** The tab the page is shown in: where the address opens, and the tab a new one is placed after. */
  readonly tabId = input.required<string>();

  protected open(event: MouseEvent): void {
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) {
      this.openTab();
    } else {
      void this.bridge.invoke('nav:go', { id: this.tabId(), url: this.url() });
    }
  }

  /** The middle button sends `auxclick`, never `click`. Any other extra button is left alone. */
  protected openBehind(event: MouseEvent): void {
    if (event.button === 1) {
      event.preventDefault();
      this.openTab();
    }
  }

  private openTab(): void {
    void this.bridge.invoke('tab:new', {
      url: this.url(),
      background: true,
      afterId: this.tabId(),
    });
  }
}
