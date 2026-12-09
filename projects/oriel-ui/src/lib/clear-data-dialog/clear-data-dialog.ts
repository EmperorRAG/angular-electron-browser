import { Component, inject, signal } from '@angular/core';
import { form, FormField, FormRoot, validate } from '@angular/forms/signals';
import { MatButton } from '@angular/material/button';
import { MatCheckbox } from '@angular/material/checkbox';
import { MatOption } from '@angular/material/core';
import { MatDialogActions, MatDialogContent, MatDialogRef, MatDialogTitle } from '@angular/material/dialog';
import { MatFormField, MatLabel } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatSelect } from '@angular/material/select';
import { OriClearDataRange, OriClearDataRequest } from '../models';
import { OriOpensToChoose } from '../select/opens-to-choose';

/**
 * “Clear browsing data” — the confirmation step for an action that cannot be undone (WCAG 3.3.4 / 3.3.6:
 * reviewable, cancellable, nothing deleted until the person confirms). Open it with `MatDialog`; it closes
 * with the `OriClearDataRequest` on confirm and `undefined` on cancel.
 *
 * ```ts
 * dialog.open(OriClearDataDialog).afterClosed().subscribe((request) => request && clear(request));
 * ```
 *
 * The form is a Signal Form: one `signal()` model, a schema with a cross-field rule, `[formField]` on Material
 * controls and `[formRoot]` for submission.
 *
 * The title, content and actions stay in Material's dialog column (the host and the form draw no box), so in a
 * short window the content scrolls between the title and the buttons. Give the dialog a `maxHeight` no taller
 * than the window, such as `calc(100vh - 32px)`, and they stay in sight.
 */
@Component({
  selector: 'ori-clear-data-dialog',
  imports: [
    FormField,
    FormRoot,
    MatDialogTitle,
    MatDialogContent,
    MatDialogActions,
    MatButton,
    MatCheckbox,
    MatFormField,
    MatLabel,
    MatSelect,
    MatOption,
    MatIcon,
    OriOpensToChoose,
  ],
  templateUrl: './clear-data-dialog.html',
  styleUrl: './clear-data-dialog.scss',
})
export class OriClearDataDialog {
  // Present when opened through MatDialog; absent when rendered inline (docs, tests).
  private readonly dialogRef = inject<MatDialogRef<OriClearDataDialog, OriClearDataRequest>>(MatDialogRef, {
    optional: true,
  });

  protected readonly ranges: readonly { value: OriClearDataRange; label: string }[] = [
    { value: 'hour', label: 'Last hour' },
    { value: 'day', label: 'Last 24 hours' },
    { value: 'week', label: 'Last 7 days' },
    { value: 'month', label: 'Last 4 weeks' },
    { value: 'all', label: 'All time' },
  ];

  protected readonly request = signal<OriClearDataRequest>({
    range: 'hour',
    history: true,
    cookies: true,
    cache: true,
    downloads: false,
  });

  protected readonly requestForm = form(
    this.request,
    (path) => {
      validate(path, ({ value }) => {
        const { history, cookies, cache, downloads } = value();
        return history || cookies || cache || downloads
          ? undefined
          : { kind: 'nothingSelected', message: 'Choose at least one kind of data to clear.' };
      });
    },
    {
      submission: {
        action: async (field) => {
          this.dialogRef?.close(field().value());
          return undefined;
        },
      },
    },
  );

  protected cancel(): void {
    this.dialogRef?.close(undefined);
  }
}
