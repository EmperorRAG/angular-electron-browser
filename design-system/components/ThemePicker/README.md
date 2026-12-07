# ThemePicker

Light / Dark / System. It is a custom **Signal Forms control** (`FormValueControl<OriColorScheme>`) built on Material's single-select button toggle.

```html
<ori-theme-picker [formField]="settingsForm.appearance" />
<!-- or, outside a form -->
<ori-theme-picker [(value)]="appearance" />
```

## You provide

| Input / output | Type | Notes |
| --- | --- | --- |
| `value` | `model<OriColorScheme>` | `'light' \| 'dark' \| 'system'`, kept in sync by `[formField]` |
| `disabled` | `boolean` | set automatically by the bound field |
| `label` | `string` | radiogroup name, default “Appearance” |
| `(touch)` | `void` | emitted on focus-out; marks the field touched |

## Why it's the model for custom controls

It implements only what the `FormField` directive needs: a `value` model, plus `disabled` and `touch` from `FormUiControl`. There is no ControlValueAccessor, no `forwardRef` and no `NG_VALUE_ACCESSOR`.

## Accessibility

A `radiogroup` of `radio`s with an icon plus a word each. The selected option is shown by fill and state, never by icon alone. It is 48px tall (density-0 override for button toggles).
