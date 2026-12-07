# TabStrip

The row of browser tabs. It is data-driven: you pass `tabs` and `selected`, and it emits intent (`closeTab`, `moveTab`, …). It never changes tab state itself.

## Use it when

You render the shell's open tabs. One per window.

## You provide

| Input / output | Type | Notes |
| --- | --- | --- |
| `tabs` (required) | `readonly OriTabData[]` | id, title, url, favicon, loading, audible, muted, pinned, crashed |
| `[(selected)]` | `string \| undefined` | active tab id (`model()`) |
| `label` | `string` | tablist name, default “Open tabs” |
| `shortcuts` | `boolean` | listen for Mod+T / Mod+W here (default `true`) |
| `dragRegion` | `boolean` | frameless window: empty strip space drags the window |
| `(closeTab)` `(newTab)` `(moveTab)` `(togglePinned)` `(toggleMuted)` `(duplicateTab)` | id / `OriTabMove` | apply them to your state |

```html
<ori-tab-strip
  [tabs]="tabs()"
  [(selected)]="activeTabId"
  (closeTab)="tabsStore.close($event)"
  (moveTab)="tabsStore.move($event)"
  (newTab)="tabsStore.open()"
/>
```

## Accessibility

- The strip uses the WAI-ARIA 1.2 tabs pattern through Angular Aria (`ngTabs` / `ngTabList` / `ngTab`), with roving focus and explicit activation by Enter or Space.
- **Close buttons are outside the tablist.** In ARIA 1.2 a `tab` has presentational children and a tablist may own only tabs. The buttons are siblings, anchored over their tab with CSS anchor positioning. They are out of the Tab order (`tabIndex = -1`) but available to pointer, voice control and screen-reader browse mode.
- Keyboard users close a tab with Delete (or Mod+W, or the context menu). Focus moves to the tab that takes its place.
- The tab's accessible name is the visible title, then the states that are otherwise only visual: “Tide times, Hout Bay, loading”.
- Drag reordering has single-pointer and keyboard alternatives (WCAG 2.5.7): the context menu's “Move tab left/right” and Control+Shift+PageUp/PageDown.
- Loading uses a decorative CSS ring, not `mat-progress-spinner`, whose `tabindex="-1"` would nest a focusable element in the tab. Under reduced motion the ring becomes a static hourglass.

## Don't

- Don't put buttons, links or anything focusable inside a tab.
- Don't signal the active tab by colour alone. Keep the 3px `mat-sys-primary` rule.
