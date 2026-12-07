# Tools

Every script runs from the workspace root, most of them through `npm run`. All of them are plain Node ES modules.

| Command                      | Script                                  | What it does                                                                                                                                                                                                                                                                                                 |
| ---------------------------- | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm run theme`              | `theme.mjs`                             | Regenerates the colour theme and re-tunes it for WCAG AAA (below).                                                                                                                                                                                                                                           |
| `npm run check:contrast`     | `contrast.mjs`                          | Checks every text pair at 7:1 and every non-text pair at 3:1 in all four themes. Exits 1 on a shortfall.                                                                                                                                                                                                     |
| `npm run icons`              | `icons.mjs`                             | Rebuilds the icon set from Material Symbols Outlined 400: `projects/oriel-ui/src/lib/icons/icon-set.ts`, `design-system/assets/Icons/*.svg` and `design-system/icons-manifest.json`. To add an icon, add its Material Symbols name to `ICONS`.                                                               |
| `npm run bundle`             | `bundle.mjs`                            | Builds the previews app and turns it into `dist/design-system/components/bundle.js` and `bundle.css`, the files the design-system artifact loads. Fails if zone.js is in the bundle.                                                                                                                         |
| `npm run gallery`            | `bundle.mjs`, `site.mjs`                | Serves every preview on one page with a theme switch, at http://127.0.0.1:4300.                                                                                                                                                                                                                              |
| `npm run check:a11y`         | `bundle.mjs`, `a11y.mjs`                | The accessibility gate (below). Exits 1 on any problem.                                                                                                                                                                                                                                                      |
| `npm run check:a11y:browser` | `a11y-browser.mjs`, `a11y-states/*.mjs` | The accessibility gate of the browser's window UI (below). Exits 1 on any problem.                                                                                                                                                                                                                           |
| `npm run check:rules`        | `check-rules.mjs`                       | The static rules gate (below). Exits 1 on any violation.                                                                                                                                                                                                                                                     |
| `npm start`                  | `dev.mjs`                               | The browser in development: watch builds of the window UI (`ng build --watch`), the main process and the preload (`electron-build.mjs --dev`). The app loads the UI from `oriel://chrome/` as a packaged app does, reloads it when it is rebuilt, and restarts when the main process or the preload changes. |
| `npm run build:electron`     | `electron-build.mjs`                    | Bundles the main process into `dist/electron/main.js` (Node 24) and the preload into `dist/electron/preload.js`, each one CommonJS file with `electron` left out. The preload is built for the browser platform, so an import from Node fails the build: a sandboxed preload may require only `electron`.    |
| `npm run package`            | `package.mjs`                           | Packages the production build as a desktop app in `release/`, hardens its Electron fuses, checks the result and starts it once (below). Run `npm run build` first. Exits 1 on any failure.                                                                                                                   |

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

`a11y-kit.mjs` holds what this gate shares with the browser gate: the Chromium launch, the axe run (the rules to skip are an argument), the page listeners, the open-state runner, the two keyboard contracts and the summary. Two things in it keep open states reliable on a headless Linux runner:

- It parks the pointer outside the page. Headless Chromium on Linux starts every page with the pointer at 0,0, and a tooltip that opens under the pointer closes itself again.
- A state that is not reached is tried once more on a freshly opened page before it is reported as `state not reached`, and the state must still show after axe has run. It is one run however many tries it took. A state that needed the second try is not a problem, but the gate names it on stderr (`1 state(s) needed a second try:`), so that a state which keeps needing one gets looked at.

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
- The keyboard contracts of the tab strip and of the toolbar, in the light theme: the same 11 checks as the previews gate. A check the shell cannot pass yet goes in the `PENDING` table in `a11y-browser.mjs` with the reason. It still runs, the gate lists it, and once it passes it must leave the table.
- Any page error, console error or failed request.

It prints `Accessibility (browser): N state runs, M theme checks, K keyboard checks.`, then the problems or `No problems found.`

### How to add a state

A table is a file in `tools/a11y-states/` that exports `STATES`. The gate loads every `.mjs` file in that folder: `shell.mjs`, then `pages.mjs`, then the others by name. So each area has its own file and there is no shared list to edit. One entry is one state. The gate opens the app afresh for every state and theme, runs the entry's steps, waits for its proof and runs axe.

```js
// tools/a11y-states/tab-menu.mjs
export const STATES = [
  {
    name: 'tab menu open over a web page',
    // A web page shows, so this document has no <main> and no <h1>, and the menu is an overlay outside every landmark.
    skip: ['landmark-one-main', 'page-has-heading-one', 'region'],
    viewport: { width: 1024, height: 640 },
    steps: async (page, mock) => {
      await mock.set('settings', { ...(await mock.slice('settings')), showBookmarksBar: true });
      await mock.invoke('tab:activate', { id: 'mock-2' });
      await page.getByRole('tab', { name: 'radio.example' }).click({ button: 'right' });
    },
    proof: '[role=menu]',
  },
];
```

- `name` — shows in every problem's label, after the file name: `tab-menu.mjs · tab menu open over a web page · dark-hc`.
- `steps(page, mock)` — optional. `page` is the Playwright page. `mock` drives the mock main process, and each method returns a promise: `mock.slice(name)` reads a slice, `mock.set(name, value)` replaces one, `mock.patchTab(id, patch)` changes a tab, `mock.emit(channel, payload)` sends the UI an event, `mock.invoke(channel, arg)` makes a request as the UI does, `mock.calls()` lists the requests made so far and `mock.prompts(tabId)` returns ready-made prompts (`permission`, `signIn`, `external`). The mock starts with three tabs: `mock-1` is the New tab page and is active, `mock-2` shows `https://tides.example/za/hout-bay` and `mock-3` shows `http://radio.example/live`. The rest of the seed is in `projects/browser/src/app/mock/mock-seed.ts`.
- `proof` — a selector (CSS, or Playwright's `role=…`) for something that is visible only in this state. It must show within 3 seconds and still show after axe has run.
- `skip` — optional: axe rule ids to skip in this state only. The gate accepts `landmark-one-main` and `page-has-heading-one` (while a web page shows, the page is a native view outside this document) and `region` (an overlay sits outside every landmark). Oriel's own pages and the error, certificate and crashed states skip nothing.
- `viewport` — optional. The default is 1280 × 800.

Run one table with `node tools/a11y-browser.mjs tab-menu`, or with `npm run check:a11y:browser -- tab-menu` to build the mock first. `npm run format:check` covers the tables, so format a new one: `npx prettier --write tools/a11y-states/tab-menu.mjs`.

## Rules gate

`check-rules.mjs` reads the code without running it and reports what the project's requirements rule out. It prints `path:line  rule-id  message` for each violation, then `Rules: N files checked.` It covers `projects/browser/src`, `contract`, `electron`, `e2e` and `projects/oriel-ui/src`. TypeScript is parsed with the TypeScript compiler API. Templates (`.html` files and inline `template:` strings) are scanned as text, comments left out.

| Rule                                   | What it reports                                                                                                                                           |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `no-constructor`                       | A class with a constructor. Field initialisers and `inject()` do that work.                                                                               |
| `no-class`                             | A class under `electron/` or `contract/`. They hold functions and plain data.                                                                             |
| `no-legacy-decorator`                  | `@Input`, `@Output`, `@ViewChild`, `@ViewChildren`, `@ContentChild`, `@ContentChildren`, `@HostBinding`, `@HostListener`.                                 |
| `no-standalone`, `no-change-detection` | `standalone:` or `changeDetection:` in `@Component`, `@Directive` or `@Pipe` metadata. Both are the defaults.                                             |
| `no-provided-in-root`                  | In `projects/browser`: `@Injectable({ providedIn: 'root' })`, where `@Service()` belongs.                                                                 |
| `no-legacy-import`                     | In `projects/browser`: an import of `CommonModule`, `NgClass`, `NgStyle`, `NgIf`, `NgFor`, `NgForOf`, `NgSwitch`, `FormsModule` or `ReactiveFormsModule`. |
| `no-legacy-template`                   | `*ngIf`, `*ngFor`, `*ngSwitch`, `ngClass`, `ngStyle` or `ngModel` in a template.                                                                          |
| `no-any`                               | The `any` type.                                                                                                                                           |
| `no-zone`                              | zone.js: an import of it, `provideZoneChangeDetection`, `NgZone`, a mention in `package.json` or `angular.json`, or an installed `node_modules/zone.js`.  |
| `contract-imports`                     | An import from Electron, Angular or Node under `contract/`.                                                                                               |
| `no-zone-in-build`, `no-mock-in-build` | A file in `dist/browser/` that holds zone.js or the mock bridge (`__orielMock`). Checked when the folder exists, so run the gate after `npm run build`.   |

Ambient declarations (`declare class …`, `.d.ts` files) describe code that lives elsewhere, so `no-class` and `no-constructor` leave them alone. To check other folders, name them: `node tools/check-rules.mjs projects/oriel-ui/src`.

## Fixture site

`fixture-server.mjs` is the website the end-to-end tests browse, so that no test touches the network. `playwright.config.ts` starts it at http://127.0.0.1:4310, and `ORIEL_FIXTURE_PORT` moves it. The same site answers at http://localhost:4310, which is a different site to a browser: use the two names for cookies, permissions and third-party frames. To browse it by hand, run `node tools/fixture-server.mjs`.

Every page is a complete document with one `h1`, fictional content and no outside resources. The route table at the top of the file says exactly what each route does.

| Routes                                                                                         | For                                                                                                                                                                                    |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/hello`, `/second`, `/long`, `/form`, `/links`, `/opener`, `/context`                         | Navigation, find in page (`/long` has the word `lighthouse` exactly 5 times), forms, new tabs and popups (`/links?auto=1` opens one without a user gesture) and context menus.         |
| `/download/report.txt`, `/download/slow.bin`, `/download/no-length.bin`                        | Downloads: about 2 KiB at once, 256 KiB over about 5 s with a length, and 64 KiB in chunks without one.                                                                                |
| `/redirect?to=<path>`, `/hop?to=<path>`, `/slow?ms=<n>`, `/status/404`, `/status/500`, `/auth` | Redirects, a page that moves on by itself once it has loaded (a step back passes over it), slow loads, error statuses and HTTP sign-in (`oriel` / `lighthouse`).                       |
| `/unsteady?id=<id>`, `/unsteady/mend?id=<id>`                                                  | A page that fails to load (the connection is cut) until it has been mended for that id, and loads from then on.                                                                        |
| `/permission`, `/beforeunload`, `/fullscreen`, `/keys`, `/drag`, `/audio`, `/icon`             | What a page may ask of a browser: permissions, a question before it is left, full screen, every key, a drag region, sound and an icon.                                                 |
| `/cookies/set`, `/cookies/show`, `/third-party`, `/echo/headers`                               | Cookies as the first party and as a third party, and the request's headers as JSON.                                                                                                    |
| `/tracked-icon?id=<id>`, `/tracked-icon/cookie?id=<id>`                                        | A page whose icon comes from the site's other name and sets a cookie, and the `Cookie` header the request for that icon carried: the browser fetches icons itself, and must send none. |
| `/bridge`, `/__ready`                                                                          | The bridge check (a web page must not get `window.oriel`) and Playwright's check that the server is up.                                                                                |

`/permission` writes `granted`, `denied` or the error's name. Its camera button needs a camera: start the app with `--use-fake-device-for-media-stream`, or it writes an error's name such as `NotFoundError`.

## Packaging

`npm run build && npm run package` writes `release/Oriel-<platform>-<arch>/` for the platform and architecture it runs on: `Oriel.app` on macOS, `Oriel.exe` on Windows, `Oriel` on Linux. The app is not signed with an identity and not notarised: it is for testing, not for release. On macOS it carries an ad hoc signature.

1. It stages `dist/app/`: `dist/electron/main.js` and `preload.js`, `dist/browser/` and a generated `package.json`. Nothing else ships; the app has no `node_modules`. The run stops if a staged file contains zone.js or the mock bridge (`__orielMock`), or is or links a source map.
2. `@electron/packager` packs `dist/app/` into `app.asar` with the Electron zip that `npx install-electron` cached. The script checks that the archive holds the staged files, byte for byte, and nothing else.
3. `@electron/fuses` flips the fuses. Off: `RunAsNode`, `NODE_OPTIONS`, Node's `--inspect` arguments and the extra privileges of `file:`. On: loading the app only from `app.asar`, and validation of the archive's integrity (macOS and Windows; Electron has none on Linux). Cookie encryption stays off until there is a signing identity. The script reads the fuses back and, on macOS, runs `codesign --verify --deep --strict`.
4. It starts the packaged app with `ORIEL_SMOKE=1` on a throwaway profile and waits for `oriel:smoke:ok`. `npm run package -- --no-smoke` skips the start. On Linux the start needs a display: `xvfb-run -a npm run package`.

The bundle id (`dev.oriel.browser`) and the Windows company name are placeholders at the top of the script.

## Data files

- `cards.json` — the previews, in gallery order.
- `std.json`, `tuned.json` — theme pipeline intermediates (generated).
