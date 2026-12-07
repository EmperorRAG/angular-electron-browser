# Shortcut

`oriShortcut` is a standalone directive that binds keyboard shortcuts and announces them through `aria-keyshortcuts` (WAI-ARIA 1.2).

```html
<button matButton [oriShortcut]="'Mod+K'" #s="oriShortcut" (oriShortcutTriggered)="openSearch()" (click)="openSearch()">
  Quick search <kbd aria-hidden="true">{{ s.label() }}</kbd>
</button>
```

## API

| Input / output | Notes |
| --- | --- |
| `oriShortcut` | space-separated combos: `'Mod+L Alt+D'`. `Mod` is ⌘ on macOS and Ctrl elsewhere. Keys use `KeyboardEvent.key` names. |
| `oriShortcutScope` | `'global'` (default, document-wide), `'element'` (only while focus is inside), or `'none'` (announce only) |
| `(oriShortcutTriggered)` | `KeyboardEvent` (default already prevented) |
| `label()` | the first combo formatted for this platform: `Ctrl+K`, `⌘K` |

Format a combo anywhere with the `oriKeys` pipe: `{{ 'Mod+Shift+T' | oriKeys }}`.

## Rules

- **WCAG 2.1.4:** a single-character shortcut (no Ctrl/Alt/Meta) must use `oriShortcutScope="element"`. In dev mode the directive throws otherwise.
- Register each global shortcut once. Everywhere else it appears (menus, tooltips), use `oriShortcutScope="none"` so it is announced, not handled twice.
