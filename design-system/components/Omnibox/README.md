# Omnibox

The address and search field. It is an editable WAI-ARIA 1.2 combobox with a listbox of suggestions, a site-security chip, the readable URL at rest, and the full URL (all selected) while editing.

## You provide

| Input / output | Type | Notes |
| --- | --- | --- |
| `url` | `string` | committed page URL; edits reset when it changes (`linkedSignal`) |
| `[(query)]` | `string` | what the person typed. Derive `suggestions` from it |
| `suggestions` | `readonly OriSuggestion[]` | `kind`: search, history, bookmark or url. **The first is the default match for Enter.** |
| `security` | `'secure' \| 'insecure' \| 'local' \| 'internal'` | insecure shows an icon plus the words “Not secure” |
| `placeholder` `label` | `string` | |
| `(navigate)` | `string` | URL or search text to go to |
| `(siteInfo)` | `void` | the chip was activated |
| `focus()` | method | Mod+L and Alt+D already call it |

```ts
protected readonly query = signal('');
protected readonly suggestions = computed(() => rank(this.query(), this.history())); // pure, no subscriptions
```

```html
<ori-omnibox [url]="tab().url" [security]="tab().security" [suggestions]="suggestions()" [(query)]="query" (navigate)="go($event)" />
```

## Accessibility

- `role="combobox"` is on the `<input>` (the ARIA 1.2 pattern), with `aria-expanded`, `aria-controls`, `aria-autocomplete="list"` and `aria-activedescendant`. Focus never leaves the input (Angular Aria `ngCombobox` + `ngListbox`, `focusMode="activedescendant"`, `selectionMode="follow"`).
- Each suggestion is named by its visible text plus a visually hidden kind, “Bookmark: Signals guide…”, so the name contains the label (WCAG 2.5.3).
- The active suggestion shows a 4px `mat-sys-primary` bar as well as the `mat-sys-secondary-container` fill.

## Electron note

The suggestion popup is DOM in the renderer. If page content is a native view layered above the renderer, it will cover the popup. Render the popup where it can overlap the page.
