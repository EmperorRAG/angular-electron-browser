# Button

Angular Material's M3 buttons, used as they are: `matButton="filled"`, `"tonal"`, `"outlined"`, `"elevated"` or text (no value).

```html
<button matButton="filled" type="submit">Save settings</button>
<button matButton="tonal" type="button">Open downloads</button>
<button matButton="outlined" type="button">Block</button>
<button matButton type="button">Cancel</button>
```

## Choosing

- Use **filled** (`mat-sys-primary`) for the one action a view exists for: save, confirm, clear data. Use at most one per view.
- Use **tonal** (`mat-sys-secondary-container`) for secondary actions that still deserve weight. Use **outlined** for equal-weight choices (Block / Allow). Use **text** for Cancel and low-emphasis actions.
- Use **elevated** only over imagery. The chrome has none.

## Accessibility

- Labels are verbs in sentence case. Always set `type`.
- Disabled buttons stay focusable and announce `aria-disabled="true"` (`provideOriel()` sets `MAT_BUTTON_CONFIG.disabledInteractive`), so tooltips and focus order survive. Guard the handler or the submit yourself.
- 40px tall with a 48px touch target at density 0 (WCAG 2.5.5).
