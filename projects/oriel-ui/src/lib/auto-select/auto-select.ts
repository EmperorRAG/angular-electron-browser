import { Directive } from '@angular/core';

/**
 * Selects the whole value when the field gains focus — the omnibox behaviour people expect: one click or
 * Ctrl+L, then type to replace. The first mouse-up after focus is swallowed so it doesn't collapse the
 * selection; later clicks place the caret normally.
 *
 * ```html
 * <input oriAutoSelect />
 * ```
 */
@Directive({
  selector: 'input[oriAutoSelect], textarea[oriAutoSelect]',
  host: {
    '(focus)': 'onFocus($event)',
    '(mouseup)': 'onMouseUp($event)',
  },
})
export class OriAutoSelect {
  private keepSelectionOnMouseUp = false;

  protected onFocus(event: Event): void {
    const field = event.target as HTMLInputElement | HTMLTextAreaElement;
    this.keepSelectionOnMouseUp = true;
    // Bound values may be swapped in on focus (display URL → full URL); select after that render.
    requestAnimationFrame(() => field.select());
  }

  protected onMouseUp(event: Event): void {
    if (this.keepSelectionOnMouseUp) {
      event.preventDefault();
      this.keepSelectionOnMouseUp = false;
    }
  }
}
