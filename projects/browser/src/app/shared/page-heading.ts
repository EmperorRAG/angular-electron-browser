import { LiveAnnouncer } from '@angular/cdk/a11y';
import {
  afterRenderEffect,
  computed,
  Directive,
  DOCUMENT,
  ElementRef,
  inject,
  input,
  untracked,
} from '@angular/core';
import type { TabState } from '@oriel/contract';
import { focusIsFree, PageLanding } from '../focus/page-landing';
import { BrowserState } from '../state/browser-state';

/**
 * The heading of what the window UI draws in the page area: one of Oriel's pages, or what a web page ended in.
 * It is where the keyboard lands, so that a screen reader starts reading there, as it would on a page that had
 * just loaded.
 *
 * - When the page appears in the tab the person is looking at, its heading takes focus if the keyboard is
 *   nowhere in particular (`focusIsFree`). Where the person is busy elsewhere, focus stays with them and the
 *   heading is announced instead. The same happens when the tab goes on to show something else while the
 *   heading is on screen (a page that fails in another way).
 * - When the keyboard is sent into the page area (`PageLanding`), the heading takes it.
 *
 * A page that appears in a background tab waits there: switching tabs does not move focus into a page.
 *
 * The new tab page has no such heading. Its heading is for screen readers only, and a tab that opens on it
 * puts the keyboard in the address bar (`App`).
 */
@Directive({
  selector: '[oriPageHeading]',
  host: { tabindex: '-1' },
})
export class PageHeading {
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly document = inject(DOCUMENT);
  private readonly state = inject(BrowserState);
  private readonly landing = inject(PageLanding);
  private readonly announcer = inject(LiveAnnouncer);

  /** The tab the page is shown in. */
  readonly tab = input.required<TabState>({ alias: 'oriPageHeading' });
  private readonly tabId = computed(() => this.tab().id);
  /**
   * What the tab shows, in a form that compares by value: the main process sends a new object with every
   * change of the tab (a title, a page that loads), but this changes only when what is shown does.
   */
  private readonly subject = computed(() => JSON.stringify(this.tab().content));

  private readonly arriving = afterRenderEffect(() => {
    this.subject();
    untracked(() => this.arrive());
  });

  private readonly taking = afterRenderEffect(() => {
    if (this.landing.owed() === this.tabId()) {
      untracked(() => {
        this.element.focus();
        this.landing.taken();
      });
    }
  });

  private arrive(): void {
    const tab = this.tab();
    if (this.state.activeId() !== tab.id) {
      return;
    }
    if (focusIsFree(this.document, tab)) {
      this.element.focus();
    } else {
      void this.announcer.announce((this.element.textContent ?? '').trim());
    }
  }
}
