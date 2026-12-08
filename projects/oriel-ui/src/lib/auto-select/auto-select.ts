import { afterNextRender, AfterRenderRef, Directive, inject, Injector } from '@angular/core';

type TextField = HTMLInputElement | HTMLTextAreaElement;

/**
 * Selects the whole value when the field gains focus — the omnibox behaviour people expect: one click or
 * Ctrl+L, then type to replace. The first mouse-up after focus is swallowed so it doesn't collapse the
 * selection; later clicks place the caret normally.
 *
 * The text is selected at once, so a key pressed straight away replaces it. A value that the host swaps in on
 * focus (the readable URL for the full one) is selected again after that render, unless the person has
 * pressed a key or typed meanwhile, or focus has left the field.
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
    '(blur)': 'cancel()',
    '(beforeinput)': 'cancel()',
    '(keydown)': 'cancel()',
  },
})
export class OriAutoSelect {
  private readonly injector = inject(Injector);
  private keepSelectionOnMouseUp = false;
  private reselect: AfterRenderRef | undefined;

  protected onFocus(event: Event): void {
    const field = event.target as TextField;
    this.keepSelectionOnMouseUp = true;
    field.select();
    this.cancel();
    // `afterNextRender` asks for a render of its own, so the callback runs even if focus changed nothing.
    this.reselect = afterNextRender(
      () => {
        this.reselect = undefined;
        if (hasFocus(field)) {
          field.select();
        }
      },
      { injector: this.injector },
    );
  }

  protected onMouseUp(event: Event): void {
    if (this.keepSelectionOnMouseUp) {
      event.preventDefault();
      this.keepSelectionOnMouseUp = false;
    }
  }

  /** Drops the selection still to come: focus has gone, or the person is already typing. */
  protected cancel(): void {
    this.reselect?.destroy();
    this.reselect = undefined;
  }
}

/** Whether `field` has focus, in a document or in a shadow root (Chromium's `select()` would take it back). */
function hasFocus(field: TextField): boolean {
  const root = field.getRootNode() as Document | ShadowRoot;
  return root.activeElement === field;
}
