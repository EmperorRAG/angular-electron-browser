import { Service } from '@angular/core';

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

/**
 * Asks the person to confirm something before it happens, in a dialog. Resolves `true` only when they chose to
 * go ahead. The dialog is not built yet: until it is, every question is answered yes.
 */
@Service()
export class Confirm {
  ask(_request: ConfirmRequest): Promise<boolean> {
    return Promise.resolve(true);
  }
}
