# Accessibility

Oriel targets **WCAG 2.2 Level AA as a hard floor** and meets **Level AAA by default wherever it is feasible**. It follows **WAI-ARIA 1.2** strictly. Every rule below is a requirement for anything built with this system.

## What “AAA by default” covers

| WCAG 2.2 criterion | Level | How Oriel meets it |
| --- | --- | --- |
| 1.4.6 Contrast (Enhanced) | AAA | Every text/ground pair is ≥ 7:1 in all four themes on the surface at rest; see each colour token's note. light/dark tune only the text roles (along their own palettes) on top of `mat.theme()`; light-hc/dark-hc are the M3 high-contrast scheme. Muted text (`mat-sys-on-surface-variant`) on a row that takes a state layer changes to `mat-sys-on-surface` for as long as the layer would take it below 7:1: the shortcut hint of a hovered or focused menu item does. |
| 1.4.11 Non-text Contrast | AA | `mat-sys-outline` ≥ 3:1 on every surface; focus rings, rules and progress in `mat-sys-primary` ≥ 7:1. |
| 1.4.1 Use of Colour | A | States carry a shape, rule, icon or word as well as colour (active tab, active suggestion, “Not secure”, errors). |
| 2.5.5 Target Size (Enhanced) | AAA | Density 0: every target ≥ 44 × 44 CSS px (tabs 44px, icon buttons 40px + 48px touch target with `space-1` gaps, toggles 48px, menu items and options 48px). Compact density falls back to 2.5.8 (AA, 24 × 24). |
| 2.4.13 Focus Appearance | AAA | 3px solid `mat-sys-primary` ring on every focusable element (`ori.focus-indicators()` for Material, `outline` for Oriel parts). On the snack bar's inverse surface the ring is `mat-sys-inverse-primary` (`ori.component-overrides()`). |
| 2.4.11 / 2.4.12 Focus Not Obscured | AA / AAA | Overlays open beside their trigger; nothing sticky covers focus in the chrome. |
| 2.4.3 Focus Order | A | Closing the focused tab moves focus to the tab that takes its place, never to `<body>`. Dialogs restore focus to their trigger. |
| 2.1.1 Keyboard, 2.1.3 Keyboard (No Exception) | A / AAA | Everything a pointer can do has a key path: tabs (arrows, Enter, Delete, Control+Shift+PageUp/PageDown, context-menu key), toolbars (arrows), omnibox (arrows, Enter, Escape, Mod+L). |
| 2.1.4 Character Key Shortcuts | A | `oriShortcut` refuses a single-character shortcut that would be active everywhere (dev-mode error). |
| 2.5.7 Dragging Movements | AA | Tab drag has single-pointer and keyboard alternatives: the tab context menu (Move tab left/right) and Control+Shift+PageUp/PageDown. |
| 2.2.1 Timing Adjustable / 2.2.3 No Timing | A / AAA | Snack bars never dismiss themselves (`duration: 0` in `provideOriel()`). Every notice (`OriNotice`) has “Dismiss”, and Escape sends it off. |
| 2.3.3 Animation from Interactions | AAA | `prefers-reduced-motion: reduce` stops Oriel's motion; Material follows the same preference. |
| 3.3.1 / 3.3.3 Error Identification and Suggestion | A / AA | Signal Forms errors appear as text in `mat-error`, wired by `aria-describedby`; messages say how to fix the error; on a failed submit, focus moves to the first invalid field. |
| 3.3.4 / 3.3.6 Error Prevention | AA / AAA | Destructive actions (clearing data) go through a reviewable, cancellable confirmation. |
| 4.1.3 Status Messages | AA | Download completion and form status use `role="status"`, so they are announced without moving focus. The find count is said once it has settled, through the CDK `LiveAnnouncer`. Notices are announced politely by the snack bar's live region and never take focus. |

**Not claimed as AAA:** 1.4.8 Visual Presentation (Oriel does not offer user-chosen text colours in the chrome) and 3.1.5 Reading Level (content of web pages is outside the shell). Nor 1.4.6 for the label of a button or a button toggle while Material's state layer shows on it: under the hover layer (8%) and the focus and pressed layers (12%), pairs that are tuned to just over 7:1 at rest fall as low as 5.4:1, and stay above 4.5:1 (AA). Disabled controls are exempt from contrast rules and are drawn at Material's reduced emphasis.

## WAI-ARIA 1.2 patterns, per part

| Part | Pattern | Notes that matter |
| --- | --- | --- |
| Tab strip | `tablist` / `tab` (Angular Aria `ngTabs`, `ngTabList`, `ngTab`), roving `tabindex`, explicit activation (Enter/Space) | ARIA 1.2: `tab` has **presentational children** and a `tablist` may own only tabs, so close buttons are **siblings outside the tablist**, placed over their tab with CSS anchor positioning. Tab state that is only visual (pinned, loading, playing audio, crashed) is part of the tab's accessible name, which starts with the visible title (2.5.3). `aria-keyshortcuts` lists Delete and Control+Shift+PageUp/PageDown. |
| Navigation and action bars | `toolbar` (Angular Aria `ngToolbar`), one Tab stop, arrow keys inside | Disabled items stay focusable with `aria-disabled="true"` (`MAT_BUTTON_CONFIG.disabledInteractive`). Text fields are never inside a horizontal toolbar: the omnibox sits beside it. |
| Omnibox | editable `combobox` with a `listbox` popup (ARIA 1.2: `role="combobox"` on the `<input>`) | `aria-expanded`, `aria-controls`, `aria-autocomplete="list"`, `aria-activedescendant`; focus never leaves the input. Each option's name is its visible text plus a visually hidden kind (“Bookmark:”). An open tab's option starts “Switch to tab:”; its visible tag with the same words is `aria-hidden`. |
| Bookmark bar | `toolbar`; folders are menu buttons (`aria-haspopup="menu"`) | Only whole bookmarks are shown; the rest are in the menu of “All bookmarks”. The one Tab stop follows its item there, so the bar always has one. |
| Menus (app, tab context) | Material `menu` / `menuitem` | Shortcut hints are `aria-hidden`; the item carries `aria-keyshortcuts` through `oriShortcut` (`oriShortcutScope="none"`). |
| Find bar | `search` landmark; the count is said through the CDK `LiveAnnouncer` | The count is said once it has held still, not at every letter. Enter / Shift+Enter / Escape are announced with `aria-keyshortcuts`. |
| Permission prompt | non-modal `dialog`, `aria-labelledby` + `aria-describedby` | Does not steal focus; Escape dismisses. |
| Clear browsing data | modal `dialog` (MatDialog: `aria-modal`, focus trap, focus restore) | Checkboxes grouped in `<fieldset>` + `<legend>`; the cross-field error uses `role="alert"`. |
| Downloads | `list` / `listitem`; `progressbar` with `aria-label` and `aria-valuetext` | Completion and failure are announced once through `role="status"`, and only by a row that sees the change; progress ticks are not. One primary button per row keeps focus when the state changes. |
| Notice | Material snack bar: a polite live region, then buttons | “Dismiss” is in words, and Escape dismisses. Acting or dismissing gives focus back to where it came from. |
| Appearance picker | `radiogroup` / `radio` (Material button toggle, single selection) | Group named with `aria-label`. |

## Keyboard map

| Where | Keys |
| --- | --- |
| Anywhere | Mod+T new tab · Mod+W close tab · Mod+L or Alt+D focus the omnibox · Mod+F find (Mod = ⌘ on macOS, Ctrl elsewhere) |
| Tab strip | ← → Home End move · Enter/Space activate · Delete close · Ctrl+Shift+PageUp/PageDown move tab · Shift+F10 / context-menu key: tab menu |
| Toolbars | Tab enters and leaves; ← → Home End move between actions |
| Omnibox | type to search · ↓ ↑ through suggestions · Enter go, or switch to the open tab · Escape restore the page address |
| Find bar | Enter next · Shift+Enter previous · Escape close |

## Rules for anything new

1. Start from a Material component or an Angular Aria pattern. Write a new ARIA pattern by hand only if neither has one, and then follow the APG pattern exactly.
2. Never place a focusable element (including one with `tabindex="-1"`, such as `mat-progress-spinner`) inside `tab`, `option`, `menuitem`, `button`, `link` or any other role with presentational children.
3. Every icon-only control has `aria-label` and a tooltip with the same words. Every shortcut is announced with `aria-keyshortcuts` (use `oriShortcut` or `oriToolbarAction`'s `actionShortcut`).
4. Status that changes without focus moving goes in a `role="status"` region that exists before the change.
5. Choose text colours only from the pairs in **Visual foundations → Colour**, and check new pairs in all four themes.
6. Keep every target ≥ 44 × 44 at density 0.
7. Respect `prefers-reduced-motion` and `forced-colors`.

## How this system was verified

axe-core 4.14.1 ran on all 20 previews in all four themes, tagged `wcag2a`, `wcag2aa`, `wcag2aaa`, `wcag21a`, `wcag21aa`, `wcag22aa` and `best-practice` (page-level rules such as `page-has-heading-one` don't apply to a preview fragment): **0 violations**. It also ran with the omnibox popup, app menu, tab context menu, dialog, snack bar, tooltip and form errors open, in all four themes: **0 violations**. Keyboard paths (roving focus, Delete with focus hand-off, tab moves, toolbar arrows, Mod+L) were exercised in Chromium. Automated tools find roughly a third of real problems, so screen-reader passes (NVDA and VoiceOver) remain part of every release.
