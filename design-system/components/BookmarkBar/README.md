# BookmarkBar

Saved sites under the toolbar, as one WAI-ARIA toolbar. Bookmarks are text buttons with their favicon. Folders open a Material menu.

## You provide

| Input / output | Type | Notes |
| --- | --- | --- |
| `bookmarks` (required) | `readonly OriBookmark[]` | an item with `children` is a folder |
| `label` | `string` | default “Bookmarks” |
| `(openBookmark)` | `OriBookmark` | never emitted for folders |

```html
<ori-bookmark-bar [bookmarks]="bookmarks()" (openBookmark)="go($event.url!)" />
```

## Accessibility

- One Tab stop, with ← → between items. Folders are menu buttons (`aria-haspopup="menu"`) and open with Enter, Space or ↓.
- Each bookmark's tooltip shows its readable URL and adds it to the accessible description.
- Titles end in an ellipsis at 160px. The tooltip and the menu show the full title.
