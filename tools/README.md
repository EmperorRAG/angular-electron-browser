# Tools

Every script runs from the workspace root, most of them through `npm run`. All of them are plain Node ES modules.

| Command | Script | What it does |
| --- | --- | --- |
| `npm run theme` | `theme.mjs` | Regenerates the colour theme and re-tunes it for WCAG AAA (below). |
| `npm run check:contrast` | `contrast.mjs` | Checks every text pair at 7:1 and every non-text pair at 3:1 in all four themes. Exits 1 on a shortfall. |
| `npm run icons` | `icons.mjs` | Rebuilds the icon set from Material Symbols Outlined 400: `projects/oriel-ui/src/lib/icons/icon-set.ts`, `design-system/assets/Icons/*.svg` and `design-system/icons-manifest.json`. To add an icon, add its Material Symbols name to `ICONS`. |
| `npm run app-icon` | `app-icon.mjs` | Draws the application icon's files in `electron/icons/` from `tools/app-icon/oriel.svg` (below). |
| `npm run bundle` | `bundle.mjs` | Builds the previews app and turns it into `dist/design-system/components/bundle.js` and `bundle.css`, the files the design-system artifact loads. Fails if zone.js is in the bundle. |
| `npm run gallery` | `bundle.mjs`, `site.mjs` | Serves every preview on one page with a theme switch, at http://127.0.0.1:4300. |
| `npm run check:a11y` | `bundle.mjs`, `a11y.mjs` | The accessibility gate (below). Exits 1 on any problem. |
| `npm run check:a11y:browser` | `a11y-browser.mjs`, `a11y-states/*.mjs` | The accessibility gate of the browser's window UI (below). Exits 1 on any problem. |
| `npm run check:rules` | `check-rules.mjs` | The static rules gate (below). Exits 1 on any violation. |
| `npm start` | `dev.mjs` | The browser in development: watch builds of the window UI (`ng build --watch`), and of every bundle of `electron-build.mjs --dev`: the main process, the two preloads, the AI host, the page script, the translation engine's page and the picture reader's page. The app loads the UI from `oriel://chrome/` as a packaged app does, reloads it when it is rebuilt, and restarts when any of those bundles changes. `engine.html`, `reader.html`, Bergamot's two files and ONNX Runtime Web's two are copied into `dist/engines/` once, at the start, the last two held to their pins: a change to either page's HTML needs a new `npm start`. Once the first builds are done it writes the list of licences (`licences.mjs`, below), so the Licences page has one; a list it cannot write is said in one line, and the browser starts all the same. |
| `npm run build:browser` | `check-chunks.mjs` | The window UI's production build into `dist/browser` (`ng build browser`), then the chunk gate (below): the build fails when one of Oriel's own pages is in the code the app starts with. |
| `npm run build:electron` | `electron-build.mjs` | Bundles the main process into `dist/electron/main.js` (Node 24), the window UI's preload into `dist/electron/preload.js`, the AI host into `dist/electron/ai-host.js` (Node 24) and the engine view's preload into `dist/electron/engine-preload.js`, each one CommonJS file with `electron` left out. A preload is built for the browser platform, so an import from Node fails the build: a sandboxed preload may require only `electron`. The AI host's bundle also leaves out `node-llama-cpp`: that library is an ES module with native files beside it, and the host loads it from `node_modules` when it runs. The translation engine's page (`dist/engines/engine.js`) and the page script (`dist/electron/page-script.js`) are each one classic script for a browser, with nothing left out (`electron/tsconfig.engines.json`). The picture reader's page (`dist/engines/reader.js`) is one ES module instead, with `./ort.js` left out: it imports ONNX Runtime's own script from beside it, which runs only as a module. The page script has no source map in a development build either: main runs the file's text, and a line that names a map would be part of it. The script also copies the icon files that a run shows itself into `dist/electron/icons/`, and `electron/engines/engine.html` with Bergamot's script and binary from `vendor/bergamot/`, and `electron/engines/reader.html` with ONNX Runtime Web's script and binary, into `dist/engines/`, which `oriel://engines/` and `oriel://reader/` are served from. ONNX Runtime Web's two files come from its npm package, a development dependency: `ort-files.mjs` pins them (`ORT`, below), and the build stops, before it copies anything, when the package is another version or a file is not the pinned one. `electron-build.spec.mjs` holds the new bundles to these options, and `ort-files.spec.mjs` the pins to the package that is installed. |
| `npm run build` | `licences.mjs` | After the two builds above, the last step: the list of licences, and the copy of Chromium's credits with its pin, in `dist/licences/` (Licences, below). |
| `npm run package` | `package.mjs` | Packages the production build as a desktop app in `release/`, hardens its Electron fuses, checks the result and starts it once (below). Run `npm run build` first. Exits 1 on any failure. |
| `npm run check:package` | `package.mjs` | The same with `--models e2e/fixtures/models`: the package carries the tests' small language model, and its start must say that the model was found and checked (below), as well as that the translation engine and the picture reader started from inside the archive. CI runs this one. |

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
- axe again with states open: omnibox suggestions, a tab among them, the app menu opened with the pointer and with the keyboard, tab context menu, dialog, snack bar, focused tooltip and form errors, in all four themes: 36 runs.
- The keyboard contracts of the tab strip (one tab stop, arrow keys, Enter, Ctrl+Shift+PageDown and Ctrl+Shift+PageUp with the focus staying on the tab that moved, Delete, and ARIA 1.2's rule that a tab list holds only tabs) and of the toolbar: 12 checks.
- Any page error, console error or failed request.

A preview is a fragment of a page, so the page-level rules `page-has-heading-one`, `region` and `landmark-one-main` are skipped. Automated checks find only part of what matters. They don't replace testing with VoiceOver and NVDA.

Install Playwright's Chromium once with `npx playwright install chromium`, or point the gate at an installed browser with `CHROME_PATH=/path/to/chrome npm run check:a11y`.

`a11y-kit.mjs` holds what this gate shares with the browser gate: the Chromium launch, the axe run (the rules to skip are an argument), the page listeners, the open-state runner, the two keyboard contracts and the summary. Two things in it keep open states reliable on a headless Linux runner:

- It parks the pointer outside the page. Headless Chromium on Linux starts every page with the pointer at 0,0, and a tooltip that opens under the pointer closes itself again.
- A state that is not reached is tried once more on a freshly opened page before it is reported as `state not reached`, and the state must still show after axe has run. It is one run however many tries it took. A state that needed the second try is not a problem, but the gate names it on stderr (`1 state(s) needed a second try:`), so that a state which keeps needing one gets looked at.

### Contrast that axe leaves unjudged

axe gives no verdict on a text's contrast when another element lies over it, also one that draws nothing. It reports the text as "incomplete", which fails nothing, and its rule for 7:1 (`color-contrast-enhanced`) passes what it cannot measure. Angular Material lays such boxes over its own text (the ripple of a menu item, the outline of a form field), and an empty layer over the page area once kept every text of Oriel's own pages from being measured. So the kit takes up every text that axe held back (`judge` in `a11y-kit.mjs`; `a11y-kit.spec.mjs` has a small page for each rule):

- Boxes over a text that draw nothing are hidden for a moment, and axe judges the text again. The page is put back as it was. A box is not hidden while it is the background of another text that is judged in the same look, or that text's scroller: the text under it waits for the next look.
- axe orders boxes without the top layer. A box that it takes to lie over a text in an open popover or modal dialog, while the box is under it in truth, is hidden for that text as well.
- A text field without a value is judged by its own colours, with the label that rests in it hidden: they are the colours of what will be typed. Too little contrast there fails the rule (`#name (2.84:1, an empty field)`), where axe only asks for a test with a value entered.
- A text of symbols only (a minus sign) or of one character is judged like any other. axe skips the first and holds back on the second.
- A text under something that does draw is left alone when that is a surface that opens over other things: a bar that is sticky, a fixed surface over the text of another one (a select's panel over its dialog), or one that `surfaces` in the kit names. The previews gate adds the prompt of the BrowserChrome preview, and the gate of the window UI adds `ori-prompt-layer`. Under anything else the text is a problem: `color-contrast: not judged (under div.cover; axe: bgOverlap) — <selector>`. To axe, nothing that is fixed lies over a text of the page: it keeps the two apart, and judges a text under a menu or a dialog as if it were in sight.
- A text that a box clips (`overflow: hidden`) is left alone where the box cuts it off: part of it is out of sight. What a scroller cuts off is owed a verdict from another place of the scroller (below).
- Any other text without a verdict is a problem, with axe's reason: `color-contrast: not judged (axe: pseudoContent) — <selector>`. A pseudo-element with a background behind a text is such a reason, which is why the selected tab's rule is a border.

### Text that a scroller has scrolled away

To axe, whatever lies outside a box that clips is hidden, and it says nothing about it: no failure and no "incomplete". The window UI's `body` is such a box, and Oriel's pages scroll inside it. So axe passed over everything that a page holds below the fold: in the light theme 2,170 of 5,799 texts, in 64 of the 168 states. The kit judges them:

- Every scroller (a box with `overflow` `auto` or `scroll` that holds more than it shows) is taken through its length, both ways where it scrolls both ways, and axe judges the contrast of what each place shows, by the rules above. A stride is what the scroller shows less 96px (less half of it in a scroller under 192px), so that a line which one place cuts off is whole at the next. A scroller inside a scroller is taken through wherever the outer one shows it. Then each is put back where it stood.
- A text that a place leaves alone because of where the scroller stands is owed a verdict from another place: the scroller cuts it off there, a box around the scroller hides it, or a bar that sticks in the scroller lies over it. A text that no stride judges is looked for: it is brought to the middle of what its scrollers show, and then to six more places up and down from there. If none of them judges it, it is a problem: `color-contrast: not judged (no place of its scroller shows it clear; axe: bgOverlap) — <selector>`. The history page is why a text is looked for: in a small window its bar for the ticked visits takes a quarter of the page area, and no stride showed "Clear browsing data" clear of it.
- Only a pass of `color-contrast` counts as a verdict. `color-contrast-enhanced` also passes every text under 4.5:1, which it leaves to the other rule, and every text that it could not measure.
- While a popover or a modal dialog is open, only the scrollers inside the topmost one are moved: what is open may leave when something under it scrolls. What the page holds below the fold is judged in the states without it.
- A rule that axe itself fails in is a problem: `color-contrast: axe failed, and judged nothing by this rule (<axe's message>) — <selector>`. axe reports a rule that throws as "incomplete" with a single node, which fails nothing, and the rule has then judged no element at all. axe 4.14 fails in two ways over a text in a scroller:
  - **The text shows and its scroller does not** (`Cannot read properties of undefined (reading 'getCellFromPoint')`): the scroller lies outside a box that clips, or is hidden while the text is not. The kit keeps such scrollers out of its own looks, and hides no scroller while a text inside it is judged. A page that rests like that is reported.
  - **The scroller shows in part, and its middle lies out of sight, past the last thing that shows around it** (`Element midpoint exceeds the grid bounds`). A scroller inside a scroller stands like that at some places of the outer one. axe keeps what it can see in a grid of cells of 200px, asks that grid what lies at the scroller's middle, and fails when the middle is in none of its cells. This one the kit mends (`teach` in `a11y-kit.mjs`): where axe fails in a rule, its grid learns to answer for such a point with the nearest cell, and axe is asked once more. No point that the grid knew gets another answer. What axe fails in after that is reported.

What it costs: in the window UI's gate, 236 of the 672 state runs have a scroller to take through, at 1,476 places in all. On an Apple silicon Mac that is 83 seconds of the gate's 16 minutes.

What the gates still do not judge:

- Placeholder text. axe has no rule for it. The address field's placeholder is `on-surface-variant`, which `check:contrast` holds to 7:1 on every surface.
- A text under a surface that is fixed or that the gate names, and a text that a clipping box cuts off, in that state. It is judged in the states where it shows.
- What a box that clips holds out of sight until a script moves it. Only scrollers are taken through, and a scroller only the ways it scrolls: `overflow-x: hidden` keeps what it clips.
- A text at every place of its scroller. It is judged at the first place that shows it clear, with the background it has there.
- What a scroller holds, over a text outside that scroller. For what lies over a text, axe looks in the text's own scroller and in the boxes around it, never into another scroller. A scroller with a background of its own is seen there, and the text under it is a problem or lies under a surface. What a scroller without one holds over the text is not seen.
- State layers that Material draws with a ripple element: the hover, focus and pressed layers of buttons. axe does not see them and judges the text on the plain surface. A state layer that is the row's own background is judged, and the tables have a hovered menu item and a pressed tile for that. The hover layer of a tab is a pseudo-element, which axe does not judge through, so no table hovers a tab.
- The label of a button toggle while it has keyboard focus: it lies under Material's focus layer (`.mat-button-toggle-focus-overlay`, named in `surfaces`), and is judged without focus.

## Browser accessibility gate

`a11y-browser.mjs` tests the window UI itself: the mock build of `projects/browser`, served as a plain page and driven through the mock bridge (`globalThis.__orielMock`). `npm run check:a11y:browser` builds the mock and runs every table. By hand:

```sh
npx ng build browser --configuration production,mock   # the build the gate tests
node tools/a11y-browser.mjs                             # every table
node tools/a11y-browser.mjs shell find-band             # only a11y-states/shell.mjs and find-band.mjs
```

It runs, in Chromium:

- A theme check for each of light, dark, light-hc and dark-hc. The app follows the system, so the gate opens each theme with Playwright's media emulation (`prefers-color-scheme`, `prefers-contrast`). The page must see that media, its text and four colour tokens must compute to that theme's values in `design-system/tokens.json`, and no two themes may compute the same colours: 4 checks.
- axe-core, with the tags above, in every state of every table in `a11y-states/`, in all four themes.
- The keyboard contracts of the tab strip and of the toolbar, in the light theme: the same 12 checks as the previews gate. A check the shell cannot pass yet goes in the `PENDING` table in `a11y-browser.mjs` with the reason. It still runs, the gate lists it, and once it passes it must leave the table.
- Any page error, console error or failed request.

It prints `Accessibility (browser): N state runs, M theme checks, K keyboard checks.`, then the problems or `No problems found.`

### How to add a state

A table is a file in `tools/a11y-states/` that exports `STATES`. The gate loads every `.mjs` file in that folder: `shell.mjs`, then `pages.mjs`, then the others by name. So each area has its own file and there is no shared list to edit. One entry is one state. The gate opens the app afresh for every state and theme, runs the entry's steps, waits for its proof and runs axe.

```js
// tools/a11y-states/tab-menu.mjs
/** A web page shows, so this document has no <main> and no <h1>, and the menu is an overlay outside every landmark. */
const OVER_WEB_PAGE = ['landmark-one-main', 'page-has-heading-one', 'region'];

export const STATES = [
  {
    name: 'tab menu open over a web page',
    skip: OVER_WEB_PAGE,
    viewport: { width: 1024, height: 640 },
    steps: async (page, mock) => {
      await mock.invoke('tab:activate', { id: 'mock-2' });
      await page.getByRole('tab', { name: 'radio.example', exact: true }).click({ button: 'right' });
    },
    // The tab's own menu, for the last tab: it cannot move right.
    proof: '.ori-tab-menu[role=menu] >> role=menuitem[name="Move tab right"][disabled]',
  },
];
```

- `name` — shows in every problem's label, after the file name: `tab-menu.mjs · tab menu open over a web page · dark-hc`.
- `steps(page, mock)` — optional. `page` is the Playwright page. `mock` drives the mock main process, and each method returns a promise: `mock.slice(name)` reads a slice, `mock.set(name, value)` replaces one, `mock.patchTab(id, patch)` changes a tab, `mock.emit(channel, payload)` sends the UI an event, `mock.invoke(channel, arg)` makes a request as the UI does, `mock.answerAddFile(answer)` says how the person answers the dialogs of every `ai:add-file` from then on (`{ kind: 'added', name, sizeBytes }`, `{ kind: 'refused', reason }` or, as it starts, `{ kind: 'cancelled' }`; the mock lists an added file being copied), `mock.calls()` lists the requests made so far and `mock.prompts(tabId)` returns ready-made prompts (`permission`, `signIn`, `external`). The mock starts with three tabs: `mock-1` is the New tab page and is active, `mock-2` shows `https://tides.example/za/hout-bay` and `mock-3` shows `http://radio.example/live`. The rest of the seed is in `projects/browser/src/app/mock/mock-seed.ts`. A state in which the main process refuses a request, or answers it otherwise than the mock does, wraps `globalThis.__orielMock.invoke` from the page before the steps make that request: `fail` in `a11y-states/settings.mjs`, `fail` and `answer` in `a11y-states/licences.mjs`.
- `proof` — a selector (CSS, or Playwright's `role=…`) for something that is visible only in this state. It must show within 3 seconds and still show after axe has run.
- `skip` — optional: axe rule ids to skip in this state only. The gate accepts `landmark-one-main` and `page-has-heading-one` (while a web page shows, the page is a native view outside this document) and `region` (an overlay sits outside every landmark). Oriel's own pages and the error, certificate and crashed states skip nothing.
- `viewport` — optional. The default is 1280 × 800.

Every page opens at the moment the mock's sample data is dated from (`SEED_NOW` in the seed, which the mock build shows as `globalThis.__orielSeed.now`) and in UTC. So a list that is headed by day shows the same "Today" and "Yesterday" whenever and wherever the gate runs, and a proof may name them. Only the date stands still: timers run as ever.

Run one table with `node tools/a11y-browser.mjs tab-menu`, or with `npm run check:a11y:browser -- tab-menu` to build the mock first. `npm run format:check` covers the tables, so format a new one: `npx prettier --write tools/a11y-states/tab-menu.mjs`.

## Rules gate

`check-rules.mjs` reads the code without running it and reports what the project's requirements rule out. It prints `path:line  rule-id  message` for each violation, then `Rules: N files checked.` It covers `projects/browser/src`, `contract`, `electron`, `e2e` and `projects/oriel-ui/src`; `vendor/`, which holds Mozilla's files as they were fetched, is outside it, as it is outside the format check. TypeScript is parsed with the TypeScript compiler API. Templates (`.html` files and inline `template:` strings) are scanned as text, comments left out.

| Rule | What it reports |
| --- | --- |
| `no-constructor` | A class with a constructor. Field initialisers and `inject()` do that work. |
| `no-class` | A class under `electron/` or `contract/`. They hold functions and plain data. One file is let off, `electron/ai-host/page-model.ts`: Electron's hook for a language model is a class to extend. `no-constructor` holds there as everywhere. |
| `no-legacy-decorator` | `@Input`, `@Output`, `@ViewChild`, `@ViewChildren`, `@ContentChild`, `@ContentChildren`, `@HostBinding`, `@HostListener`. |
| `no-standalone`, `no-change-detection` | `standalone:` or `changeDetection:` in `@Component`, `@Directive` or `@Pipe` metadata. Both are the defaults. |
| `no-provided-in-root` | In `projects/browser`: `@Injectable({ providedIn: 'root' })`, where `@Service()` belongs. |
| `no-legacy-import` | In `projects/browser`: an import of `CommonModule`, `NgClass`, `NgStyle`, `NgIf`, `NgFor`, `NgForOf`, `NgSwitch`, `FormsModule` or `ReactiveFormsModule`. |
| `no-legacy-template` | `*ngIf`, `*ngFor`, `*ngSwitch`, `ngClass`, `ngStyle` or `ngModel` in a template. |
| `no-any` | The `any` type. |
| `no-zone` | zone.js: an import of it, `provideZoneChangeDetection`, `NgZone`, a mention in `package.json` or `angular.json`, or an installed `node_modules/zone.js`. |
| `contract-imports` | An import from Electron, Angular or Node under `contract/`. |
| `no-zone-in-build`, `no-mock-in-build` | A file in `dist/browser/` that holds zone.js or the mock bridge (`__orielMock`). Checked when the folder exists, so run the gate after `npm run build`. |

Ambient declarations (`declare class …`, `.d.ts` files) describe code that lives elsewhere, so `no-class` and `no-constructor` leave them alone. To check other folders, name them: `node tools/check-rules.mjs projects/oriel-ui/src`.

## Chunk gate

Oriel's own pages (new tab, history, bookmarks, downloads, settings and licences) are drawn inside `@defer`, so the build gives each a file of its own, which is fetched when a tab first shows that page. Angular does not say when that stops being so: take a `@defer` away, or use a page's component in code that is loaded at the start, and the page is part of the first load again, without a warning. `check-chunks.mjs` runs after `ng build browser` in `npm run build:browser`, and fails the build for it.

- **What the app starts with** is every script file that `dist/browser/index.html` loads or preloads, and every file those import or re-export from, however far that goes. `import()` is not followed: it is how a deferred page is fetched. The files are parsed with the TypeScript compiler API, so text that only looks like an import counts for nothing.
- **A page** is where its component is defined (`selectors:[["ori-settings-page"]]` in the built code). The six selectors are in `PAGES` at the top of the script, and a seventh page goes into that list: the script's test (`check-chunks.spec.mjs`, part of `npm run test:node`) fails until the list names exactly what the page host's template defers.
- **It fails when it cannot be sure**: no `index.html`, no script in it or a script written into it, a file that is missing or cannot be parsed, an import that leaves the build, or a page that is defined in no file at all.

It prints `check-chunks: ori-history-page is in main-….js, which the app starts with (index.html → main-….js)` for each problem and exits 1, or `Chunks: 6 pages, none in the 1 file the app starts with.` To check another build, name its folder: `node tools/check-chunks.mjs dist/browser-mock`.

## Licences

`licences.mjs` is the last step of `npm run build`. It writes what the Licences page (`oriel://licences`) shows, from files that are on the disk already: nothing is fetched. The same inputs give the same bytes: no dates, and every list sorted.

`dist/licences/licences.json` has seven groups, in the contract's order (`LICENCE_GROUPS` in `contract/licences.ts`). Each part has an id (`<group>-<n>`), its name, its version (`''` for a font or a model), its licence's name and the licence's text.

| Group | Where its parts and their texts come from |
| --- | --- |
| `oriel` | `package.json` (its `productName`, `version` and `license`) and `LICENSE`. |
| `platform` | Electron: `node_modules/electron/package.json` and the package's `LICENSE`. |
| `ui` | Every package in `dist/browser/3rdpartylicenses.txt`, which the Angular build writes, with the version installed. The tool stops when the file is missing or a package in it cannot be read. |
| `design` | The fonts that `design-system/tokens.json` names under `type.fonts`, each with its `design-system/fonts/OFL-<Family>.txt`, and Material Symbols. |
| `engine` | llama.cpp, `node-llama-cpp`, then every package the engine needs on this system, as `engine-packages.mjs` finds them for packaging, by name. A package installed in two places is one part, and must have one text. All of a package's licence files (`LICENSE`, `license`, `LICENSE.md`, `LICENSE-MIT.txt`, `NOTICE`, `COPYING`, …) go into its text, each under its name when there are several. |
| `model` | The models of the catalogue (`electron/main/ai/catalogue.ts`). |
| `translation` | What is in a package first, what Oriel fetches when asked to last. Bergamot, the translation engine; then the 22 parts its binary and Emscripten's runtime are built from, by name, each with its text from `vendor/bergamot/licences/`; then ONNX Runtime Web, with `tools/notices/onnxruntime.txt` and Microsoft's two texts (`ONNX_RUNTIME`); then "Language files", whose text is `tools/notices/bergamot-language-files.txt` followed by the MPL 2.0; and last each picture reader of the catalogue (`PICTURE_READERS` in `electron/main/translation/pictures/reader-catalogue.ts`), "Picture reader for Japanese" with `tools/notices/picture-reader-ja.txt`. Bergamot's parts are listed in `BERGAMOT` at the top of the script, and `vendor/bergamot/README.md` says where each text came from. |

**Code that the repository keeps is pinned by its files.** `BERGAMOT` pins Mozilla's two files in `vendor/bergamot/` by their size and SHA-256, as `NOTICES` pins a notice to a package's version: a new build of Bergamot stops the build until someone has read what it is built from again, put each part's text into `vendor/bergamot/licences/`, and moved the pins. The build stops too when the folder holds a file that is not pinned (beyond `README.md`, `licences/`, and what Finder or Explorer drops there), when a part has no text or an empty one, and when a text in `licences/` belongs to no part. `.gitattributes` keeps the two files byte for byte in every checkout: a Windows checkout with `core.autocrlf` turned the script into 103,828 bytes with another hash.

**Code that the build copies from a package is pinned by its files as well.** `ORT` in `ort-files.mjs` pins the two files of `onnxruntime-web` that ship, its script (`dist/ort.wasm.bundle.min.mjs`, as `ort.js`) and its binary (`dist/ort-wasm-simd-threaded.wasm`, as `ort.wasm`), by their size and SHA-256, and the package's version. `ONNX_RUNTIME` in `licences.mjs` pins the texts to the same version and to each file's SHA-256: a new version stops the build at the copy, and a new pin in `ORT` stops it at the list, until someone has read the texts against the new files. The package brings no licence file, and the list stops too when it brings one.

`dist/licences/credits.html` is a copy of Electron's `LICENSES.chromium.html`: the credits of Chromium, Node.js and everything else Electron is built from. The copy gets `lang="en"`, and one `<style>` in place of the two `chrome://` style sheets, which load nowhere but in Chrome: it hides the buttons that need Chrome's script, and makes the document readable and no wider than a window of 320 pixels, in the system's colours. Its lines end as Unix ends them on every system: Electron's build for Windows ends them as Windows does. Nothing else changes. The tool checks that each thing it rewrites is there exactly as it expects, and that the copy holds nothing but text, links to the web and that style: an Electron whose file is different stops the build.

`dist/licences/credits.json` is that copy's pin: its size and its SHA-256, as `{"bytes":5598557,"sha256":"…"}`. The main process gives a tab the document only while it is a plain file of that size and with that hash (`electron/main/licences/credits.ts`). It looks anew each time it is asked: when the Licences page asks whether there are credits to offer, and at each press on its button. That takes a few milliseconds. A document that is not the pinned one is not offered, and one line on the error stream says so, without a path. A checkout has the three files together in `dist/licences/`; a package keeps the list and the pin inside its archive and the document beside it (Packaging, below).

**Notices.** `tools/notices/` holds the licence texts that no package brings: llama.cpp's (the library's compiled files carry none), Material Symbols', Gemma 4's, E4B Heretic's (a copy of Gemma 4 E4B that somebody else changed: its notice says what was changed and by whom, then gives the licence), `@reflink/reflink`'s (the package declares MIT and has no licence file; the notice says so, then gives the MIT licence's standard wording), that of Bergamot's language files (they are not in the package, and come under the MPL 2.0 by the word of the README of `mozilla/translations`; `BERGAMOT` names it, not `NOTICES`, and it has no pin of its own), ONNX Runtime Web's three (`onnxruntime.txt`, which says what ships and where the two texts after it come from, Microsoft's `LICENSE` and `ThirdPartyNotices.txt` at the tag `v1.31.1`; `ONNX_RUNTIME` names them, not `NOTICES`), and that of the picture reader for Japanese (`picture-reader-ja.txt`: what each of its four files is and where it comes from, what manga-ocr-base started from and was trained on as its cards and configuration say, and the Apache License 2.0, which the cards declare and do not bring). `NOTICES` at the top of the script pins each to what it was written for: a package's name and version, llama.cpp's tag, a model's id and SHA-256, or a picture reader's language with the id, address and SHA-256 of each of its files, as `PICTURE_READERS` holds them; the notice must name each file's address, which names its repository and commit. An upgrade of one stops the build until someone has read the notice again and moved the pin; so does a notice that is not used, or one for a package that brings a licence file of its own now.

**The build stops** for a part without a licence text, and for a list the main process would not read: the limits are `LICENCE_LIMITS` in `electron/main/licences/licences.ts` and `MAX_LICENCE_TEXT_LENGTH` in the contract, and `licences.spec.mjs` holds the tool to them. Without Electron's binary (`node_modules/electron/dist`, as in CI's job of builds and checks) it writes the list without the credits and their pin, and says so. It ends with one line: `Licences: 149 parts in 7 groups, and Chromium's credits (498 projects).`

The main process reads the list as it would a stranger's file (`electron/main/licences/licences.ts`): a list that is not as the tool writes it is refused whole, and the page then says this copy of Oriel came without one. The tool's tests are `licences.spec.mjs`, in `npm run test:node`, on small workspaces of their own.

## Fixture site

`fixture-server.mjs` is the website the end-to-end tests browse, so that no test touches the network. `playwright.config.ts` starts it at http://127.0.0.1:4310, and `ORIEL_FIXTURE_PORT` moves it. The same site answers at http://localhost:4310, which is a different site to a browser: use the two names for cookies, permissions and third-party frames. To browse it by hand, run `node tools/fixture-server.mjs`.

Every page is a complete document with one `h1`, fictional content and no outside resources. The route table at the top of the file says exactly what each route does.

| Routes | For |
| --- | --- |
| `/hello`, `/second`, `/long`, `/form`, `/links`, `/opener`, `/context` | Navigation, find in page (`/long` has the word `lighthouse` exactly 5 times), forms, new tabs and popups (`/links?auto=1` opens one without a user gesture) and context menus. |
| `/download/report.txt`, `/download/slow.bin`, `/download/no-length.bin` | Downloads: about 2 KiB at once, 256 KiB over about 5 s with a length, and 64 KiB in chunks without one. |
| `/download/install.sh` | A download of a kind that can run programs (a shell script of two lines that only prints a sentence): Oriel asks before it opens one. No test runs it. |
| `/redirect?to=<path>`, `/hop?to=<path>`, `/slow?ms=<n>`, `/status/404`, `/status/500`, `/auth` | Redirects, a page that moves on by itself once it has loaded (a step back passes over it), slow loads, error statuses and HTTP sign-in (`oriel` / `lighthouse`). |
| `/auth-embed`, `/auth-embed?from=own` | A page with a frame behind HTTP sign-in: on the site's other name (another server, which may not ask the person), or on the page's own. The page writes `answered` once the frame has its answer, whichever it is. |
| `/unsteady?id=<id>`, `/unsteady/mend?id=<id>` | A page that fails to load (the connection is cut) until it has been mended for that id, and loads from then on. |
| `/permission`, `/beforeunload`, `/fullscreen`, `/keys`, `/drag`, `/audio`, `/tone`, `/icon` | What a page may ask of a browser: permissions, a question before it is left, full screen, every key, a drag region, sound (three seconds of it, or a quiet tone until it is stopped) and an icon. |
| `/cookies/set`, `/cookies/show`, `/third-party`, `/echo/headers` | Cookies as the first party and as a third party, and the request's headers as JSON. |
| `/tracked-icon?id=<id>`, `/tracked-icon/cookie?id=<id>` | A page whose icon comes from the site's other name and sets a cookie, and the `Cookie` header the request for that icon carried: the browser fetches icons itself, and must send none. |
| `/ai`, `/ai-embed` | The language model through the Prompt API (`LanguageModel`), by buttons: check the model, start a conversation, ask (the answer arrives in chunks, which the page counts), stop, and end the conversation. A field takes a JSON Schema for the answer, and another a number of chunks after which the page stops the answer itself. `/ai-embed` frames `/ai` from the site's other name with `allow="language-model"`: another site inside the page. |
| `/models/info`, `/models/<run>/pinned/<name>`, `/models/<run>/signed/<name>`, `/models/<run>/requests` | A model's download, as Hugging Face serves one: the pinned address answers 302 to a signed address that takes `Range` and expires. The names decide what comes: `model.gguf` (3 MiB of made bytes, which `/models/info` gives the size and hash of), `drop.gguf` (the connection is cut a third of the way through, once), `slow.gguf` (640 KiB a second), `other.gguf` (other bytes: only the hash tells), `tiny.gguf` (the real model of `e2e/fixtures/models/`) and `missing.gguf` (404). `<run>` is an id a test picks, and `/requests` lists that run's requests. |
| `/translate/german`, `/translate/english`, `/translate/undeclared`, `/translate/japanese`, `/translate/strict`, `/translate/slow`, `/translate/reversed`, `/translate/crash` | Page translation, written in the words of the engine that answers by rule (`electron/engines/scripted.ts`), so that what each page says once translated is certain: `Hallo Welt` becomes `hello world`. Declared German with every kind of text that is left as it is (form fields, editable text, code, `translate="no"`, `notranslate` and a hidden block); English; German without `lang`, whose language Oriel cannot tell; Japanese without `lang`, told by its kana; German under `default-src 'none'`; 49 blocks with `langsam`, which makes each of the engine's answers take 1.5 seconds; a sentence whose two links come back in reverse order; and a block whose batch the engine fails. `TRANSLATE` in the file says what each says once translated. |
| `/translate/check`, `/translate/check-marker`, `/translate/check-hang`, `/translate/check-long` | The model's check: two sentences the engine leaves as they are, which main's rules call doubtful (the tests' model corrects one and finds the other right); the same with one that holds `<|`, which the screen refuses before the model sees it; one that tells the tests' model to hang (`/hang`); and twenty, more than a batch holds and more than a page is checked for. |
| `/packs/info`, `/packs/<run>/<id>.zst`, `/packs/<run>/requests` | Language files: six made from a fixed seed (a `.model`, a `.lex` and a `.vocab` for `de-en` and for `ja-en`), no model, served packed with zstd and with `Range`. `/packs/info` gives the size and the SHA-256 of each, packed and unpacked, as a catalogue pins them. `<run>` is an id a test picks: one that starts with `wrong` serves the `.model` files with one byte changed (only the hash tells), and one that starts with `slow` serves every file at 4 KiB a second. A run whose id starts with `refused` answers every request with HTTP 406 and an empty body, as Mozilla's server answers a client it refuses, and one that starts with `mozilla` answers 406 unless the user agent is `Oriel/<version>` alone, as Mozilla's server does, and serves the files to that one. Any other name is a 404, and `/requests` lists that run's requests, each with the user agent it carried, a refused one too. |
| `/pictures/<page>?run=<run>`, `/pictures/img/<name>.png?run=<run>[&corp=same-origin\|cross-origin]`, `/pictures/info`, `/pictures/cookie-set`, `/pictures/requests?run=<run>` | Text in pictures. The pages (`own`, `cross`, `cookie`, `canvas`, `strict`, `markup`, `slow`, `crash`, `many`, `empty`, `guarded`, `shared`, `crowded`, `layout`; `PICTURE_PAGES` says what each is for) are Japanese, but for `canvas`, whose language Oriel cannot tell, and their pictures are PNG files the server draws: white, with a rectangle of a key colour for each line that the reader that answers by rule reads (`DRAWINGS`, which `/pictures/info` gives as JSON). `<run>` goes into every picture's address, so that a test's requests are kept apart, and `/pictures/requests` lists them with the headers each carried. A page loads a picture from the site's other name when it must be fetched again by main; `secret.png` answers 403 unless the request carries the cookie that `/pictures/cookie-set` sets, or a `Referer` of the site. `corp=cross-origin` has a picture sent with `Cross-Origin-Resource-Policy: cross-origin` to every request, and `corp=same-origin` with `same-origin` only to a request that says `Sec-Fetch-Site: cross-site` and `Accept-Encoding: identity`, which is main's fetch, so the page still shows it. `strict` comes under `default-src 'none'; img-src 'self'`. |
| `/readers/info`, `/readers/<run>/<file>`, `/readers/<run>/requests` | A picture reader's four files (`ja.detector.onnx`, `ja.encoder.onnx`, `ja.decoder.onnx`, `ja.vocab.txt`), made from a fixed seed, no model, with `Range`. `/readers/info` gives the size and the SHA-256 of each, as a catalogue pins them. A run whose id starts with `wrong` serves the detector with one byte changed (only the hash tells), and one that starts with `slow` serves every file at 4 KiB a second. Runs whose ids start with `refused` or `mozilla` answer 406 as the language files' runs of those names do. Any other name is a 404, and `/requests` lists that run's requests, each with the user agent it carried, a refused one too. |
| `/bridge`, `/__ready` | The bridge check (a web page must not get `window.oriel`) and Playwright's check that the server is up. |

`/permission` writes `granted`, `denied` or the error's name. Its camera button needs a camera: start the app with `--use-fake-device-for-media-stream`, or it writes an error's name such as `NotFoundError`.

The end-to-end tests start the app with `--disable-audio-output` (`launchApp` in `e2e/support/app.ts`): Chromium then plays into a stream of its own making and still says which tab is audible. A run is silent, and the test of a tab's sound needs no sound device.

### The language model in the tests

No test fetches a model from anywhere but the fixture site, and none waits minutes for one. Four environment variables, which only an unpackaged Oriel reads, set that up (`e2e/support/model.ts`, `e2e/support/ai.ts`):

- `ORIEL_AI_CATALOGUE` names a file with the catalogue of models to offer, in place of the pinned Gemma 4 files: one model or two, at `/models/` addresses of the fixture site.
- `ORIEL_AI_ENGINE=scripted` starts the AI host with an engine that answers by rule (`electron/ai-host/engine-scripted.ts`), so that the tests of who may use the model, and of what a page is told, need no model at all. A host that runs from a package ignores it.
- `ORIEL_AI_PING_MS` is the time between two of the main process's questions to a host at work, whether it is there: a whole number of milliseconds from 50 to the usual 10,000. The main process ends a host after half a minute of silence, and one whose engine gets no further for ten minutes. The tests of that ask for 200 ms, so that they take seconds, and tell the scripted engine to `/hang` or to `/stall`. The variable can only make the watch quicker.
- `ORIEL_AI_LOAD_LIMIT_MS` is the time the main process gives the engine to read a model's file into memory: a whole number of milliseconds from 250 to the usual 600,000, which is ten minutes. Nobody asks a host whether it is there while it does that, so this time alone ends a load that hangs: the host is stopped, and the model is said to have stopped working until the person asks again in Settings. The test of that asks for half a second, and its catalogue keeps the model's file under a name that ends in `never-loads.gguf`, which the scripted engine never comes back from loading (`NEVER_LOADS`). The variable can only make the limit tighter, and it is the main process's own: the host is started without it. A host has three minutes to start its engine and one to let go of a model, and no variable changes those: they have unit tests alone (`electron/main/ai/host-supervisor.spec.ts`).

Oriel takes itself for packaged when Electron says so, and also when it runs from an archive (`isPackaged` in `electron/main/paths.ts`): Electron goes by the program's file name alone, and a copy of the app can be given another.

A fifth variable is for the tests of the Licences page, and again only an unpackaged Oriel reads it. `ORIEL_LICENCES_DIR` names a folder that holds the three files of `dist/licences/`, in place of the build's own (`licenceFilesFor` in `electron/main/paths.ts`). `e2e/specs/licences.spec.ts` copies the build's folder into the test's profile and changes one byte of the credits there: Oriel must then offer none. The packaging check names an empty folder in it at its smoke start: a packaged Oriel that looked there would read no licence at all.

`e2e/specs/ai.spec.ts` uses the scripted engine, `ai-download.spec.ts` the made bytes, and `ai-engine.spec.ts` the real engine with the model of 1.2 MB in `e2e/fixtures/models/` (`NOTICE.txt` there says where it comes from): it is fetched, checked, loaded and asked, and what it writes reaches the page. `ai-choice.spec.ts` offers two models, and the person chooses between them. `ai-add.spec.ts` adds the small model as a file of the person's own: the file lies in a folder of the test's profile, and the test answers the system's file dialog and main's question in the main process, where it also notes what each was to show. `withMarkers` in `electron/testing/gguf.ts` makes a second file of the small model, whose vocabulary and template are ChatML's: two added files are then told apart by what the engine is given. The spec's last test runs the real engine on the file that was added.

### Translation in the tests

No test fetches a language from Mozilla, and only one starts the real engine. Two more variables, which again only an unpackaged Oriel reads, set that up (`e2e/support/translation.ts`):

- `ORIEL_TRANSLATION_CATALOGUE` names a file with the language pairs to offer, in place of Mozilla's pinned files: the fixture site's `/packs/` files, pinned in it by both sizes and both hashes. A catalogue that cannot be read offers no language at all, never the real ones (`electron/main/translation/language-source.ts`).
- `ORIEL_TRANSLATION_ENGINE=scripted` has the engine view start the engine that answers by rule (`electron/engines/scripted.ts`) in place of Bergamot: a table of words, so that what a page says once translated is certain. Three words steer it: `umgekehrt` sends a text's tags back in reverse order, `langsam` makes an answer take 1.5 seconds, and `absturz` fails its batch. A word of no table stays as it is. A packaged Oriel ignores the variable (`electron/main/translation/engine-pin.ts`).

`e2e/specs/translation.spec.ts` drives the toolbar's action, the menu, Settings and the downloads with the scripted engine. Its downloads hold that language files are asked for under Oriel's own name (`Oriel/…`, nothing else), and that a run which answers 406 ends after one request a file, with "The server would not give the files." within five seconds; `pictures.spec.ts` holds that the reader's files are asked for under the name Chrome sends, and the popup's three wordings of its button. Its last test starts the real one: Bergamot starts under the view's policy, stops at the fixture's files, which are no model, and Oriel goes on. `translation-check.spec.ts` has the model check what the scripted engine wrote, with the AI host's scripted engine as well (`ORIEL_AI_ENGINE=scripted`), which corrects `falsch` to `wrong`.

### Text in pictures in the tests

No test fetches a picture reader from Hugging Face, and only one starts ONNX Runtime. One more variable, which again only an unpackaged Oriel reads, sets that up (`e2e/support/pictures.ts`):

- `ORIEL_PICTURE_CATALOGUE` names a file with the picture readers to offer, in place of the pinned files on Hugging Face: the fixture site's `/readers/` files, pinned in it by size and hash. A catalogue that cannot be read offers no reader at all, never the real one (`electron/main/translation/pictures/reader-source.ts`). Under it, and under it alone, main also fetches a picture again from plain `http:` on this computer, where the fixture site is.
- `ORIEL_TRANSLATION_ENGINE=scripted` has the reader view start the reader that answers by rule (`electron/engines/reader-scripted.ts`) as well, in place of ONNX Runtime: each key colour in a picture is one line, red `こんにちは`, green `世界`, blue `猫` and yellow `<b>猫</b>`, which must arrive as text, while cyan makes the answer take 1.5 seconds and magenta fails the picture. Its lines come in the order the real reader gives (`orderRegions`), and the engine that answers by rule makes them "hello", "world" and "cat".

`e2e/specs/pictures.spec.ts` drives the translate popup, the menu, Settings and the downloads with both: pictures of the page's own site, of another site fetched again without cookies or a referrer, one its server keeps to its own origin and one it gives to every origin, one its site gives only with a cookie, one without text, pictures gone through and a press that finds no more, an `<img>` that shows another picture and a canvas drawn anew, a picture the page hides, pictures in a table's cell and in a `<picture>` that its offsets move, boxes moved apart and again when the picture narrows, a canvas, a page under the strictest policy, markup, "Show original", thirty pictures over two presses, a page that changes in the middle of a run, a reader view ended in the middle, a site the reader fails on twice, a site the text's engine stopped for twice, a private window, a window's UI that asks for another window's tab, a file with a wrong byte and a slow download. One test holds the reader view to its rules: its own process and session, sandboxed, under its policy, with no `eval`, `fetch`, worker or permission, no window opened and no navigation taken. The last test starts the real reader: ONNX Runtime starts under the view's policy and runs its self-test, the view says `ready`, stops at the fixture's files, which are no model, and Oriel goes on.

`e2e/specs/hidden-views.spec.ts` (with `e2e/support/hidden-views.ts`) tries what a script in a hidden view's page can send to the network, in the engine view, started by a text translation, and in the reader view, started by a pictures run, with the engine and the reader that answer by rule. Each way runs from main in the view's page, at listeners of its own: a UDP socket, which answers a STUN request, and a TCP server, on `127.0.0.1` at port 0. Where a listener can hear nothing, two witnesses in main stand in: the session's `preconnect` event, and the network service's log, searched for the way's own name under `.localhost`, which Chromium answers itself, so no name server is asked. One test for each view holds every closed way closed: STUN and TURN over UDP, a preconnect hint, `fetch`, a WebSocket, an `EventSource`, a beacon, a picture, a script and WebTransport. The two ways still open, TURN over TCP and the look-up of a name through `<link rel="dns-prefetch">`, are `test.fixme` tests whose bodies hold what will be true once they are closed (`TODO.md`, section 6). A control runs the same scripts in an ordinary tab of the fixture site and must hear each way, so that the views' tests cannot pass for want of traffic.

## Packaging

`npm run build && npm run package` writes `release/Oriel-<platform>-<arch>/` for the platform and architecture it runs on: `Oriel.app` on macOS, `Oriel.exe` on Windows, `Oriel` on Linux. The app is not signed with an identity and not notarised: it is for testing, not for release. On macOS it carries an ad hoc signature.

1. It stages `dist/app/`: `dist/electron/main.js`, `preload.js`, `ai-host.js`, `engine-preload.js` and `page-script.js` (a text that main reads and runs in a page), `dist/browser/`, the translation engine's view and the picture reader's as `engines/` (from `dist/engines/`: `engine.html`, `engine.js`, Mozilla's `bergamot-translator.js` and `bergamot-translator.wasm`, `reader.html`, `reader.js`, and ONNX Runtime Web's `ort.js` and `ort.wasm`) and a generated `package.json`, and on Linux the picture the app gives its windows as their icon (`dist/electron/icons/oriel.png`). `dist/engines/` must hold those eight files and nothing else: one more, such as the source map of a development build, stops the packaging (delete the folder and run `npm run build`). The AI host loads one library, `node-llama-cpp`, so the packages that library needs to run are staged under `node_modules`, as `package-lock.json` names them, with the native build for this system only: Metal on Apple silicon, the processor everywhere else. Each must be a folder of its own in `node_modules` that the lock file says came from the npm registry under a SHA-512: a link, in the lock file or on the disk, or a package from anywhere else stops the packaging. Left out of them: source maps, type declarations, lock files, compiled objects, llama.cpp's sources and the builds for other systems and graphics cards. `tools/notices/llama.cpp.txt` goes in as `licences/llama.cpp.txt`, and the build's list of licences and the pin of Chromium's credits go in beside it, as `licences/licences.json` and `licences/credits.json`. The list's engine must name exactly the packages that are staged, by name and version, or the packaging stops (run `npm run build` again); it stops too when the build had no Electron binary to copy the credits from, and when the pin is not that of `dist/licences/credits.html` as it lies there. A file that Finder or Explorer drops into the folder while it is filled (`.DS_Store`, `Thumbs.db`) is not a staged file: it is not listed, and the packager leaves it out.
2. The run stops if a staged file contains zone.js or the mock bridge (`__orielMock`), is a source map, or is native code that is not the engine's, and if one of Oriel's own files links a source map. It stops too when a bundle or a file of the two views is not staged, when their folder holds one more, and when Mozilla's two files are not the bytes that `BERGAMOT` pins (`tools/licences.mjs`), or ONNX Runtime Web's two the bytes that `ORT` pins (`tools/ort-files.mjs`): the list of licences was written for those, and neither script is a bundle of Oriel's that a build may change. ONNX Runtime's script ends by naming a source map that is not shipped, so it is taken as a vendor's file, held to its pin, and not as one of Oriel's own.
3. `@electron/packager` packs `dist/app/` into `app.asar` with the Electron zip that `npx install-electron` cached. Nothing native can be loaded from inside an archive, so the engine's native files (`node_modules/@node-llama-cpp/*/bins/**`) are kept beside it, in `app.asar.unpacked`, and a list of them with their SHA-256s is written into the archive (`electron/ai-native.json`). The script checks that the archive holds the staged files, byte for byte, and nothing else; that exactly the listed files lie outside it; and that nothing native lies inside it. The files of the translation engine and of the picture reader all stay inside it, where Electron's check of the archive covers them on macOS and Windows: their two binaries are WebAssembly, which main reads and holds to their pins and each view's sandbox runs, not native code. Chromium's credits go beside the archive as well, as `<resources>/licences/credits.html`: under Oriel's fuses a tab loads no file from inside an archive (it ends in `-6 ERR_FILE_NOT_FOUND`), and the fuse that would let it gives `file:` pages privileges that a browser does not give them, so it stays off. The packager also puts Oriel's icon where the system looks for one, and the script reads it back: on macOS the file the bundle names as its icon must be `electron/icons/oriel.icns`, byte for byte; on Windows the program's file must hold the largest picture of `electron/icons/oriel.ico`, which a program keeps as it is; on Linux, where a program has no place for an icon, the archive must hold `electron/icons/oriel.png` as it is in the repository.
4. `@electron/fuses` flips the fuses. Off: `RunAsNode`, `NODE_OPTIONS`, Node's `--inspect` arguments and the extra privileges of `file:`. On: loading the app only from `app.asar`, and validation of the archive's integrity (macOS and Windows; Electron has none on Linux). Cookie encryption stays off until there is a signing identity. The script reads the fuses back, on macOS runs `codesign --verify --deep --strict`, and hashes the native files and the credits once more: signing must not have changed them, and the folder of the credits must hold nothing else.
5. It starts the packaged app with `ORIEL_SMOKE=1` on a throwaway profile and waits for its lines: `oriel:smoke:ok` once the window UI has rendered, `oriel:smoke:ai-ok <device>` once the AI host has loaded the engine's native files (`metal` or `cpu`; `oriel:smoke:ai-failed` otherwise), `oriel:smoke:models <count>` for the models that came with the package, `oriel:smoke:licences <parts>` for the list of licences it read, which must hold as many parts as were staged, and `oriel:smoke:credits-ok` once the app has found Chromium's credits beside the archive to be the pinned document and a tab, opened as the Licences page's button opens one, has loaded them with their title, "Credits" (`oriel:smoke:credits-failed` otherwise, and on stderr why: `oriel:smoke:credits not there` for credits that are missing or not the pinned ones, or what the tab came to, such as `oriel:smoke:credits -6 ERR_FILE_NOT_FOUND`). Then, once the AI host and the licences are done, the app starts the real translation engine once (`electron/main/translation/translation-smoke.ts`), so that nothing else starts beside it. It says `oriel:smoke:translation-ok` when main read the engine's binary inside the archive and found it the pinned one, and a view of its own, opened with the engine's preload, loaded its page and both scripts from there, took `start` with that binary and answered `ready`, all within the protocol's limit for a start, 30 seconds; the view is ended then. Otherwise it says `oriel:smoke:translation-failed <step> <times>`, where the step is Oriel's own word (`binary`, `view`, `slow`, `start`, `refused`, `gone` or `timeout`) and never anything the view said, and the times are those of the steps that ended (`oriel:smoke:translation-failed timeout binary 12 view 640`), so that the line alone says where the start stopped and what it took until then; the script prints what each step means. `view` means that the view's page did not load, and `slow` that it had not loaded within the 30 seconds. On stderr the app says how long each step took, as `oriel:smoke:translation-times binary <ms> view <ms> ready <ms>`, and leaves out a step that did not end. When the view did not open, it also says the error's number and name there, such as `oriel:smoke:translation view -6 ERR_FILE_NOT_FOUND`, or `oriel:smoke:translation view unknown`, and nothing else of the error. The summary gives the view's time and the answer's. It says `oriel:smoke:page-script <bytes>` for the page script as main read it from the archive, whose size must be the staged file's, and `oriel:smoke:page-script-failed` when main could not read it. Once the engine's view has ended, the app starts the picture reader once in the same way (`smokeReader`), so that again nothing starts beside it, and says `oriel:smoke:reader-ok` when main read ONNX Runtime's binary inside the archive and found it the pinned one, and a view in the reader's own session, opened with the engine's preload, loaded its page, its script and ONNX Runtime's from there, took `start` with that binary and answered `ready`, which the reader's page says only once ONNX Runtime has run its self-test model; all within the reader protocol's limit for a start, 60 seconds. Otherwise it says `oriel:smoke:reader-failed <step> <times>` in the engine's words, with `oriel:smoke:reader-times` and `oriel:smoke:reader view <errno> <CODE>` on stderr as for the engine. The summary gives the reader view's time and its answer's as well. All of these are needed on every system. The start names an empty folder in `ORIEL_LICENCES_DIR`, which a packaged Oriel must not read. On Linux the app must also say `oriel:smoke:icon window 512x512`: it read the picture for its windows from inside the archive, whole. On macOS and Windows a packaged Oriel must say nothing of the kind: there the system shows the icon the package carries, and the app puts none of its own in its place. The parts of the start run one after another. The app gives up after three minutes, with `oriel:smoke:timeout` on stderr, and the script ends it after three and a half. When the start fails, the script prints the end of what the app wrote on stdout, then the lines on stderr that begin with `oriel:smoke:`, then the end of the rest of stderr. `npm run package -- --no-smoke` skips the start. On Linux the start needs a display: `xvfb-run -a npm run package`.

Electron's check of the archive does not reach what lies beside it. So a packaged AI host hashes every native file against the list inside the archive before it loads one, and refuses to start the engine when a file is changed, missing, added or a link (`electron/ai-host/native-check.ts`). The main process holds Chromium's credits to the pin inside the archive in the same way before a tab is given them (`electron/main/licences/credits.ts`). The tab then reads the file by its name, a moment later: a file exchanged in that moment is not caught, and what the tab shows then is what any file of the computer is to Oriel, a page without a bridge. On Linux, where Electron checks no archive, the list and the pin are only as good as the archive itself.

**One line of `node-llama-cpp` is patched while staging, on Linux.** Before the library loads its native file there, it tries the file out in a child process, and a child process cannot start once the `RunAsNode` fuse is off: a packaged Oriel would find no engine. The patch skips that trial inside a utility process. `ENGINE_PATCH` at the top of the script pins the file's SHA-256 before and after; the hash before is checked on every system, so an upgrade of the library stops the packaging until someone has looked at the patch again.

**An upgrade of `node-llama-cpp` has one more step, which no gate takes.** The model's check of a translation rests on what was read of Gemma 4 E4B's and E2B's vocabularies against the source of the llama.cpp that `node-llama-cpp` 3.22.4 bundles (`CLAUDE.md`, the check's markers): with special tokens off, the only markers that plain text can come out as are user-defined tokens, which the host's screen refuses, and no longer token of an ordinary kind holds a marker's text. Read the check models' vocabularies again against the new version's source before the upgrade is merged, and read any new check model's before it joins `CHECK_MODEL_IDS`. The note of how they were read is `spikes/d-translation/c0-vocabulary.md`, and its scripts are in `spikes/d-translation/scripts/c0/` (`q1-vocab.mjs`, `q1b-proof.mjs`, `q2-headers.mjs`), in the hand-over folder that `TODO.md` names.

### Models that come with the package

`npm run package -- --models <folder>` makes a package whose language model is ready without a download. The folder holds the `.gguf` files and a `models.json` that lists them:

```json
[
  {
    "id": "stories-260k",
    "name": "Stories 260K",
    "publisher": "Andrej Karpathy",
    "licence": "MIT License",
    "file": "stories260K.gguf",
    "minMemoryBytes": 1,
    "format": "plain",
    "contextTokens": 2048,
    "note": "A model of 260 thousand weights that writes short stories for children. It is here for Oriel’s tests."
  }
]
```

- Every field but `note` and `pick` is needed, and no other is taken. `format` says how the model's conversations are written out: `gemma4` for a Gemma 4 model, `chatml` for a model that was taught ChatML's turns, `plain` for a model that was taught no turns of its own. `minMemoryBytes` is the memory a computer must report to be offered the model.
- `note` is a sentence or two that Settings shows with the model: what a person should know of it before they choose it, 400 characters at most. `"pick": "chosen"` leaves a model to the person alone: it is listed, ready without a download, and Oriel never takes it by itself. A model that does not say (or says `"auto"`) is one Oriel may pick.
- The script measures each file's size and SHA-256 and writes the list into the archive (`electron/ai-models.json`). The files go beside the archive, in `<resources>/models/`, with any `LICENSE`, `NOTICE` or `COPYING` file of the folder. Each model also gets a part in the group `model` of the list of licences inside the archive, with the text of those files: a folder without any stops the packaging.
- Only a packaged Oriel reads that list. It offers a computer every listed model it has the memory for, before the models it would have to fetch, and answers with the first of them that it may pick by itself, unless the person chose another. It hashes a file before the engine may read it. A file that is missing or not the listed one is never loaded: Settings says the model stopped working, and nothing is fetched in its place.
- With models, the start in step 5 must also say that the app took every listed model and, where the computer has the memory for one that Oriel may pick by itself, that its file was found and is the listed one: `oriel:smoke:models 1 stories-260k ready`. Then the AI host's engine must have read that file and hold the model in memory: `oriel:smoke:model-ok stories-260k`. The host is a process of its own, and on a Mac it answers to the system for itself, so main's finding the file does not say that the host can read it. Together they prove the file's way into the app and into the engine, not that the engine answers with the model: `e2e/specs/ai-engine.spec.ts` runs one.
- Shipping a model is distributing it. Its licence says what has to go with it.

A package that carries E4B Heretic takes a folder with igorls's file (the catalogue in `electron/main/ai/catalogue.ts` has its address, its size and its SHA-256), a copy of `tools/notices/gemma-heretic.txt` named `NOTICE.txt`, and this list. The id is the catalogue's, so Settings lists the model once, as the one that came with Oriel:

```json
[
  {
    "id": "gemma-4-e4b-heretic",
    "name": "E4B Heretic",
    "publisher": "igorls",
    "licence": "Apache License 2.0",
    "file": "gemma-4-E4B-it-qat-q4_0-unquantized-heretic-Q4_0.gguf",
    "minMemoryBytes": 13958643712,
    "format": "gemma4",
    "contextTokens": 8192,
    "pick": "chosen",
    "note": "A changed copy of Google’s Gemma 4 E4B. The tool Heretic took out its refusals, so it answers what the original declines. Made by igorls, not by Google or by Oriel."
  }
]
```

With `"pick": "chosen"` the model is there for the person to choose. Without that line, it is what such a package's Oriel answers every allowed site with, on a computer with the memory for it, unasked.

The bundle id is `io.github.emperorrag.oriel`. The Windows company name is a placeholder at the top of the script. The icon is the one `npm run app-icon` drew (Application icon, below). On macOS the packager looks first for an icon made with Apple's Icon Composer and warns when there is none; Oriel has none, and the script does not pass that one warning on.

## Application icon

`npm run app-icon` draws Oriel's icon from one SVG, `tools/app-icon/oriel.svg`, and writes the files in `electron/icons/`. They are committed and never edited by hand: change the SVG, run the script, and commit both.

| File | For | What it holds |
| --- | --- | --- |
| `oriel.icns` | macOS: the package's icon | 16, 32, 128, 256 and 512 points, each for a screen of one pixel a point and of two. The two smallest pictures are packed ARGB, as `iconutil` writes them, the others PNG files. |
| `oriel.ico` | Windows: the program's icon, and the windows of an unpackaged run | 16, 20, 24, 32, 40, 48, 64, 128 and 256 pixels. The largest is a PNG file, the others bitmaps. |
| `oriel.png` | Linux: the icon the app gives each window | 512 pixels. |
| `oriel-mac.png` | macOS: the Dock's icon for an unpackaged run | 512 pixels. |
| `source.json` | The spec | The SVG's SHA-256, as it was when the files were drawn. |

- **The SVG is the tile alone, edge to edge.** macOS wants an icon inside a margin, with a shadow of its own (Apple's grid: the tile takes 824 of 1024 pixels), so the two files for macOS are drawn that way, the tile on whole pixels at every size. Windows and Linux draw an icon as it comes: there the tile fills the picture.
- **Every size is drawn from the SVG itself** by Playwright's Chromium, never scaled from another. Up to 40 pixels the mark has one light in its bay where it has three above: the SVG says so itself, with a media query on the picture's width.
- **Which run shows which file** is one rule, `electron/main/windows/app-icon.ts`: a packaged Oriel on macOS and Windows shows none itself, because the system takes the icon from the package.
- **No gate draws the files again**: another version of Chromium may set a pixel at an edge differently, so the same SVG can give other bytes. `tools/app-icon.spec.mjs` (in `npm test`) holds the files to their formats and sizes instead, and to the SVG by its hash: an SVG that was changed and not drawn again fails.
- Checked once by hand, on macOS 26: `iconutil -c iconset` takes the `.icns` apart into the ten pictures that went in. The colours of the two packed ones are kept multiplied by their alpha, which is how macOS reads them.

## Data files

- `cards.json` — the previews, in gallery order.
- `std.json`, `tuned.json` — theme pipeline intermediates (generated).
