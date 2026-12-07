import { Component, inject } from '@angular/core';
import { MatButton } from '@angular/material/button';
import {
  MAT_DIALOG_DATA,
  MatDialogActions,
  MatDialogClose,
  MatDialogContent,
  MatDialogTitle,
} from '@angular/material/dialog';
import type { ConfirmRequest } from './confirm';

export interface ConfirmDialogData {
  readonly request: ConfirmRequest;
  /** The id the message carries: the dialog is described by it (`aria-describedby`). */
  readonly messageId: string;
}

/** The class names `Confirm` gives the dialog as where focus starts. */
export const CONFIRM_CANCEL = 'confirm-dialog__cancel';
export const CONFIRM_GO_AHEAD = 'confirm-dialog__go-ahead';

/**
 * What `Confirm` shows: the question as the heading, what will happen, "Cancel" and the button that goes ahead.
 * It closes with `true` for that button only; "Cancel", Escape and a press outside all leave it undefined.
 */
@Component({
  selector: 'ori-confirm-dialog',
  imports: [MatButton, MatDialogActions, MatDialogClose, MatDialogContent, MatDialogTitle],
  template: `
    <h2 mat-dialog-title class="confirm-dialog__title">{{ data.request.title }}</h2>
    <mat-dialog-content>
      <p class="confirm-dialog__message" [id]="data.messageId">{{ data.request.message }}</p>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button matButton type="button" class="confirm-dialog__cancel" [mat-dialog-close]="false">
        Cancel
      </button>
      <button
        matButton="filled"
        type="button"
        class="confirm-dialog__go-ahead"
        [mat-dialog-close]="true"
      >
        {{ data.request.confirm }}
      </button>
    </mat-dialog-actions>
  `,
  // No `display` for the host: Material gives it `display: contents`, which makes the title, the message and
  // the buttons the dialog's own flex items, so in a short window the message scrolls and the buttons stay.
  styles: `
    // A title may hold a file name, which has no spaces to break at.
    .confirm-dialog__title,
    .confirm-dialog__message {
      overflow-wrap: anywhere;
    }

    .confirm-dialog__message {
      margin: 0;
    }
  `,
})
export class ConfirmDialog {
  protected readonly data = inject<ConfirmDialogData>(MAT_DIALOG_DATA);
}
