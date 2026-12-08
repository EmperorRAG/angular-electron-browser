import {
  afterRenderEffect,
  Component,
  computed,
  DOCUMENT,
  ElementRef,
  inject,
  InjectionToken,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { Toolbar, ToolbarWidget } from '@angular/aria/toolbar';
import { MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatMenu, MatMenuContent, MatMenuItem, MatMenuTrigger } from '@angular/material/menu';
import { MatTooltip } from '@angular/material/tooltip';
import { OriFavicon } from '../favicon/favicon';
import { OriBookmark } from '../models';
import { OriDisplayUrl } from '../pipes/display-url';
import { arrange, fitCount, OVERFLOW_ID } from './arrange';

/**
 * Reads how wide an element is drawn, in CSS pixels; by default its bounding box. `OriBookmarkBar` reads its
 * own width and its items' with it. Provide your own where nothing is laid out, as in a unit test:
 *
 * ```ts
 * { provide: ORI_DRAWN_WIDTH, useValue: (element: Element) => (element.getAttribute('role') === 'toolbar' ? 300 : 100) }
 * ```
 */
export const ORI_DRAWN_WIDTH = new InjectionToken<(element: Element) => number>('ORI_DRAWN_WIDTH', {
  factory: () => (element) => element.getBoundingClientRect().width,
});

/**
 * Bookmarks under the toolbar: one Angular Aria `ngToolbar` (single Tab stop, arrow keys between items).
 * Folders are Material menu triggers (`aria-haspopup="menu"`); a folder never navigates, and a folder inside a
 * folder lists its bookmarks in its place, named with the folders they came through ("Later / Lighthouse walks").
 *
 * The bar draws only the bookmarks there is room for, whole, and puts the rest in one folder at the end,
 * `overflowLabel` ("All bookmarks"). To know what fits it keeps a copy of its items that is never seen, heard or
 * focused, the ruler, where each item and that folder have their natural width. It reads those widths after each
 * render and whenever its size or theirs changes (`ResizeObserver`), and what it decides is drawn before the
 * browser paints.
 *
 * It keeps its one Tab stop on the item the person was on last. When that item leaves the bar, into the folder as
 * the window narrows or out of the bookmarks altogether, the stop goes with it: if the item had focus, focus moves
 * to the bar's last item, where it went; otherwise the bar is drawn again with the stop on its first item.
 */
@Component({
  selector: 'ori-bookmark-bar',
  imports: [
    Toolbar,
    ToolbarWidget,
    MatButton,
    MatIcon,
    MatMenu,
    MatMenuContent,
    MatMenuItem,
    MatMenuTrigger,
    MatTooltip,
    OriFavicon,
    OriDisplayUrl,
  ],
  templateUrl: './bookmark-bar.html',
  styleUrl: './bookmark-bar.scss',
  host: { class: 'ori-bookmark-bar' },
})
export class OriBookmarkBar {
  readonly bookmarks = input.required<readonly OriBookmark[]>();
  /** Accessible name of the toolbar. */
  readonly label = input('Bookmarks');
  /** The name of the folder at the end that holds the bookmarks the bar has no room for. */
  readonly overflowLabel = input('All bookmarks');
  /** A bookmark (never a folder) was chosen. */
  readonly openBookmark = output<OriBookmark>();

  private readonly document = inject(DOCUMENT);
  private readonly widthOf = inject(ORI_DRAWN_WIDTH);

  private readonly toolbar = viewChild('items', { read: ElementRef<HTMLElement> });
  private readonly ruler = viewChild('ruler', { read: ElementRef<HTMLElement> });

  /** How many of the leading items there is room for; `null` until the bar has been measured. */
  private readonly fit = signal<number | null>(null);
  /** Goes up each time the bar or the ruler changes size. */
  private readonly resized = signal(0);
  /**
   * The id of the item that holds the Tab stop, once the person has been in the bar. `null` before that, and
   * after the bar is drawn again: the toolbar then keeps the stop on its first item by itself.
   */
  private readonly stop = signal<string | null>(null);
  /** Goes up each time the toolbar is drawn again. */
  protected readonly drawings = signal(0);

  protected readonly shown = computed(() => arrange(this.bookmarks(), this.fit(), this.overflowLabel()));
  /** Every item, then the folder for the rest, for the ruler. */
  protected readonly measured = computed<readonly OriBookmark[]>(() => [
    ...this.bookmarks(),
    { id: OVERFLOW_ID, title: this.overflowLabel(), children: [] },
  ]);

  private readonly watching = afterRenderEffect({
    read: (onCleanup) => {
      const toolbar = this.toolbar()?.nativeElement;
      const ruler = this.ruler()?.nativeElement;
      if (!toolbar || !ruler || typeof ResizeObserver === 'undefined') {
        return;
      }
      // The bar changes size with the window; the ruler when a font arrives or a bookmark is renamed.
      const observer = new ResizeObserver(() => this.resized.update((count) => count + 1));
      observer.observe(toolbar);
      observer.observe(ruler);
      onCleanup(() => observer.disconnect());
    },
  });

  private readonly measuring = afterRenderEffect({
    read: () => {
      this.measured(); // the ruler has just drawn them
      this.resized();
      const count = this.measure();
      untracked(() => this.fit.set(count));
    },
  });

  /**
   * Keeps the bar's one Tab stop. The toolbar keeps its stop on the item the person was on last, and does not
   * move it when that item leaves the bar. Then no item could be reached with Tab. So, once the bar has drawn
   * without it:
   * - if that item had focus, focus goes where the item went, the bar's last item, and not to nowhere;
   * - otherwise the toolbar is drawn again, before anything paints, and its stop is on its first item.
   */
  private readonly keepStop = afterRenderEffect({
    write: () => {
      const stop = this.stop();
      if (stop !== null && !this.shown().some((item) => item.id === stop)) {
        untracked(() => this.moveStop());
      }
    },
  });

  /** Focus on an item puts the bar's Tab stop there. */
  protected noteStop(item: OriBookmark): void {
    this.stop.set(item.id);
  }

  /** How many items fit, or `null` when there is nothing to measure. */
  private measure(): number | null {
    const toolbar = this.toolbar()?.nativeElement;
    const ruler = this.ruler()?.nativeElement;
    if (!toolbar || !ruler) {
      return null;
    }
    // Rounded down, so a fraction of a pixel never decides that an item fits.
    const available = Math.floor(this.widthOf(toolbar));
    if (available <= 0) {
      return null; // not laid out
    }
    const widths = [...ruler.children].map((item) => this.widthOf(item));
    const overflow = widths.pop() ?? 0;
    const view = this.document.defaultView;
    const gap = (view && Number.parseFloat(view.getComputedStyle(ruler).columnGap)) || 0;
    return fitCount(widths, overflow, gap, available);
  }

  private moveStop(): void {
    const active = this.document.activeElement;
    // The item that held the stop is gone. If focus is nowhere in a window that has it, it was on that item.
    const lost = this.document.hasFocus() && (!active || active === this.document.body);
    const last = this.toolbar()?.nativeElement.lastElementChild;
    if (lost && last instanceof HTMLElement) {
      last.focus(); // the toolbar moves its stop to what has focus, and `noteStop` follows
    } else {
      this.stop.set(null);
      this.drawings.update((count) => count + 1);
    }
  }
}
