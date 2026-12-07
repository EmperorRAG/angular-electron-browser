import { inject, Service } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import {
  CONFIRM_CANCEL,
  CONFIRM_GO_AHEAD,
  ConfirmDialog,
  type ConfirmDialogData,
} from './confirm-dialog';

export interface ConfirmRequest {
  /** The question, as the dialog's heading: "Remove this folder?" */
  readonly title: string;
  /** What will happen, in a sentence or two. */
  readonly message: string;
  /** The button that goes ahead, named for what it does: "Remove", "Open". The other button is "Cancel". */
  readonly confirm: string;
  /** Going ahead cannot be undone. */
  readonly destructive?: boolean;
}

let nextId = 0;

/**
 * Asks the person to confirm something before it happens, in a small modal dialog (a WAI-ARIA `alertdialog`,
 * labelled by the question and described by the message). Resolves `true` only when they chose to go ahead:
 * "Cancel", Escape and a press outside the dialog all resolve `false`.
 */
@Service()
export class Confirm {
  private readonly dialog = inject(MatDialog);

  ask(request: ConfirmRequest): Promise<boolean> {
    const messageId = `ori-confirm-message-${nextId++}`;
    const dialog = this.dialog.open<ConfirmDialog, ConfirmDialogData, boolean>(ConfirmDialog, {
      role: 'alertdialog',
      // Nothing in this dialog opens an overlay of its own, which is the one thing `aria-modal` gets in the
      // way of; so it says what it is, as the pattern asks.
      ariaModal: true,
      ariaDescribedBy: messageId,
      // Focus starts on the safe answer when going ahead cannot be undone: Enter held a moment too long, or
      // pressed for something else, then cancels.
      autoFocus: `.${request.destructive ? CONFIRM_CANCEL : CONFIRM_GO_AHEAD}`,
      width: '400px',
      // A long message in a short window scrolls inside the dialog instead of running off the window.
      maxHeight: 'calc(100vh - 32px)',
      data: { request, messageId },
    });
    return new Promise((resolve) => {
      dialog.afterClosed().subscribe((goAhead) => resolve(goAhead === true));
    });
  }
}
