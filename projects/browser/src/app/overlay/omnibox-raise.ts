import { afterNextRender, DestroyRef, Directive, ElementRef, inject } from '@angular/core';
import { Raise } from './raise';

/** The class the address bar carries while its list of suggestions is open. */
const OPEN_CLASS = 'ori-omnibox--open';

/**
 * Raises the window UI above the page while the address bar's suggestions are open. The list is part of the
 * address bar's own markup, not an overlay, so nothing else hears about it; the class on the address bar is the
 * one sign of it. `styles.scss` keeps the list unseen for the instant the raise takes.
 */
@Directive({ selector: 'ori-omnibox' })
export class OmniboxRaise {
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly raise = inject(Raise);
  private readonly destroyRef = inject(DestroyRef);

  private readonly watching = afterNextRender(() => {
    let release: (() => void) | null = null;
    const sync = (): void => {
      const open = this.element.classList.contains(OPEN_CLASS);
      if (open && !release) {
        release = this.raise.hold();
      } else if (!open && release) {
        release();
        release = null;
      }
    };
    // Runs before the frame that would show the list: the raise is asked for before anything paints.
    const observer = new MutationObserver(sync);
    observer.observe(this.element, { attributes: true, attributeFilter: ['class'] });
    this.destroyRef.onDestroy(() => {
      observer.disconnect();
      release?.();
    });
    sync();
  });
}
