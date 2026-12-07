# AutoSelect

`input[oriAutoSelect]` selects the whole value when the field gains focus, by keyboard or by the first click. The omnibox uses it, so typing immediately replaces the address.

```html
<input oriAutoSelect [value]="url()" />
```

The first mouse-up after focus is swallowed so it doesn't collapse the selection. Later clicks place the caret normally. Selection waits for the next frame, so a value swapped in on focus (readable URL to full URL) is selected too.
