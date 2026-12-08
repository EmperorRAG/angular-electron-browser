import {
  computed,
  DestroyRef,
  DOCUMENT,
  effect,
  inject,
  Service,
  signal,
  untracked,
} from '@angular/core';
import type { TabState } from '@oriel/contract';
import { toDisplayUrl } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../bridge/bridge';
import { BrowserState } from '../state/browser-state';

/**
 * Whether the keyboard is nowhere in particular, so that what has just appeared in the page area may take it.
 * It is in the address bar for as long as the bar still shows the tab's own address: any other text there is
 * something the person is typing. It is when nothing in the window UI holds focus, and when the window UI
 * itself does not: the person was in the page, which is a view of its own, and what the window UI focused last
 * is not where they are. Anywhere else (the tab strip, a menu, a dialog, the find bar) the person is in the
 * middle of something.
 */
export function focusIsFree(document: Document, tab: TabState): boolean {
  const focused = document.activeElement;
  if (focused instanceof HTMLInputElement && focused.closest('ori-omnibox')) {
    const address = tab.pendingUrl ?? tab.url;
    return focused.value === address || focused.value === toDisplayUrl(address);
  }
  return !focused || focused === document.body || !document.hasFocus();
}

/**
 * Sends the keyboard into the page area: the part of the window where the active tab's page shows.
 *
 * The keyboard is sent there when what had it has gone and the person was, in effect, in the page: the page
 * itself was put away (the main process says so), what the window UI drew in the page area was replaced while
 * the keyboard was in it, or the find bar left while the keyboard was in it. Left alone, the keyboard would be
 * on nothing at all, and the next Tab would start at the top of the window.
 *
 * A web page is a view of its own, and the main process moves the keyboard into it. What the window UI draws
 * (one of Oriel's pages, or what a web page ended in) takes the keyboard on its heading, as a page that has
 * just loaded would be read from its top: the tab is noted here as owed the keyboard, and the heading takes it
 * as soon as it is on the page (`PageHeading`).
 */
@Service()
export class PageLanding {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly document = inject(DOCUMENT);

  /** The tab whose page area was sent the keyboard and has not taken it yet. */
  private readonly sentTo = signal<string | null>(null);

  /**
   * The tab that is owed the keyboard, or `null`. Only the active tab is, and only while the window UI draws
   * what it shows.
   */
  readonly owed = computed(() => {
    const id = this.sentTo();
    const tab = this.state.activeTab();
    return id !== null && tab?.id === id && tab.content.kind !== 'web' ? id : null;
  });

  /** A tab that went on to something else is owed nothing later, when it happens to show a page again. */
  private readonly forgetting = effect(() => {
    if (this.sentTo() !== null && this.owed() === null) {
      untracked(() => this.sentTo.set(null));
    }
  });

  /**
   * What the main process says of the keyboard and a page.
   *
   * `left`: the page that had the keyboard was put away, and the window UI has been given the keyboard. This
   * comes after the state that shows what took the page's place.
   *
   * `entered`: a page has taken the keyboard, so the person is in the page now. This document would go on
   * naming the control that had focus last as the one that has it, and when focus came back (a click on a
   * button here, F6 pressed in the page) that control would be reported as where focus came from, and be
   * given it back. It lets go, so that focus is on nothing here while the keyboard is in the page.
   */
  private readonly handed = inject(DestroyRef).onDestroy(
    this.bridge.on('page', ({ kind, tabId }) => {
      if (kind === 'left') {
        this.sentTo.set(tabId);
      } else if (kind === 'entered') {
        const focused = this.document.activeElement;
        if (focused instanceof HTMLElement && focused !== this.document.body) {
          focused.blur();
        }
      }
    }),
  );

  /** Sends the keyboard into the page area as it is now. */
  enter(): void {
    const tab = this.state.activeTab();
    if (!tab) {
      return;
    }
    if (tab.content.kind === 'web') {
      this.sentTo.set(null);
      void this.bridge.invoke('focus:page');
    } else {
      this.sentTo.set(tab.id);
    }
  }

  /** What was owed the keyboard has taken it. */
  taken(): void {
    this.sentTo.set(null);
  }
}
