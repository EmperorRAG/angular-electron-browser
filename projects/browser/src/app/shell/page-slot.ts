import { afterNextRender, DestroyRef, Directive, ElementRef, inject } from '@angular/core';
import type { PageInsets } from '@oriel/contract';
import { ORIEL_BRIDGE } from '../bridge/bridge';

/**
 * Marks the element that stands where the page goes and tells the main process where that is, so the tab's
 * native view can be laid exactly over it. Reports again whenever the element or the window changes size, and
 * never while the element has no box.
 */
@Directive({ selector: '[oriPageSlot]' })
export class PageSlot {
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly destroyRef = inject(DestroyRef);

  private readonly watching = afterNextRender(() => {
    const view = this.element.ownerDocument.defaultView;
    if (!view) {
      return;
    }
    let last = '';
    const report = (): void => {
      if (!this.element.checkVisibility()) {
        // Without a box there is nothing to measure. The shell has none while the UI's view is the notice of a
        // page that has the whole screen (`app.scss`), and the page keeps the place that was measured last.
        return;
      }
      const box = this.element.getBoundingClientRect();
      const insets: PageInsets = {
        top: Math.max(0, box.top),
        right: Math.max(0, view.innerWidth - box.right),
        bottom: Math.max(0, view.innerHeight - box.bottom),
        left: Math.max(0, box.left),
      };
      const key = JSON.stringify(insets);
      if (key !== last) {
        last = key;
        void this.bridge.invoke('layout:insets', insets);
      }
    };
    const observer = new ResizeObserver(report);
    observer.observe(this.element);
    view.addEventListener('resize', report);
    this.destroyRef.onDestroy(() => {
      observer.disconnect();
      view.removeEventListener('resize', report);
    });
    report();
  });
}
