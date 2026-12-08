import { DestroyRef, Directive, ElementRef, inject, Renderer2 } from '@angular/core';
import { MatSelect } from '@angular/material/select';

/** The keys that would step through the options of a closed list, each step a new value. */
const STEPS: ReadonlySet<string> = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);

/**
 * Makes a Material select change its value only when the person chooses in its open list.
 *
 * Left to itself, a closed `mat-select` takes each arrow key, Home, End and each typed letter as a choice: it
 * moves to another option and gives it out as its value at once. Where a value takes effect the moment it
 * changes, every option passed on the way would take effect too. With this directive those keys open the list
 * instead, with the current value marked, as the WAI-ARIA select-only combobox pattern has it. In the open list
 * the arrow keys and letters only move the mark; Enter, Space, Tab or a click chooses.
 *
 * Material hears the key on the same element, so this listens in the capture phase, which comes first.
 *
 * ```html
 * <mat-select oriOpensToChoose [formField]="form.range">…</mat-select>
 * ```
 */
@Directive({ selector: 'mat-select[oriOpensToChoose]' })
export class OriOpensToChoose {
  private readonly select = inject(MatSelect, { self: true });
  private readonly stopListening = inject(Renderer2).listen(
    inject<ElementRef<HTMLElement>>(ElementRef).nativeElement,
    'keydown',
    (event: KeyboardEvent) => this.open(event),
    { capture: true },
  );
  private readonly cleanUp = inject(DestroyRef).onDestroy(() => this.stopListening());

  private open(event: KeyboardEvent): void {
    // A list of several choices opens on the arrow keys already, and Alt with an arrow key opens any list.
    if (this.select.panelOpen || this.select.disabled || this.select.multiple || event.altKey) {
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      return; // a shortcut: Material leaves it alone too
    }
    if (STEPS.has(event.key)) {
      // The key has done its work by opening the list: it must not also move the mark, or scroll the page.
      event.preventDefault();
      event.stopImmediatePropagation();
      this.select.open();
    } else if (event.key.length === 1 && event.key !== ' ') {
      // A letter: the list opens, and Material goes on to move the mark to the option the letters spell.
      this.select.open();
    }
  }
}
