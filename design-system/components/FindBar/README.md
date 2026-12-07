# FindBar

Find in page. A labelled search field with a live match count and previous, next and close buttons.

## You provide

| Input / output | Type | Notes |
| --- | --- | --- |
| `[(query)]` | `string` | |
| `activeMatch` `totalMatches` | `number` | from the page (in Electron, `found-in-page`) |
| `autoFocus` | `boolean` | focus the field on first render (default `true`) |
| `(next)` `(previous)` `(closed)` | `void` | |
| `focus()` | method | re-focus and select the field |

```html
@if (findOpen()) {
  <ori-find-bar [(query)]="findQuery" [activeMatch]="found().active" [totalMatches]="found().total"
                (next)="find(1)" (previous)="find(-1)" (closed)="findOpen.set(false)" />
}
```

## Accessibility

- The host is a `search` landmark named “Find in page”. The count (“3 of 12”, “No matches”) is a `role="status"` region, announced without moving focus (WCAG 4.1.3).
- Enter, Shift+Enter and Escape work while the field has focus and are announced with `aria-keyshortcuts`. The field is Material density -3, which is 44px tall and still the AAA target.
