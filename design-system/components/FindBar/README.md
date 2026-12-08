# FindBar

Find in page. A labelled search field with a match count and previous, next and close buttons. It is a Signal Forms control.

## You provide

| Input / output | Type | Notes |
| --- | --- | --- |
| `[formField]` | `FieldTree<string>` | the search text. The bar implements `FormValueControl<string>`: the form owns the model, and the bar emits `touch` on blur. `[(value)]` works too |
| `activeMatch` `totalMatches` | `number` | from the page (in Electron, `found-in-page`) |
| `searching` | `false \| 'query' \| 'page'` | why the counts are not the answer yet: the words have just changed (`query`), or the tab went to another page (`page`). Default `false` |
| `autoFocus` | `boolean` | focus the field on first render (default `true`) |
| `(valueChange)` | `string` | the person changed the text. A value the form writes is not reported |
| `(next)` `(previous)` `(closed)` | `void` | |
| `focus()` | method | re-focus and select the field. `focusBoundControl()` calls it |
| `step('next' \| 'previous')` | method | a step for a shortcut of your own (Find next, Find previous): emits `(next)` or `(previous)`, and the count that follows is said. It does not wait for a match to be known, as Enter and the buttons do |

```ts
protected readonly findText = signal('');
protected readonly findForm = form(this.findText);
```

```html
@if (findOpen()) {
  <ori-find-bar [formField]="findForm" [activeMatch]="found().active" [totalMatches]="found().total"
                [searching]="found().searching" (valueChange)="search($event)"
                (next)="find(1)" (previous)="find(-1)" (closed)="findOpen.set(false)" />
}
```

Bind `(valueChange)` beside `[formField]` to search as the person types. Read the text from `$event`: the form's model may not have it yet.

Have your own Find next and Find previous shortcuts call `step()`, and do the stepping in `(next)` and `(previous)` alone. A step the bar has not heard of only changes `activeMatch` from outside, and the bar says nothing for it.

## The count

- Once `searching` is `false`, the count is the answer: “3 of 12”, or “No matches”.
- While `searching` is `query`, the last answer stays on show, so the count does not blink at every letter.
- While `searching` is `page`, nothing is known about the page and nothing shows.
- An empty field shows no count, and keeps none for the next word.

## Accessibility

- The host is a `search` landmark named “Find in page”.
- The count is for the eye. It is said once, through the CDK `LiveAnnouncer`, when it has held still for 700 ms after the person typed or stepped (WCAG 4.1.3). Typing a word says one result, not one per letter, and a value the form writes says nothing.
- A step made through `step()` is said like one made with Enter, and “No matches” is said once more to someone whose shortcut asked again.
- Enter, Shift+Enter and Escape work while the field has focus and are announced with `aria-keyshortcuts`. Each button's tooltip is its accessible name. The field is Material density -3, which is 44px tall and still the AAA target.
