# Oriel

Oriel is a desktop web browser built with Electron (Chromium) and Angular, and the design system its window is made of.

- **The browser.** Electron 45 runs the windows and the pages. The window's own UI (tabs, toolbar, address bar, menus and Oriel's own pages) is an Angular 22.3 app built from the `oriel-ui` library.
- **The design system.** Angular Material 22.3 (Material 3) with the CDK and Angular Aria: signals throughout, Signal Forms, standalone directives, zoneless change detection enforced, WCAG 2.2 AAA text contrast and WAI-ARIA 1.2. Its Claude Design System page shows every component live: https://claude.ai/artifact/2k1uYWCsPq6ePPWDvg2XZN

## Requirements

- **Node.js 24.15+ or 26+.** Angular 22.3 also accepts 22.22.3+. With Homebrew:
  - `brew install node` installs Node 26.
  - `brew install node@24` installs Node 24. It is keg-only, so add `/opt/homebrew/opt/node@24/bin` to your `PATH`.
- **Electron's binary and Chromium for the checks**, once: `npm run setup`. Electron 45 is not downloaded by `npm ci`, and the accessibility gates drive Playwright's Chromium.

## Start

```bash
npm ci
npm run setup        # once: Electron's binary, and Chromium for the accessibility gates
npm start            # the browser, rebuilt and reloaded as you edit
```

Other ways in:

```bash
npm run start:ui     # only the window UI, in a browser tab, with a stand-in for the main process
npm run gallery      # every design-system preview, with a theme switch: http://127.0.0.1:4300
npm run build && npm run package   # an unsigned app in release/, for testing
```

## What the browser does

- Tabs: open, close, reorder, pin, mute, duplicate and reopen; several windows; private windows that keep nothing.
- An address bar that tells an address from a search, with suggestions from history, bookmarks and open tabs, and a choice of search engines.
- History, bookmarks (a bar, a page and an editor), downloads, and a new tab page of the sites visited most.
- Find in page, zoom, print, full screen, developer tools and a page context menu.
- Questions a site may ask: permissions (remembered per site and shown in the site information popup), HTTP sign-in, opening another app, and leaving a page with unsaved changes.
- Warnings and blocks: certificate errors, pop-ups a page opens by itself, third-party cookies, and a question before a downloaded program is opened.
- "Continue where you left off", clearing browsing data, settings, and light, dark and high-contrast themes that follow the system.

Not there yet: signing, notarisation, automatic updates and installers; extensions, sync, profiles, a password manager and autofill. `npm run package` makes an app for testing, not for release.

## How it is built

```
BaseWindow                         one per browser window
 └─ contentView
     ├─ UI view     oriel://chrome/   the Angular app: full window, transparent, sandboxed, with the bridge
     └─ tab views   one per tab       the web pages: sandboxed, no preload, only the active one shows
```

- **The main process owns every piece of state** (`electron/main/`): windows, tabs, navigation, history, bookmarks, downloads, permissions, settings and the saved session. It is made of functions (`createX(deps)`). The modules that hold the rules never import Electron, so they are tested without it.
- **The window UI renders snapshots and sends intents** (`projects/browser/`). It keeps each slice of state in a signal store. It also runs in a plain browser tab against a mock bridge, which is how `npm run start:ui`, the unit tests and the accessibility gate use it.
- **The contract is shared** (`contract/`, imported as `@oriel/contract`): the channels, the state shapes, the one table of commands and shortcuts, and the pure logic both sides need.
- **A web page gets no bridge.** The preload exposes `window.oriel` to the window UI only, each request is checked for where it came from and what it carries, and file paths never cross.
- **The window UI makes no markup from text and fetches nothing.** Its content security policy allows the app's own scripts, styles by nonce and no network, with Trusted Types limited to Angular's own policies. The main process fetches site icons, without cookies.
- **Raise and dock.** The UI view is raised above the page while a menu, popup, question or dialog is open. The find bar and the notices dock in a band, and the page shrinks to make room.
- **Oriel's own pages** (new tab, history, bookmarks, downloads, settings, and the error, crashed and certificate states) are drawn by the window UI in the page area. Such a tab still has a hidden native view, so Back and Forward use Chromium's own history across Oriel pages and web pages.
- **On disk**, under the app's data folder in `oriel/`: JSON documents written atomically with a backup, and `history.sqlite` through Node's own SQLite. A private window writes nothing.

`CLAUDE.md` holds the rules this code keeps and where each kind of change goes.

## Layout

| Path | What it is |
| --- | --- |
| `electron/main/` | The main process: windows and views, tabs, sessions and the address policy, commands and menus, downloads, permissions, history, bookmarks, settings, session restore. |
| `electron/preload/` | The window UI's preload: one file that exposes the bridge. |
| `contract/` | What both sides share: channels, state, commands, guards and pure logic. No Electron, Angular or Node in it. |
| `projects/browser/` | The window UI: an Angular app made of `oriel-ui` components. Its `tsconfig.json` is for editors only: it gives every file a project, so the Angular and TypeScript language services work in a file opened first. No build, test or gate reads it. |
| `projects/oriel-ui/` | The design-system library: components, standalone directives, pipes, `provideOriel()` and the Sass theme. |
| `e2e/` | End-to-end tests: Playwright drives the real app against a local fixture site. |
| `src/` | The preview runtime the design-system page loads (`window.Oriel.mount()`). `npm run start:preview` serves it, but it renders nothing by itself; use `npm run gallery`. |
| `design-system/` | The docs (`README.md`, `angular.md`, `accessibility.md`, one README per component), `tokens.json`, fonts and icons, copied from the design-system page. |
| `tools/` | Build, development, packaging, theme, icon, gallery and accessibility scripts, and the fixture site. See `tools/README.md`. |
| `.github/workflows/ci.yml` | The gate on what is merged into `main`. |
| `CLAUDE.md`, `.mcp.json` | Instructions for Claude Code, and the Angular CLI's MCP server. |

## Scripts

| Command | What it does |
| --- | --- |
| `npm start` | The browser in development: watch builds of the UI, the main process and the preload. |
| `npm run start:ui` | The window UI alone at http://localhost:4200, against the mock bridge. |
| `npm run build` | The production build: the UI into `dist/browser`, the main process and the preload into `dist/electron`. |
| `npm run package` | Packages that build as an unsigned app in `release/`, hardens its Electron fuses and starts it once. |
| `npm run check` | Every gate below, in order. |
| `npm run format:check` | Prettier on the browser's code. |
| `npm run build:lib` | Builds `oriel-ui` into `dist/oriel-ui` (full AOT, strict templates). |
| `npm run check:contrast` | Checks every colour pair of the four themes against its WCAG target. |
| `npm run check:a11y` | axe-core on every design-system preview in four themes, again with overlays open, plus keyboard contracts. |
| `npm run typecheck` | TypeScript on the contract, the main process, the preload and the Node-side specs. |
| `npm run check:rules` | Fails on what the project rules out: constructors, legacy decorators and directives, `any`, zone.js. |
| `npm test` | Unit tests: the contract and the main process (Vitest), the window UI and the library (`ng test`). |
| `npm run check:a11y:browser` | axe-core on the window UI in four themes: the shell, every open state and every Oriel page, plus keyboard contracts. |
| `npm run e2e` | End-to-end tests of the real app. Run `npm run build` first. |
| `npm run gallery` | Builds the preview bundle and serves all previews in four themes. |
| `npm run theme`, `npm run icons` | Regenerate the colour theme and the icon set. |
| `npm run bundle` | Builds the bundle files the design-system page loads, into `dist/design-system/components/`. |

The end-to-end tests need a display. The ones that depend on which window has the keyboard also need a screen that is not locked: on your own machine they skip when the system gives the app no keyboard focus, and on CI they always run. A test that drives the window UI also fails if the UI breaks its Trusted Types policy. `tools/README.md` describes each gate.

## Merging

CI runs for pull requests into `main` and for nothing else: a push to a branch starts no run. Test a branch with the scripts above. For CI to gate a merge, `main` needs a ruleset or branch protection that requires the checks "Build, checks and unit tests", "End to end (ubuntu-24.04)" and "End to end (macos-26)". The Windows job reports and does not gate.

## Using Oriel's design system in an app

Follow the setup in `design-system/angular.md`. An app calls `provideOriel()` in its providers, includes `ori.theme()` and the other mixins in its global styles, and self-hosts the fonts from `design-system/fonts/`. Every screen follows the code rules in `design-system/angular.md` and the accessibility rules in `design-system/accessibility.md`.

## The design-system page and this repo

This repo is the source. The page is the published view, and it doesn't update from here by itself. After changing the library or the docs, run `npm run bundle`, then give Claude the rebuilt files in `dist/design-system/` and the changed docs to republish. In the docs, `source/oriel-ui/` means `projects/oriel-ui/`, `source/previews/` means `src/`, `source/tools/` means `tools/` and `fonts/` means `design-system/fonts/`.

## Licences

- Google Sans Flex and Google Sans Code: SIL Open Font License 1.1, in `design-system/fonts/`.
- Material Symbols: Apache License 2.0, in `design-system/assets/Icons/LICENSE-MaterialSymbols.txt`.
