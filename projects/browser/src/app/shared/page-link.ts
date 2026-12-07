import { LiveAnnouncer } from '@angular/cdk/a11y';
import { Directive, inject, input } from '@angular/core';
import { ORIEL_BRIDGE } from '../bridge/bridge';

/**
 * A link on an Oriel page to an address. The window UI's own document never navigates, so the link asks the
 * main process instead: a click loads the address in the tab the page is shown in, and a click with Ctrl or
 * Command held, or with the middle button, opens it in a background tab next to that one. The `href` is the
 * real address, so the link is a link to assistive technology, shows where it goes, and can be copied.
 *
 * It cannot be dragged. A dragged link carries its address to wherever it is dropped, and nothing in the window
 * takes a drop: let go over the window's own document, the address would be asked of that document instead of
 * the tab.
 *
 * ```html
 * <a [oriPageLink]="bookmark.url" [tabId]="tab().id">{{ bookmark.title }}</a>
 * ```
 */
@Directive({
  selector: 'a[oriPageLink]',
  host: {
    draggable: 'false',
    '[attr.href]': 'url()',
    '(click)': 'open($event)',
    '(auxclick)': 'openAside($event)',
  },
})
export class PageLink {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly announcer = inject(LiveAnnouncer);

  /** The address the link goes to. */
  readonly url = input.required<string>({ alias: 'oriPageLink' });
  /** The tab the page is shown in, which is not always the active one. */
  readonly tabId = input.required<string>();

  protected open(event: MouseEvent): void {
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) {
      this.openInBackground();
    } else {
      void this.bridge.invoke('nav:go', { id: this.tabId(), url: this.url() });
    }
  }

  /** `click` is for the main button only; the middle button arrives as `auxclick`. Other buttons are left alone. */
  protected openAside(event: MouseEvent): void {
    if (event.button === 1) {
      event.preventDefault();
      this.openInBackground();
    }
  }

  private openInBackground(): void {
    void this.bridge.invoke('tab:new', {
      url: this.url(),
      background: true,
      afterId: this.tabId(),
    });
    // The new tab does not take focus, so nothing else tells a screen reader that it opened.
    void this.announcer.announce('Opened in a new tab');
  }
}
