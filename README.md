# Oriel

Oriel is a design system for a desktop web browser built with Electron and Angular. It is Angular Material 22.3 (Material 3) with the CDK and Angular Aria: signals throughout, Signal Forms, standalone directives, zoneless change detection enforced, WCAG 2.2 AAA text contrast and WAI-ARIA 1.2.

Its Claude Design System page shows every component live: https://claude.ai/artifact/2k1uYWCsPq6ePPWDvg2XZN

## Requirements

- **Node.js 24.15+ or 26+.** Angular 22.3 also accepts 22.22.3+. With Homebrew:
  - `brew install node` installs Node 26.
  - `brew install node@24` installs Node 24. It is keg-only, so add `/opt/homebrew/opt/node@24/bin` to your `PATH`.
- **Chromium for the accessibility gate**, once: `npx playwright install chromium`.

## Start

```bash
npm ci
npm run build:lib    # build the oriel-ui library (full AOT, strict templates)
npm run gallery      # every preview, with a theme switch: http://127.0.0.1:4300
npm run check:a11y   # the accessibility gate
```

## Layout

| Path | What it is |
| --- | --- |
| `projects/oriel-ui/` | The library: components, standalone directives, pipes, `provideOriel()` and the Sass theme. |
| `src/` | The preview runtime the design-system page loads (`window.Oriel.mount()`). `npm start` serves it, but it renders nothing by itself; use `npm run gallery`. |
| `design-system/` | The docs (`README.md`, `angular.md`, `accessibility.md`, one README per component), `tokens.json`, fonts and icons, copied from the design-system page. |
| `tools/` | Theme, icon, token, bundle, gallery and accessibility scripts. See `tools/README.md`. |
| `CLAUDE.md`, `.mcp.json` | Instructions for Claude Code, and the Angular CLI's MCP server (both started from `ng generate ai-config --tool=claude-code`). |

## Scripts

| Command | What it does |
| --- | --- |
| `npm run build:lib` | Builds `oriel-ui` into `dist/oriel-ui`. |
| `npm run gallery` | Builds the preview bundle and serves all previews in four themes. |
| `npm run check:a11y` | axe-core on every preview in four themes, again with overlays open, plus keyboard contracts. Exits 1 on any problem. |
| `npm run check:contrast` | Checks every colour pair of the four themes against its WCAG target. |
| `npm run theme` | Regenerates the colour theme from its seed colours and re-tunes it for AAA. |
| `npm run icons` | Rebuilds the icon set from Material Symbols. |
| `npm run bundle` | Builds the bundle files the design-system page loads, into `dist/design-system/components/`. |

## Using Oriel in an app

Follow the setup in `design-system/angular.md`. An app calls `provideOriel()` in its providers, includes `ori.theme()` and the other mixins in its global styles, and self-hosts the fonts from `design-system/fonts/`. Every screen follows the code rules in `design-system/angular.md` and the accessibility rules in `design-system/accessibility.md`.

## The design-system page and this repo

This repo is the source. The page is the published view, and it doesn't update from here by itself. After changing the library or the docs, run `npm run bundle`, then give Claude the rebuilt files in `dist/design-system/` and the changed docs to republish. In the docs, `source/oriel-ui/` means `projects/oriel-ui/`, `source/previews/` means `src/`, `source/tools/` means `tools/` and `fonts/` means `design-system/fonts/`.

## Licences

- Google Sans Flex and Google Sans Code: SIL Open Font License 1.1, in `design-system/fonts/`.
- Material Symbols: Apache License 2.0, in `design-system/assets/Icons/LICENSE-MaterialSymbols.txt`.
