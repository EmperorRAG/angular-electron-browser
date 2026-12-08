# SettingsForm

The reference pattern for every Oriel form: Signal Forms with Angular Material fields, a reusable schema, conditional fields, server-style submission and focus on the first error.

The full source is in `source/previews/demos/settings-form.ts`. The essentials:

```ts
export const settingsSchema = schema<BrowserSettings>((path) => {
  required(path.homepage, { message: 'Enter a homepage address.' });
  validate(path.homepage, ({ value }) => isWebAddress(value()) ? undefined : { kind: 'webAddress', message: 'Use a full address that starts with https://' });
  debounce(path.homepage, 'blur');
  hidden(path.customSearchUrl, { when: ({ valueOf }) => valueOf(path.searchEngine) !== 'custom' });
  required(path.customSearchUrl, { message: 'Enter the search address.' });
  pattern(path.customSearchUrl, /%s/, { message: 'Put %s where the search words go.' });
});

protected readonly settings = signal<BrowserSettings>(defaults);
protected readonly settingsForm = form(this.settings, settingsSchema, {
  submission: {
    action: async (field) => { await save(field().value()); return undefined; },
    onInvalid: (field) => field().errorSummary()[0]?.fieldTree().focusBoundControl(),
  },
});
```

## Rules

- One model signal, one schema, and `[formField]` on every control: native inputs, `matInput`, `mat-select`, `mat-checkbox`, `mat-slide-toggle` and custom `FormValueControl`s such as `ori-theme-picker`.
- Use `<form [formRoot]>` with `submission.action`. Never write a `(submit)` handler that reads values by hand.
- Errors go in `<mat-error>{{ field().errors()[0]?.message }}</mat-error>`. Material shows it when the field is touched and invalid, and links it with `aria-describedby`.
- Hidden fields are wrapped in `@if (!field().hidden())` and drop out of validation.
- Give a `mat-select` the `oriOpensToChoose` directive. Left to itself, a closed `mat-select` takes each arrow key, Home, End and letter as a choice. With it, those keys open the list with the current value marked, and only Enter, Space, Tab or a click chooses (the WAI-ARIA select-only combobox).
- On an invalid submit, say so in a `role="status"` line and move focus to the first invalid field.
- Reset with `form().reset(defaults)`, which restores the value and the touched and dirty state together.
- Fields use the outline appearance (`provideOriel()` default). The filled container would put text on `surface-variant`.
