# BookmarkBar

Saved sites under the toolbar, as one WAI-ARIA toolbar. Bookmarks are text buttons with their favicon. Folders open a Material menu. The bar shows only the bookmarks that fit, whole, and puts the rest in one folder at the end, “All bookmarks”.

## You provide

| Input / output | Type | Notes |
| --- | --- | --- |
| `bookmarks` (required) | `readonly OriBookmark[]` | an item with `children` is a folder |
| `label` | `string` | default “Bookmarks” |
| `overflowLabel` | `string` | the folder for what does not fit; default “All bookmarks” |
| `(openBookmark)` | `OriBookmark` | never emitted for folders |

```html
<ori-bookmark-bar [bookmarks]="bookmarks()" (openBookmark)="go($event.url!)" />
```

Give the bar every bookmark. It measures itself: a hidden copy of its items (the ruler, `inert` and never heard) gives each item's natural width, and a `ResizeObserver` measures again when the window or a title changes. What it decides is drawn before the browser paints.

A folder's menu is one flat list. A folder inside a folder lists its bookmarks in its place, named with the folders they came through: “Later / Lighthouse walks”. “All bookmarks” lists what did not fit the same way.

Widths are read through `ORI_DRAWN_WIDTH`, which by default reads the bounding box. In a unit test, where nothing is laid out, provide one that gives widths:

```ts
{ provide: ORI_DRAWN_WIDTH, useValue: (element: Element) => (element.getAttribute('role') === 'toolbar' ? 300 : 100) }
```

## Accessibility

- One Tab stop, with ← → between items. Folders are menu buttons (`aria-haspopup="menu"`) and open with Enter, Space or ↓.
- The Tab stop stays on the item the person was on last. When that item leaves the bar (into “All bookmarks”, or deleted), focus moves to the bar's last item if it had focus; otherwise the stop goes back to the first item. The bar is never left without a Tab stop.
- Each bookmark's tooltip shows its readable URL and adds it to the accessible description.
- Titles end in an ellipsis at 160px. The tooltip and the menu show the full title.
