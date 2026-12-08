import { Component, inject } from '@angular/core';
import { MatButton } from '@angular/material/button';
import {
  MAT_SNACK_BAR_DATA,
  MatSnackBarAction,
  MatSnackBarActions,
  MatSnackBarLabel,
  MatSnackBarRef,
} from '@angular/material/snack-bar';
import type { Notice } from '../../state/notifier';

/** What the band hands the snack bar it opens. */
export interface NoticeBarData {
  readonly notice: Notice;
  /** The person sends the notice off without acting on it. */
  readonly dismiss: () => void;
}

/**
 * What is in the window's snack bar: the notice, its one action if it has one, and "Dismiss", which sends it
 * off. No notice leaves by itself, so every notice has that button.
 *
 * "Dismiss" is in words, not an icon. An icon would need a tooltip, and a tooltip does not raise the window
 * UI: opening upwards it would be hidden behind the page, and beside the button it would lie over the action.
 */
@Component({
  selector: 'ori-notice-bar',
  imports: [MatButton, MatSnackBarAction, MatSnackBarActions, MatSnackBarLabel],
  template: `
    <span matSnackBarLabel>{{ data.notice.message }}</span>
    <span matSnackBarActions>
      @if (data.notice.action; as action) {
        <button
          matButton
          matSnackBarAction
          type="button"
          class="notice-bar__action"
          (click)="ref.dismissWithAction()"
        >
          {{ action.label }}
        </button>
      }
      <button
        matButton
        matSnackBarAction
        type="button"
        class="notice-bar__dismiss"
        (click)="data.dismiss()"
      >
        Dismiss
      </button>
    </span>
  `,
  host: { class: 'notice-bar' },
})
export class NoticeBar {
  protected readonly data = inject<NoticeBarData>(MAT_SNACK_BAR_DATA);
  protected readonly ref = inject<MatSnackBarRef<NoticeBar>>(MatSnackBarRef);
}
