# Tools

Every script runs from the workspace root through `npm run`. All of them are plain Node ES modules.

| Command | Script | What it does |
| --- | --- | --- |
| `npm run theme` | `theme.mjs` | Regenerates the colour theme and re-tunes it for WCAG AAA (below). |
| `npm run check:contrast` | `contrast.mjs` | Checks every text pair at 7:1 and every non-text pair at 3:1 in all four themes. Exits 1 on a shortfall. |
| `npm run icons` | `icons.mjs` | Rebuilds the icon set from Material Symbols Outlined 400: `projects/oriel-ui/src/lib/icons/icon-set.ts`, `design-system/assets/Icons/*.svg` and `design-system/icons-manifest.json`. To add an icon, add its Material Symbols name to `ICONS`. |
| `npm run bundle` | `bundle.mjs` | Builds the previews app and turns it into `dist/design-system/components/bundle.js` and `bundle.css`, the files the design-system artifact loads. Fails if zone.js is in the bundle. |
| `npm run gallery` | `bundle.mjs`, `site.mjs` | Serves every preview on one page with a theme switch, at http://127.0.0.1:4300. |
| `npm run check:a11y` | `bundle.mjs`, `a11y.mjs` | The accessibility gate (below). Exits 1 on any problem. |

## Theme pipeline

`npm run theme` uses the seed colours recorded in `projects/oriel-ui/styles/_theme-colors.scss`. To change the colours, pass new seeds: `npm run theme -- '#2E7D6B' '#B5651D'` (primary, then tertiary).

1. Angular Material's `theme-color` schematic writes `_theme-colors.scss`, high-contrast overrides included.
2. `std.mjs` compiles `mat.theme()` for those palettes and records each colour role, light and dark, in `std.json`.
3. `tune.mjs` moves each text role along its own palette, without adding hues, until it reaches 7:1 on every surface it may sit on, and `outline` to 3:1. It writes `tuned.json`. `gen-scheme.mjs` holds the palette maths, copied from the schematic.
4. `emit-scss.mjs` writes the changed roles to `projects/oriel-ui/styles/_aaa-overrides.scss`.
5. `contrast.mjs` checks the four themes and stops the run on a shortfall.
6. `tokens.mjs` rewrites `design-system/tokens.json`.

With unchanged seeds, every generated file comes out byte for byte the same. After a colour change, run `npm run build:lib` and `npm run check:a11y`.

## Accessibility gate

`a11y.mjs` serves the bundle with `tokens.css` compiled from `design-system/tokens.json` and runs, in Chromium:

- axe-core 4.14 (tags `wcag2a`, `wcag2aa`, `wcag2aaa`, `wcag21a`, `wcag21aa`, `wcag22aa`, `best-practice`) on all 20 previews in light, dark, light-hc and dark-hc: 80 runs.
- axe again with states open: omnibox suggestions, app menu, tab context menu, dialog, snack bar, focused tooltip and form errors, in all four themes: 28 runs.
- The keyboard contracts of the tab strip (one tab stop, arrow keys, Enter, Ctrl+Shift+PageDown, Delete, and ARIA 1.2's rule that a tab list holds only tabs) and of the toolbar.
- Any page error, console error or failed request.

A preview is a fragment of a page, so the page-level rules `page-has-heading-one`, `region` and `landmark-one-main` are skipped. Automated checks find only part of what matters. They don't replace testing with VoiceOver and NVDA.

Install Playwright's Chromium once with `npx playwright install chromium`, or point the gate at an installed browser with `CHROME_PATH=/path/to/chrome npm run check:a11y`.

## Data files

- `cards.json` — the previews, in gallery order.
- `std.json`, `tuned.json` — theme pipeline intermediates (generated).
