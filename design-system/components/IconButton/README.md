# IconButton

Material's `matIconButton` for icon-only actions. Each one has an `aria-label`, a matching `matTooltip`, and `aria-pressed` when it toggles.

```html
<button matIconButton aria-label="Downloads" matTooltip="Downloads"><mat-icon svgIcon="ori:download" aria-hidden="true" /></button>

<button matIconButton aria-label="Bookmark this tab" [attr.aria-pressed]="saved()" (click)="saved.set(!saved())">
  <mat-icon [svgIcon]="saved() ? 'ori:star-fill' : 'ori:star'" aria-hidden="true" />
</button>
```

## Rules

- The tooltip text equals the `aria-label`, so what people see on hover is what screen readers say.
- In toolbars, use `oriToolbarAction` instead. It sets the label, the tooltip and roving focus in one attribute.
- Use 40px buttons with a 48px touch target, and keep at least `space-1` (4px) between neighbours so each keeps a 44 × 44 target.
