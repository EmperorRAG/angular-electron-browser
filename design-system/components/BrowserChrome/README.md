# BrowserChrome

The whole Oriel shell assembled from its parts: tab strip, navigation toolbar with the omnibox and the browser actions, bookmark bar, a find bar and a permission prompt over the page area.

Use it as the reference layout. It is a composition, not a component you import. Copy the template from `source/previews/demos/chrome-demos.ts` (`BrowserChromeDemo`) and replace the demo signals with your shell state.

## Layout rules

- Stack the parts in this order: `ori-tab-strip` (on `mat-sys-surface-container`), then `ori-nav-toolbar` (on `mat-sys-surface`), then `ori-bookmark-bar`, then the page area (on `mat-sys-surface-container-lowest`).
- Put the omnibox in the toolbar's default slot, and the browser actions in an `ngToolbar` marked `oriToolbarEnd`.
- Float the find bar at the page's top end and permission prompts under the omnibox's start. Both stay inside the page area.
- Turn off the tab strip's own shortcuts (`[shortcuts]="false"`) when the shell registers Mod+T and Mod+W itself, for example as Electron menu accelerators.

## Accessibility

- Name the page area: `role="region" aria-label="Page content"`.
- Use F6 (shell-defined) to move between the strip, toolbar, bookmarks and page, so keyboard users can skip whole bars.
