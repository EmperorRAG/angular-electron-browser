import { Component, DOCUMENT, ElementRef, inject, signal } from '@angular/core';
import { MatButton } from '@angular/material/button';
import {
  MAT_SNACK_BAR_DATA,
  MatSnackBarAction,
  MatSnackBarActions,
  MatSnackBarLabel,
  MatSnackBarRef,
} from '@angular/material/snack-bar';
import { OriNoticeData } from '../models';

/**
 * A notice in Material's snack bar: the message, its one action if it has one, then "Dismiss". Open it with
 * `MatSnackBar.openFromComponent`:
 *
 * ```ts
 * const notice = snackBar.openFromComponent<OriNotice, OriNoticeData>(OriNotice, {
 *   data: { message: 'Closed “Tide times, Hout Bay”', action: 'Undo' },
 * });
 * notice.onAction().subscribe(() => tabs.restore());
 * notice.afterDismissed().subscribe(({ dismissedByAction }) => …);
 * ```
 *
 * `provideOriel()` sets no time limit, so a notice stays until it is dealt with (WCAG 2.2.1 and 2.2.3). Every
 * notice can be sent off: with "Dismiss", in words, or with Escape while focus is in it. Its action calls
 * `dismissWithAction()`, and "Dismiss" and Escape call `dismiss()`, so `afterDismissed()` tells the two apart.
 *
 * When the person acts or sends the notice off with focus in it, focus goes back to where it came from, if
 * that is still on the page; otherwise it is let go. Either way it is never on a button that is about to leave.
 *
 * The snack bar is drawn in the inverse colours. `component-overrides()` draws the focus ring of its buttons
 * in the inverse primary, which stands out on the inverse surface as the primary does not.
 */
@Component({
  selector: 'ori-notice',
  imports: [MatButton, MatSnackBarAction, MatSnackBarActions, MatSnackBarLabel],
  template: `
    <span matSnackBarLabel class="ori-notice__label">{{ data.message }}</span>
    <span matSnackBarActions>
      @if (data.action; as action) {
        <button matButton matSnackBarAction type="button" class="ori-notice__action" (click)="act()">
          {{ action }}
        </button>
      }
      <button matButton matSnackBarAction type="button" class="ori-notice__dismiss" (click)="dismiss()">
        Dismiss
      </button>
    </span>
  `,
  styleUrl: './notice.scss',
  host: {
    class: 'ori-notice',
    '(focusin)': 'focusCameIn($event)',
    '(keydown.escape)': 'dismiss()',
  },
})
export class OriNotice {
  protected readonly data = inject<OriNoticeData>(MAT_SNACK_BAR_DATA);
  private readonly ref = inject<MatSnackBarRef<OriNotice>>(MatSnackBarRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly document = inject(DOCUMENT);

  /** Where focus was before it came into the notice: where it goes back to. */
  private readonly cameFrom = signal<HTMLElement | null>(null);

  protected focusCameIn(event: FocusEvent): void {
    const from = event.relatedTarget;
    if (!(from instanceof Node && this.host.contains(from))) {
      this.cameFrom.set(from instanceof HTMLElement ? from : null);
    }
  }

  /** The person takes the notice's action. */
  protected act(): void {
    this.giveFocusBack();
    this.ref.dismissWithAction();
  }

  /** The person sends the notice off, with "Dismiss" or Escape. */
  protected dismiss(): void {
    this.giveFocusBack();
    this.ref.dismiss();
  }

  private giveFocusBack(): void {
    const focused = this.document.activeElement;
    if (!(focused instanceof HTMLElement) || !this.host.contains(focused)) {
      return;
    }
    const opener = this.cameFrom();
    if (opener?.isConnected) {
      opener.focus();
    } else {
      focused.blur();
    }
  }
}
