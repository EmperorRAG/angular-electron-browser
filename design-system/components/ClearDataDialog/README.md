# ClearDataDialog

“Clear browsing data”: the reviewable, cancellable confirmation for an action that cannot be undone. It is a Signal Form inside a Material dialog.

```ts
private readonly dialog = inject(MatDialog);
this.dialog.open<OriClearDataDialog, void, OriClearDataRequest>(OriClearDataDialog, { maxHeight: 'calc(100vh - 32px)' })
  .afterClosed()
  .subscribe((request) => request && browsingData.clear(request));
```

It closes with an `OriClearDataRequest` (`range`, `history`, `cookies`, `cache`, `downloads`) on confirm and `undefined` on cancel.

Give it a `maxHeight` no taller than the window. The title, content and actions are Material's dialog column: the host and the form draw no box of their own (`display: contents`). So in a short window only the content scrolls, and the buttons stay in sight.

## How the form is built

- The model is one `signal<OriClearDataRequest>`, and the form is `form(model, schema, { submission })`.
- A **root-level `validate()`** requires at least one kind of data. Its message appears under the checkboxes with `role="alert"`, and “Clear data” stays disabled (still focusable) until it is fixed.
- `mat-select` and `mat-checkbox` are bound with `[formField]`, and `<form [formRoot]>` submits through `submission.action`, which closes the dialog.
- “Time range” has `oriOpensToChoose`: an arrow key on the closed list opens it, and does not choose the next range.

## Accessibility

- It is a modal dialog: MatDialog provides `aria-modal`, the focus trap and focus restore. The title `mat-dialog-title` labels it.
- The checkboxes are grouped by `<fieldset>` and `<legend>`.
- The destructive button names the action (“Clear data”, never “OK”), and the warning that this can't be undone sits beside it.
