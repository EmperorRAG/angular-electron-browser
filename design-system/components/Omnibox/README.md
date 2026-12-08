# Omnibox

The address and search field. It is an editable WAI-ARIA 1.2 combobox with a listbox of suggestions, a site-security chip, the readable URL at rest, and the full URL (all selected) while editing. It is a Signal Forms control.

## You provide

| Input / output | Type | Notes |
| --- | --- | --- |
| `url` | `string` | committed page URL. A new one always shows in the field, and edits are dropped |
| `[formField]` | `FieldTree<string>` | what the person typed: the edit buffer, empty while they are not editing. The omnibox implements `FormValueControl<string>`: the form owns the model, and the omnibox emits `touch` on blur. A value the form writes shows in the field, or the address when it is empty. `[(value)]` works too |
| `suggestions` | `readonly OriSuggestion[]` | `kind`: search, history, bookmark, url or tab. Each `id` is unique in the list. **The first is the default match for Enter.** |
| `security` | `'secure' \| 'insecure' \| 'local' \| 'internal'` | insecure shows an icon plus the words “Not secure” |
| `siteInfoExpanded` | `boolean` | the site-information popup is open: `aria-expanded` on its button |
| `shortcut` | `string` | the keys that focus the field, in `oriShortcut`'s grammar (default `Mod+L Alt+D`). Announced with `aria-keyshortcuts` |
| `shortcuts` | `boolean` | listen for `shortcut` here (default `true`). Turn off when the shell already handles the keys |
| `placeholder` `label` | `string` | |
| `(valueChange)` | `string` | the person changed the text. A value the form writes is not reported |
| `(navigate)` | `string` | URL or search text to go to |
| `(switchTab)` | `string` | the `tabId` of a chosen `tab` suggestion. Show that tab; load nothing |
| `(siteInfo)` | `void` | the chip was activated |
| `siteInfoButton` | `Signal<HTMLElement \| undefined>` | the chip, for the popup to hang from. A new one is drawn when the connection changes kind |
| `focus()` | method | `shortcut` already calls it, and so does `focusBoundControl()` |

```ts
protected readonly query = linkedSignal({ source: () => this.tab().url, computation: () => '' }); // empty on navigation
protected readonly addressForm = form(this.query);
protected readonly suggestions = computed(() => rank(this.query(), this.history())); // pure, no subscriptions
```

```html
<ori-omnibox [url]="tab().url" [security]="tab().security" [suggestions]="suggestions()" [formField]="addressForm"
             [siteInfoExpanded]="siteInfoOpen()" (navigate)="go($event)" (switchTab)="activate($event)"
             (siteInfo)="siteInfoOpen.set(!siteInfoOpen())" />
```

## Open tabs

A suggestion of kind `tab` is another tab of the window, already open on that page. Its row shows a “Switch to tab” tag after the address. Choosing it emits `switchTab` with the tab's id and never `navigate`. The list closes, and the field shows its own page's address again.

Options carry the suggestion's `id` as their value. So a page and the tab open on it can both be listed, and they stay apart. Never offer the active tab: it is the page the field belongs to.

## Accessibility

- `role="combobox"` is on the `<input>` (the ARIA 1.2 pattern), with `aria-expanded`, `aria-controls`, `aria-autocomplete="list"` and `aria-activedescendant`. Focus never leaves the input (Angular Aria `ngCombobox` + `ngListbox`, `focusMode="activedescendant"`, `selectionMode="follow"`).
- Each suggestion is named by its visible text plus a visually hidden kind, “Bookmark: Signals guide…”, so the name contains the label (WCAG 2.5.3).
- A tab row's name starts “Switch to tab:”. Its visible tag says the same words, and is `aria-hidden`, so they are read once.
- The active suggestion shows a 4px `mat-sys-primary` bar as well as the `mat-sys-secondary-container` fill.
- The chip says what it opens: `aria-haspopup="dialog"`, and `aria-expanded` from `siteInfoExpanded`.
- On macOS, Option+D types a character in every field. Give the keys of the platform to `shortcut` (Electron: the command table's), and turn `shortcuts` off when the shell's menu already handles them.

## Electron note

The suggestion popup is DOM in the renderer. If page content is a native view layered above the renderer, it will cover the popup. Render the popup where it can overlap the page.
