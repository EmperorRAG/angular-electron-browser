# Oriel

Oriel is a desktop web browser built with Electron (Chromium) and Angular, and the design system its window is made of.

- **The browser.** Electron 45 runs the windows and the pages. The window's own UI (tabs, toolbar, address bar, menus and Oriel's own pages) is an Angular 22.3 app built from the `oriel-ui` library.
- **The design system.** Angular Material 22.3 (Material 3) with the CDK and Angular Aria: signals throughout, Signal Forms, standalone directives, zoneless change detection enforced, WCAG 2.2 AAA text contrast and WAI-ARIA 1.2. Its Claude Design System page shows every component live: https://claude.ai/artifact/2k1uYWCsPq6ePPWDvg2XZN

## Requirements

- **Node.js 24.15+ or 26+.** Angular 22.3 also accepts 22.22.3+. With Homebrew:
  - `brew install node` installs Node 26.
  - `brew install node@24` installs Node 24. It is keg-only, so add `/opt/homebrew/opt/node@24/bin` to your `PATH`.
- **Electron's binary and Chromium for the checks**, once: `npm run setup`. Electron 45 is not downloaded by `npm ci`, and the accessibility gates drive Playwright's Chromium.
- **Nothing to build for the language model.** `npm ci` brings `node-llama-cpp` with llama.cpp already compiled for the system it runs on. The library's install script is switched off (`config.nodeLlamaCppPostinstall` in `package.json`), so nothing is compiled or fetched afterwards.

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
- An address bar that tells an address from a search, with suggestions from history, bookmarks and the window's other open tabs ("Switch to tab"), and a choice of search engines.
- History, bookmarks (a bar, a page and an editor), downloads, and a new tab page of the sites visited most.
- Find in page, zoom, print, full screen, developer tools and a page context menu. A page that takes the whole screen is shown with a notice that names its site and says how to leave, until the next key or pointer press.
- Questions a site may ask: permissions (remembered per site and shown in the site information popup), HTTP sign-in, opening another app, and leaving a page with unsaved changes. A page opened from a file is asked each time and no answer is kept for it: to Chromium every file on the computer is one site.
- Warnings and blocks: certificate errors, pop-ups a page opens by itself, third-party cookies, and a question before a downloaded program is opened.
- "Continue where you left off", clearing browsing data, settings, and light, dark and high-contrast themes that follow the system.
- A language model on the computer, for the sites the person allows. A page uses it through the Prompt API (`LanguageModel`), as it does in Chrome, and a model answers that llama.cpp runs: Gemma 4, unless the person chooses another. It is off until it is switched on in Settings, which lists the models the computer can run. One is downloaded when the person asks for it (Gemma 4 is 5.2 GB, or 3.3 GB on a computer with less memory), and "Add a model file…" takes a model file of the person's own, which Oriel copies into its own folder. Beside Google's own files the list has E4B Heretic: a copy of Gemma 4 E4B that somebody else changed with the tool Heretic, so that it answers what Google's model declines. Settings says so with it, and Oriel never picks it by itself. Each site asks first. What a page sends and what the model writes stay on the computer, in memory only.

Not there yet: signing, notarisation, automatic updates and installers; extensions, sync, profiles, a password manager and autofill. `npm run package` makes an app for testing, not for release.

The language model's limits: text in and text out, through the Prompt API only (Electron answers "unavailable" for the Summarizer, Writer, Rewriter and Proofreader APIs and has no Translator or Language Detector), a conversation of 8,192 tokens, and a computer with at least 8 GB of memory for the models Oriel offers. On a Mac it computes on the graphics processor; on Linux and Windows on the processor, for now.

A model file of the person's own is taken when Oriel knows its kind: one whole GGUF file (version 3) of the Gemma 4, Llama or Qwen 3.5 kind, whose template writes turns as Gemma 4 or as ChatML does, or which has no template at all (what a site sends then reaches it as plain text). It must have been made for conversations of at least 2,048 tokens, and a conversation with it is as long as it was made for, 8,192 tokens at most. Its file may be no larger than six tenths of the computer's memory. Eight such files are kept at most. Oriel never picks one by itself, and removing one deletes Oriel's copy, never the person's file.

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
- **Oriel's own pages** (new tab, history, bookmarks, downloads, settings, licences) and the error, crashed and certificate states are drawn by the window UI in the page area. Such a tab still has a hidden native view, so Back and Forward use Chromium's own history across Oriel pages and web pages.
- **The language model has a process of its own, the AI host** (`electron/ai-host/`). It is the utility process that Electron's hook for the Prompt API takes, and the only process that touches a model. A page reaches it through Chromium's own pipe, so a page still gets no bridge. The host asks the main process before it answers, and the main process decides for every call: the feature is on, the file of the model in use is the checked one, the caller is the tab's own site, and the person has allowed that site. A page opened from a file on the computer is not offered the model: to Chromium every such file is one site.
- **llama.cpp runs there outside Chromium's sandbox, over text that pages send** (through `node-llama-cpp`, the only native code and the only `node_modules` in a package). So the host holds every size to a limit before the model sees it, hands page text to the model as plain text and loads no model whose own tokenizer makes a turn marker of such text when it is tried, logs nothing and has no stream to print on, and starts with a few named environment variables. The main process treats what the host says as hostile, hears whose text the engine reads next before the engine reads it, and ends a host that, while it works for a site, stops answering or whose engine gets no further for ten minutes. What a host does for no site has a time to be done in as well: three minutes to start its engine, ten for the engine to read a model's file into memory, one to let go of a model. Only three kinds of model are loaded: one whose SHA-256 is pinned in the app, one listed inside the package, and a file the person added, pinned to the SHA-256 of Oriel's copy of it. The main process looks at a model's file again each time the engine is about to read it. A file the person adds is a stranger's: the main process reads its header by rules of its own, with a limit on every count, before it asks the person whether to add it, and never runs the file's template.
- **On disk**, under the app's data folder in `oriel/`: JSON documents written atomically with a backup, and `history.sqlite` through Node's own SQLite. `models/` holds the language models' files, Oriel's copies of the files the person added among them, and `ai.json` says what was checked of each and which were added. Conversations with the model are never written. A private window writes nothing.

`CLAUDE.md` holds the rules this code keeps and where each kind of change goes.

## Layout

| Path | What it is |
| --- | --- |
| `electron/main/` | The main process: windows and views, tabs, sessions and the address policy, commands and menus, downloads, permissions, history, bookmarks, settings, session restore, and its side of the language model (`ai/`): who may use it, the models with their downloads and the files the person added, and its host. |
| `electron/ai-host/` | The AI host: the utility process that runs the language model. |
| `electron/preload/` | The window UI's preload: one file that exposes the bridge. |
| `electron/icons/` | The application icon's files, drawn by `npm run app-icon` from `tools/app-icon/oriel.svg` and never edited by hand. |
| `contract/` | What both sides share: channels, state, commands, guards and pure logic. No Electron, Angular or Node in it. |
| `projects/browser/` | The window UI: an Angular app made of `oriel-ui` components. Its `tsconfig.json` is for editors only: it gives every file a project, so the Angular and TypeScript language services work in a file opened first. No build, test or gate reads it. |
| `projects/oriel-ui/` | The design-system library: components, standalone directives, pipes, `provideOriel()` and the Sass theme. |
| `e2e/` | End-to-end tests: Playwright drives the real app against a local fixture site. `e2e/fixtures/models/` holds a model of 1.2 MB, so that the real engine is tested without a download. |
| `src/` | The preview runtime the design-system page loads (`window.Oriel.mount()`). `npm run start:preview` serves it, but it renders nothing by itself; use `npm run gallery`. |
| `design-system/` | The docs (`README.md`, `angular.md`, `accessibility.md`, one README per component), `tokens.json`, fonts and icons, copied from the design-system page. |
| `tools/` | Build, development, packaging, theme, icon, gallery and accessibility scripts, and the fixture site. See `tools/README.md`. |
| `.github/workflows/ci.yml` | The gate on what is merged into `main`. |
| `CLAUDE.md`, `.mcp.json` | Instructions for Claude Code, and the Angular CLI's MCP server. |

## Scripts

| Command | What it does |
| --- | --- |
| `npm run setup` | Once after `npm ci`: Electron's binary, and Playwright's Chromium for the accessibility gates. |
| `npm start` | The browser in development: watch builds of the UI, the main process, the preload and the AI host. |
| `npm run start:ui` | The window UI alone at http://localhost:4200, against the mock bridge. |
| `npm run build` | The production build: the UI into `dist/browser`; the main process, the preload and the AI host into `dist/electron`; last, the list of licences, and a copy of Chromium's credits with its pin, into `dist/licences` (`tools/licences.mjs`). It fails when one of Oriel's own pages is in the code the window UI starts with, and when a part has no licence text. |
| `npm run build:browser`, `npm run build:electron` | The two halves of `npm run build`, one at a time: the window UI with its chunk gate, and the bundles of the main process, the preload and the AI host. |
| `npm run package` | Packages that build as an unsigned app in `release/` with the model engine's library, hardens its Electron fuses and starts it once. `npm run package -- --models <folder>` ships language models inside it. |
| `npm run check:package` | The same, with the tests' small model shipped inside: the packaged engine must start, and the model must be found and checked. CI runs this one. |
| `npm run check` | Every gate below, in order. |
| `npm run format:check`, `npm run format` | Prettier on the browser's code: the check, and the rewrite. |
| `npm run build:lib` | Builds `oriel-ui` into `dist/oriel-ui` (full AOT, strict templates). |
| `npm run check:contrast` | Checks every colour pair of the four themes against its WCAG target. |
| `npm run check:a11y` | axe-core on every design-system preview in four themes, again with overlays open, plus keyboard contracts. A text whose contrast axe leaves unjudged is judged again or fails the gate. |
| `npm run typecheck` | TypeScript on the contract, the main process, the preload, the AI host and the Node-side specs. |
| `npm run check:rules` | Fails on what the project rules out: constructors, legacy decorators and directives, `any`, zone.js. |
| `npm test` | Unit tests: the contract, the main process, the AI host, the build's chunk gate and licences tool, the icon tool with the icon files, and the accessibility kit, which needs Playwright's Chromium (Vitest), the window UI and the library (`ng test`). |
| `npm run test:node`, `npm run test:ui`, `npm run test:lib` | The three parts of `npm test`, one at a time: Vitest on what runs in Node, `ng test browser`, and `ng test oriel-ui`. |
| `npm run check:a11y:browser` | axe-core on the window UI in four themes: the shell, every open state and every Oriel page down to its end, plus keyboard contracts. |
| `npm run e2e` | End-to-end tests of the real app. Run `npm run build` first. |
| `npm run gallery` | Builds the preview bundle and serves all previews in four themes. |
| `npm run theme`, `npm run icons` | Regenerate the colour theme and the icon set. |
| `npm run app-icon` | Draws the application icon's files in `electron/icons/` from `tools/app-icon/oriel.svg`. Run it after changing the SVG, and commit what it writes. |
| `npm run bundle` | Builds the bundle files the design-system page loads, into `dist/design-system/components/`. |
| `npm run start:preview`, `npm run build:preview`, `npm run watch` | The previews app in `src/` by itself: served, built into `dist/oriel`, and rebuilt on every change. It renders nothing by itself; `npm run gallery` and `npm run bundle` are what use it. |

The end-to-end tests need a display. The ones that depend on which window has the keyboard also need a screen that is not locked: on your own machine they skip when the system gives the app no keyboard focus, and on CI they always run. A test that drives the window UI also fails if the UI breaks its Trusted Types policy. `tools/README.md` describes each gate.

## Merging

CI runs for pull requests into `main` and for nothing else: a push to a branch starts no run. Test a branch with the scripts above. The ruleset `main` on GitHub makes CI the gate: it requires a pull request and the checks "Build, checks and unit tests", "End to end (ubuntu-24.04)", "End to end (macos-26)" and "End to end (windows-2025)". The workflow names each system by its version and never by `-latest`: a check is required by its name, and a version that moved would move the name with it.

## Using Oriel's design system in an app

Follow the setup in `design-system/angular.md`. An app calls `provideOriel()` in its providers, includes `ori.theme()` and the other mixins in its global styles, and self-hosts the fonts from `design-system/fonts/`. Every screen follows the code rules in `design-system/angular.md` and the accessibility rules in `design-system/accessibility.md`.

## The design-system page and this repo

This repo is the source. The page is the published view, and it doesn't update from here by itself. After changing the library or the docs, run `npm run bundle`, then give Claude the rebuilt files in `dist/design-system/` and the changed docs to republish. In the docs, `source/oriel-ui/` means `projects/oriel-ui/`, `source/previews/` means `src/`, `source/tools/` means `tools/` and `fonts/` means `design-system/fonts/`.

## Licences

- Oriel's own code, and its icon: the MIT licence, in `LICENSE`. Copyright (c) 2026 EmperorRAG.
- Google Sans Flex and Google Sans Code: SIL Open Font License 1.1, in `design-system/fonts/`.
- Material Symbols: Apache License 2.0, in `design-system/assets/Icons/LICENSE-MaterialSymbols.txt`, and in `tools/notices/material-symbols.txt` for the Licences page.
- `node-llama-cpp` and llama.cpp, which run the language model: MIT. The library's compiled files carry no licence text of llama.cpp, so `tools/notices/llama.cpp.txt` holds it, with those of the code llama.cpp compiles in, and every package carries that file.
- Gemma 4: Apache License 2.0, by Google. The person downloads it from Google's repository on Hugging Face. It is not in this repository, and not in a package unless one is made with `--models`. `tools/notices/gemma.txt` holds its licence for the Licences page.
- E4B Heretic: Apache License 2.0, by igorls. It is Gemma 4 E4B with its weights changed, and neither Google's work nor Oriel's. The person downloads it from igorls's repository on Hugging Face, and only when they choose it. `tools/notices/gemma-heretic.txt` says what was changed and by whom, then gives the licence, for the Licences page. Its pin says which bytes Oriel loads, not what they answer: nobody but its maker stands behind changed weights.
- The tests' model, `e2e/fixtures/models/stories260K.gguf`: its weights are published under the MIT licence. `NOTICE.txt` beside it says where each part comes from.

Oriel shows all of it on its Licences page, `oriel://licences` (Settings, About Oriel, Licences): Oriel, Electron, every package built into the window UI, the fonts and icons, the language model's engine with every package it needs, and the language models, each with its version, its licence and the licence's text. The build writes that list from the files on the disk (`tools/licences.mjs`, the last step of `npm run build`), and stops when a part has no licence text; `tools/notices/` holds the texts that no package brings. Chromium, Node.js and the rest of what Electron is built from are in Chromium's own credits, which the build copies from Electron and the page opens in a tab of its own. The build pins the copy's size and SHA-256, and Oriel opens no other document: a package keeps the credits beside its archive and the pin inside it.
