# ClearDataDialog

“Clear browsing data”: the reviewable, cancellable confirmation for an action that cannot be undone. It is a Signal Form inside a Material dialog.

```ts
private readonly dialog = inject(MatDialog);
this.dialog.open<OriClearDataDialog, void, OriClearDataRequest>(OriClearDataDialog)
  .afterClosed()
  .subscribe((request) => request && browsingData.clear(request));
```

It closes with an `OriClearDataRequest` (`range`, `history`, `cookies`, `cache`, `downloads`) on confirm and `undefined` on cancel.

## How the form is built

- The model is one `signal<OriClearDataRequest>`, and the form is `form(model, schema, { submission })`.
- A **root-level `validate()`** requires at least one kind of data. Its message appears under the checkboxes with `role="alert"`, and “Clear data” stays disabled (still focusable) until it is fixed.
- `mat-select` and `mat-checkbox` are bound with `[formField]`, and `<form [formRoot]>` submits through `submission.action`, which closes the dialog.

## Accessibility

- It is a modal dialog: MatDialog provides `aria-modal`, the focus trap and focus restore. The title `mat-dialog-title` labels it.
- The checkboxes are grouped by `<fieldset>` and `<legend>`.
- The destructive button names the action (“Clear data”, never “OK”), and the warning that this can't be undone sits beside it.
