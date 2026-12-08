# AutoSelect

`input[oriAutoSelect]` selects the whole value when the field gains focus, by keyboard or by the first click. The omnibox uses it, so typing immediately replaces the address.

```html
<input oriAutoSelect [value]="url()" />
```

The first mouse-up after focus is swallowed so it doesn't collapse the selection. Later clicks place the caret normally.

The text is selected at once, so a key pressed straight away replaces it. A value swapped in on focus (readable URL to full URL) is selected again after that render (`afterNextRender`). That second selection is dropped when the person presses a key or types first, or when focus leaves the field: it never selects text that was just typed, and it never takes focus back.
