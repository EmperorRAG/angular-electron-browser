import {
  afterRenderEffect,
  Component,
  computed,
  DOCUMENT,
  ElementRef,
  inject,
  InjectionToken,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import type { OriBookmark } from '@oriel/contract';
import { OriBookmarkBar } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { BrowserState } from '../../state/browser-state';
import { arrange, fitCount, OVERFLOW_FOLDER } from './arrange';

/**
 * Reads how wide an element is drawn, in CSS pixels. It is a token so that a spec, where nothing is laid out,
 * can say how wide things are.
 */
export const DRAWN_WIDTH = new InjectionToken<(element: Element) => number>('DRAWN_WIDTH', {
  factory: () => (element) => element.getBoundingClientRect().width,
});

/** The library's bar draws its items as the children of this element. */
const ITEMS = '[role="toolbar"]';

/**
 * The bookmarks bar under the toolbar.
 *
 * The library's bar cuts off what does not fit, so the band gives it only the bookmarks there is room for and
 * puts the rest in one folder at the end, "All bookmarks". To know what fits it keeps a second bar that is never
 * seen, heard or focused: the ruler. The ruler holds every item and that folder at their natural width; the
 * band reads those widths after each render and whenever a size changes, and what it decides is drawn before
 * the browser paints, so no bookmark is ever shown cut in half.
 *
 * The bar is one toolbar with one Tab stop, on the item the person was on last. When that item leaves the bar
 * the band sees that the stop goes with it: see `keepStop`.
 */
@Component({
  selector: 'ori-bookmarks-band',
  imports: [OriBookmarkBar],
  template: `
    @if (items().length) {
      <!-- One bar at a time: a new one is drawn when the bar has lost its Tab stop (keepStop). -->
      @for (drawing of [drawings()]; track drawing) {
        <ori-bookmark-bar #bar [bookmarks]="shown()" (openBookmark)="open($event)" />
      }
      <div class="bookmarks-band__ruler" inert>
        <ori-bookmark-bar #ruler [bookmarks]="measured()" />
      </div>
    } @else {
      <p class="bookmarks-band__empty">Bookmarks you add appear here</p>
    }
  `,
  styleUrl: './bookmarks-band.scss',
  host: {
    class: 'bookmarks-band',
    'data-ori-pane': 'bookmarks',
    '(focusin)': 'noteStop($event)',
  },
})
export class BookmarksBand {
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly document = inject(DOCUMENT);
  private readonly widthOf = inject(DRAWN_WIDTH);

  private readonly bar = viewChild('bar', { read: ElementRef<HTMLElement> });
  private readonly ruler = viewChild('ruler', { read: ElementRef<HTMLElement> });

  protected readonly items = this.state.bookmarks;
  /** How many of the leading items the bar has room for; `null` until it has been measured. */
  private readonly fit = signal<number | null>(null);
  /** Goes up each time the bar or the ruler changes size. */
  private readonly resized = signal(0);
  /**
   * The id of the item that holds the bar's Tab stop, once the person has been in the bar. `null` before that,
   * and after a new bar is drawn: the bar then keeps the stop on its first item by itself.
   */
  private readonly stop = signal<string | null>(null);
  /** Goes up each time a new bar is drawn. */
  protected readonly drawings = signal(0);

  protected readonly shown = computed(() => arrange(this.items(), this.fit()));
  /** Every item and the folder, for the ruler. Only widths matter there, so folders come empty. */
  protected readonly measured = computed<readonly OriBookmark[]>(() => [
    ...this.items().map((item) => (item.children ? { ...item, children: [] } : item)),
    { ...OVERFLOW_FOLDER, children: [] },
  ]);

  private readonly watching = afterRenderEffect({
    read: (onCleanup) => {
      const bar = this.bar()?.nativeElement;
      const ruler = this.ruler()?.nativeElement;
      if (!bar || !ruler) {
        return;
      }
      // The bar changes size with the window; the ruler when a font arrives or a bookmark is renamed.
      const observer = new ResizeObserver(() => this.resized.update((count) => count + 1));
      observer.observe(bar);
      observer.observe(ruler);
      onCleanup(() => observer.disconnect());
    },
  });

  private readonly measuring = afterRenderEffect({
    read: () => {
      this.items(); // the ruler has just drawn them
      this.resized();
      const count = this.measure();
      untracked(() => this.fit.set(count));
    },
  });

  /**
   * Keeps the bar's one Tab stop. The bar's toolbar keeps its stop on the item the person was on last, and does
   * not move it when that item leaves the bar, into "All bookmarks" as the window narrows, or out of the
   * bookmarks altogether. Then no item could be reached with Tab or F6. So, once the bar has drawn without it:
   * - if that item had focus, focus goes where the item went, the bar's last item, and not to nowhere;
   * - otherwise a new bar is drawn, before anything paints, and its stop is on its first item.
   */
  private readonly keepStop = afterRenderEffect({
    write: () => {
      const stop = this.stop();
      if (stop !== null && !this.shown().some((item) => item.id === stop)) {
        untracked(() => this.moveStop());
      }
    },
  });

  /** How many items fit, or `null` when there is nothing to measure. */
  private measure(): number | null {
    const bar = this.bar()?.nativeElement.querySelector(ITEMS);
    const ruler = this.ruler()?.nativeElement.querySelector(ITEMS);
    if (!bar || !ruler) {
      return null;
    }
    // Rounded down, so a fraction of a pixel never decides that an item fits.
    const available = Math.floor(this.widthOf(bar));
    if (available <= 0) {
      return null; // not laid out
    }
    const widths = [...ruler.children].map((item) => this.widthOf(item));
    const overflow = widths.pop() ?? 0;
    const view = this.document.defaultView;
    const gap = (view && Number.parseFloat(view.getComputedStyle(ruler).columnGap)) || 0;
    return fitCount(widths, overflow, gap, available);
  }

  /** Focus that lands on an item of the bar puts the bar's Tab stop there. */
  protected noteStop(event: Event): void {
    const items = this.bar()?.nativeElement.querySelector(ITEMS);
    const target = event.target;
    if (!items || !(target instanceof Node)) {
      return;
    }
    // The bar draws one button per item, in the order it was given them.
    const index = [...items.children].findIndex((item) => item.contains(target));
    const item = index < 0 ? undefined : this.shown()[index];
    if (item) {
      this.stop.set(item.id);
    }
  }

  private moveStop(): void {
    const active = this.document.activeElement;
    // The item that held the stop is gone. If focus is nowhere in a window that has it, it was on that item.
    const lost = this.document.hasFocus() && (!active || active === this.document.body);
    const last = this.bar()?.nativeElement.querySelector(ITEMS)?.lastElementChild;
    if (lost && last instanceof HTMLElement) {
      last.focus(); // the bar's toolbar moves its stop to what has focus, and `noteStop` follows
    } else {
      this.stop.set(null);
      this.drawings.update((count) => count + 1);
    }
  }

  protected open(bookmark: OriBookmark): void {
    const url = bookmark.url;
    if (!url) {
      return; // a folder has no address
    }
    const id = this.state.activeId();
    void (id ? this.bridge.invoke('nav:go', { id, url }) : this.bridge.invoke('tab:new', { url }));
  }
}
