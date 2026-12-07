# Icons

The curated Oriel icon set: Material Symbols Outlined, weight 400 (Apache-2.0), copied unchanged from `@material-symbols/svg-400`.

- **Ink:** single-ink black paths with no `fill` attribute. As `<img>` they render black. In the UI, always use `<mat-icon svgIcon="ori:<name>" aria-hidden="true" />`: `provideOriel()` registers the same glyphs with `fill="currentColor"`, so they take the text colour (`mat-sys-on-surface-variant` in bars, `mat-sys-on-surface` in menus).
- **Size:** 24px in buttons and menus, 20px in suggestions, 16–18px inside tabs and status lines.
- **Meaning:** decorative beside words. Icon-only controls need an `aria-label` and a tooltip.
- `star-fill` is the only filled glyph: “saved”. `hourglass_top` replaces the tab spinner under reduced motion. `public` is the favicon fallback.
- To add one, put its Material Symbols name in `source/tools/icons.mjs` and regenerate. Never draw an icon by hand.
