# ToolbarAction

`oriToolbarAction` turns an icon button into a complete toolbar action by composing two standalone directives with `hostDirectives`: Angular Aria's `ToolbarWidget` (roving focus) and Material's `MatTooltip`.

```html
<div ngToolbar aria-label="Navigation">
  <button matIconButton oriToolbarAction="Back" actionShortcut="Alt+ArrowLeft" [disabled]="!canGoBack()" (click)="back()">
    <mat-icon svgIcon="ori:arrow_back" aria-hidden="true" />
  </button>
</div>
```

## API

| Input | Notes |
| --- | --- |
| `oriToolbarAction` (required) | accessible name **and** tooltip text: one string, so they never drift |
| `actionShortcut` | announce a shortcut handled elsewhere (`aria-keyshortcuts`) |
| `tooltipPosition` | re-exposed `matTooltipPosition` |
| `disabled` | re-exposed from `ToolbarWidget`. With `matIconButton` it stays focusable (`aria-disabled`) |

## The composition

```ts
@Directive({
  selector: '[oriToolbarAction]',
  hostDirectives: [
    { directive: ToolbarWidget, inputs: ['disabled'] },
    { directive: MatTooltip, inputs: ['matTooltip: oriToolbarAction', 'matTooltipPosition: tooltipPosition'] },
  ],
  host: { '[attr.aria-label]': 'label()', '[attr.aria-keyshortcuts]': 'ariaKeyshortcuts()' },
})
export class OriToolbarAction {
  readonly label = input.required<string>({ alias: 'oriToolbarAction' });
  readonly actionShortcut = input('');
}
```

It must sit inside an `ngToolbar`.
