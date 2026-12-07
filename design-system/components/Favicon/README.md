# Favicon

`img[oriFavicon]` shows a site's icon next to its title. It is decorative (`alt=""`) and falls back to a globe when the URL is missing or broken.

```html
<img [oriFavicon]="tab.favicon" />
```

## Behaviour

- It sets `alt=""`, 16 × 16, `decoding="async"`, `referrerpolicy="no-referrer"` and `draggable="false"`. The title text beside it carries the name (WCAG 1.1.1).
- On `error`, it swaps to the Material Symbols globe in `mat-sys-outline`'s light tone, which reads on both light and dark chrome.
- The broken state is a `linkedSignal` of the URL, so a new URL gets a fresh attempt.
- `NgOptimizedImage` isn't used: favicons are tiny, dynamic, often `data:` URLs, and never above the fold.

## Don't

Don't use a favicon as the only content of a control, and don't recolour site icons.
