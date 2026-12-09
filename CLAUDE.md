# Oriel

Oriel is M-J's desktop web browser, Electron (Chromium) with an Angular UI, and the design system that UI is made of. This workspace holds both. M-J decided the browser's architecture (below): keep to it, and plan a change to it with M-J before making one.

## What's here

- `electron/main/` — the browser's main process. `electron/preload/` — the window UI's preload, one file. `electron/icons/` — the application icon's files.
- `electron/ai-host/` — the AI host: the utility process that runs the language model. `electron/main/ai/` is the main process's side of it.
- `contract/` — what the main process and the window UI share, imported as `@oriel/contract`: channels, state shapes, the command table, guards and pure logic.
- `projects/browser/` — the window UI: an Angular app made of `oriel-ui` components. Its `tsconfig.json` is for editors only (it gives every file a project for the language services); builds and tests read `tsconfig.app.json`, `tsconfig.mock.json` and `tsconfig.spec.json`.
- `e2e/` — Playwright tests that drive the real app against the fixture site (`tools/fixture-server.mjs`).
- `projects/oriel-ui/` — the Angular library: browser-chrome components, standalone directives and pipes, `provideOriel()`, and the Sass theme (`@use 'oriel-ui/styles' as ori`).
- `src/` — the preview runtime behind the Claude Design System artifact. It is not an app shell.
- `design-system/` — the design system's docs, tokens, fonts and icons, copied from the artifact. In those docs, `source/oriel-ui/` means `projects/oriel-ui/`, `source/previews/` means `src/`, `source/tools/` means `tools/`, and `fonts/` means `design-system/fonts/`.
- `tools/` — build, development, packaging, theme, icon, token, bundle, gallery and accessibility scripts (`tools/README.md`).

## The browser's architecture

Each window is a `BaseWindow` whose content view holds one UI view (`oriel://chrome/`, the Angular app: full window, transparent, sandboxed, with the preload) and one `WebContentsView` per tab (sandboxed, no preload, only the active one shown).

- **The main process owns all state.** The window UI renders the snapshots main publishes (one slice each, with a revision) and sends intents back. Don't keep a second copy of main's state in the UI; a store may show a click at once and then converge on main's answer.
- **Main is made of functions**: each module exports `createX(deps)` and takes Electron's parts as `deps` or as plain shapes. The modules that hold the rules never import `electron`; `electron/main/pure-modules.spec.ts` lists them and fails if one does. `new` is for Electron's own classes only. The AI host is made the same way, with one allowance: Electron's hook for a language model is a class to extend, so `electron/ai-host/page-model.ts` holds the only class (thin, and without a constructor), and `electron/ai-host/engine-llama.ts` uses `new` for the engine library's classes.
- **The contract is the only thing both sides import**, and it imports nothing from Electron, Angular or Node. A new request is a channel in `contract/channels.ts`, a guard for its argument in `contract/guards.ts`, a handler in `electron/main/windows/window-ipc.ts` and an answer in the mock bridge (`projects/browser/src/app/mock/mock-bridge.ts`).
- **Web pages get no bridge.** Handlers are registered on the UI view's own `ipc`, each call is checked for its sender and its argument, and a file path never crosses to the UI. A page, a server and a file on disk are hostile: validate what they give before using it.
- **The language model has a process of its own, the AI host.** It is the utility process that Electron's hook takes (`session.registerLocalAIHandler`), and the only process that touches a model. A page reaches it through Chromium's own Prompt API (`LanguageModel`): no preload, no channel of Oriel's. The host keeps conversations in memory as plain data and asks main before it answers, and main decides for every call (`electron/main/ai/ai-policy.ts`, `ai-gate.ts`): the setting is on, the file of the model in use is the checked one, the caller is the tab's own site at an address a permission can be given to, and not a file on the computer (to Chromium every local file is one site), and the person has allowed that site (permission kind `language-model`). The model in use is the one the person chose in Settings (`Settings.aiModel`), or else the one Oriel picks for the computer (`pickModel` in `electron/main/ai/catalogue.ts`), which is never a file the person added, and never a model the catalogue leaves to the person alone (`pick: 'chosen'`: E4B Heretic, a copy of Gemma 4 that somebody else changed). A page can never start a download, choose a model or add a file, and is told `unavailable` until all of that holds.
- **llama.cpp runs in the AI host outside Chromium's sandbox, over text that pages send.** What stands against that, and must be kept:
  - Every size is held to a limit before the model sees it (`electron/ai-host/messages.ts`, `schema.ts`, `sessions.ts`), and the host counts tokens itself: the library drops turns without a word when a context runs full.
  - Page text reaches the model as plain strings in the library's own turns, never as text the library reads markers in: no control token of the model's is read from it, so a page cannot write a turn. That is true of a model only while its tokenizer makes no marker of plain text, so the engine asks the tokenizer before it answers with any model (`markersHold` in `electron/ai-host/engine-llama.ts`): each marker its turns are written with (`turn-markers.ts`) must be one control token, and no text that spells the markers may come out as one. A model that fails is not loaded. Main holds a file the person adds to the first half by its header (`gguf-rules.ts`). The engine's look is a trial of a few spellings and no proof: llama.cpp joins a text's pieces by what the vocabulary lists, whatever type the result has, so a vocabulary whose words are a marker's beginnings leads text to that marker, and one made for it can keep that out of the trial. The trial looks for no longer token either, one that holds a marker with the text a turn puts after it (`<|im_start|>user` and a line break): by the library's source a turn would be written with that token, and a page's text could come out as it. That is read, not tried. Besides, six of Gemma 4's markers are not control tokens to llama.cpp, which reads them in any text (`<|tool_call>`, `<tool_call|>`, `<tool_response|>`, `<|"|>`, `<|channel>`, `<channel|>`). Neither crosses a line today: a page writes every role of its own conversation, the host gives the model no tools, and its thinking is off. Settle both before the model is given a tool, or does something for Oriel itself.
  - The host logs nothing and is started without output streams (`electron/main/ai/host-options.ts`), so whatever the library prints goes nowhere. No error from it carries text of a page or of the model. Conversations are never written to disk.
  - The host starts with a few named environment variables, and main treats every message from it as hostile (the guards in `electron/ai-host/protocol.ts`).
  - Before the engine reads a word of a site's, the host names the site and waits until main has heard (`busy`). A host that dies has then died for a site main knows: a site it dies for twice is refused for the rest of the run. While a host works for a site, main asks it every ten seconds whether it is there and how far its engine has got (`ping`): one that stops answering, or whose engine gets no further for ten minutes, is ended as if it had died (`electron/main/ai/host-supervisor.ts`). What a host does for no site has a time to be done in, and the host says when each begins and ends (`phase`): three minutes to start its engine, ten for the engine to read a model's file into memory, one to let go of a model. A host that takes longer to start or to let go is ended as if it had died, for no site. A load that takes longer has failed: the host is stopped and the model is said to have stopped working until the person asks again in Settings, since a host started anew would only set about the same file.
  - Only three kinds of model are loaded: one whose SHA-256 is pinned in `electron/main/ai/catalogue.ts`, one listed inside the package's archive, and a file the person added in Settings, which is pinned to the SHA-256 that Oriel's own copy of it had when it was added (`ai.json`). A model's file is hashed before the host is told of it, and the engine reads it only after main has looked at it once more (the host's `load` question, before every load): a file that is not as it was when it was hashed is hashed again first.
  - A model file the person adds is a stranger's file, and only the person adds one: in Settings, through the system's file dialog and a question that main asks. A page cannot, the window UI can only ask for the dialog (`ai:add-file`), and the file's path stays in main. Main reads the header itself, with a limit on every count and every length (`electron/main/ai/gguf-header.ts`, `gguf-rules.ts`): the engine library's reader has none, and its way of telling how a file writes its turns runs the file's template. Main tells that by comparing the template's text, and refuses what is not a model Oriel runs before the person is asked and before anything is copied. The engine is given Oriel's own copy in `models/` alone (`own-files.ts`): the copy's header must say what the person was asked about, and its hash, taken of the very bytes that header was read from, is the model's pin from then on. A copy that is hashed again, because it is not as it was, is judged by its header again first, and must say what its record says: a listing in `ai.json` says nothing of who wrote it. None of that makes a file safe to load, and the question says so: llama.cpp reads the file outside the sandbox.
  - A packaged host checks the engine's native files against the list inside the archive before it loads one (`electron/ai-host/native-check.ts`).
- **`node-llama-cpp` is the only package that ships as `node_modules`, and the only native code.** It is pinned exactly, never built or fetched at install (`config.nodeLlamaCppPostinstall` in `package.json`), and loaded by `import()` in the AI host alone. `tools/package.mjs` stages it, from folders of their own that `package-lock.json` says came from the npm registry under a SHA-512 (a link stops the packaging), and patches one line of it on Linux under a pair of hashes: after an upgrade, the packaging stops until someone has looked at the patch again.
- **Whether this Oriel is a packaged one is asked of `isPackaged` (`electron/main/paths.ts`), never of `app.isPackaged` alone.** Electron goes by the program's file name; `isPackaged` also knows an app that runs from an archive. What only an unpackaged Oriel does hangs on it: the tests' environment variables and Chromium's debugging switches. `electron/main/paths.spec.ts` fails if something reads Electron's answer past it.
- **The window UI makes no markup from text and fetches nothing.** Its content security policy (`electron/main/sessions/csp.ts`) allows the app's own scripts, styles by nonce and no network, with Trusted Types limited to Angular's two policies: `innerHTML` and `bypassSecurityTrust…` in the app fail at run time, and the end-to-end tests' `ui` fixture fails a test on such an error. Main fetches site icons.
- **One address policy** (`electron/main/sessions/url-policy.ts`) decides what may load, for every navigation, redirect and new window.
- **One command table** (`contract/commands.ts`) feeds the application menu, main's key matching and the UI's shortcut hints. The UI registers no global shortcut of its own: main dispatches commands, the reserved ones before the page sees the key.
- **Raise and dock.** While a menu, popup, question or dialog is open, main raises the UI view above the page; the find bar and the notices dock in bands and the page shrinks. CDK overlays are tracked for this by themselves; a popup that is plain DOM needs its own raise (`projects/browser/src/app/overlay/`). Tooltips never raise, so they must stay inside the chrome.
- **A page that takes the whole screen is shown with a notice of it**, and that is the one time the UI view does not fill the window: it is as small as the notice (`noticeBounds` in `electron/main/windows/layout.ts`) and lies above the page, which keeps every key and every press beside it. The notice names the page's site and goes at the person's next press in the page, of a key or of a pointer, or on the notice, never by a timer (`electron/main/windows/fullscreen-notice.ts`). A key that reaches the UI's view is not the page's (the keyboard was in the window's own parts when the page took the screen): it takes no notice away and hands the page no keyboard, and Escape gives the screen back from there too. A view goes on showing the picture of its old size until it has drawn a new one, so the UI view changes size only behind a page that covers the window, and comes into sight when the UI has answered that it has drawn itself (`WindowState.viewChange` and `layout:drawn`; `page-area.ts` and `ui-wait.ts`). Chromium gives a covered view few frames: the UI's answer must not wait for more than one.
- **Oriel's own pages** (new tab, history, bookmarks, downloads, settings, licences) and the error, crashed and certificate states are drawn by the window UI in the page area, without the Router: the address belongs to the tab, and main owns it. Each page is loaded with `@defer`; the three states are in the code the UI starts with. Such a tab keeps a hidden native view with a blank placeholder, so Back and Forward use Chromium's history.
- **The Licences page shows what the build listed, and Chromium's credits only as the build pinned them.** `tools/licences.mjs`, the last step of `npm run build`, writes `dist/licences/`: the list with every text, a copy of Chromium's credits, and that copy's pin (its size and SHA-256). Main reads the list as it would a stranger's file (`electron/main/licences/licences.ts`) and hands the UI one text at a time, which the page draws as plain text. The credits are one document that a tab loads from a file. A tab loads no file from inside a package's archive, so a package keeps them beside it and the pin inside, and main gives a tab the document only while it is the pinned one (`electron/main/licences/credits.ts`). The UI is told whether there are credits, never where.
- **The mock bridge keeps the UI runnable without Electron**: `npm run start:ui`, the UI's unit tests and the accessibility gate all use it. What main does for the UI, the mock must do too.
- **On disk** (`<userData>/oriel/`): JSON documents through `electron/main/persistence/`, and `history.sqlite`. `models/` holds the language models' files: those main fetches from their pinned addresses when the person asks for one in Settings, and Oriel's own copies of the files the person added, eight at most. Remove says at once that a model is gone, and its file is deleted once no host has it open, as far as main can tell: the host has said that its engine let go of the file, or has ended (`released` in `electron/main/ai/ai.ts`). That is an order among Oriel's own parts for the systems that delete no open file, and no safeguard. `ai.json` is one document with two parts (`electron/main/ai/ai-document.ts`): what each model's file was when it was hashed, and the list of the added files with their pins. A private window is given no storage and writes nothing.

`README.md` has the overview and every script; `tools/README.md` describes the gates, the fixture site and packaging.

## Read before writing UI code

1. `design-system/angular.md` — decorators, signals, Signal Forms, standalone directives, zoneless.
2. `design-system/accessibility.md` — the WCAG 2.2 and WAI-ARIA 1.2 rules every screen follows.
3. `design-system/README.md`, then `design-system/components/<Name>/README.md` for each part you use. The READMEs note where Electron matters (the omnibox popup and native page views, find-in-page counts, shortcuts and menu accelerators).
4. `design-system/tokens.json` — every token in the light, dark, light-hc and dark-hc themes.

## M-J's requirements

- The latest Angular (22.3.x) with Angular Material, CDK and Angular Aria. Use what Angular provides (components, theme, tokens, functions) before writing your own.
- Correct TypeScript decorator usage for Angular v22, signals for all state, Signal Forms for all forms, standalone components and directives.
- Zoneless, enforced: never add zone.js.
- WCAG 2.2 AA at minimum, AAA wherever feasible, and WAI-ARIA 1.2 as strictly as feasible.
- No class constructors. M-J relies on the functions Angular provides.

## Checks and generated files

`npm run check` runs every gate in order. One at a time:

- `npm run build:lib` — the library must compile (full AOT, strict templates).
- `npm run check:a11y` — axe-core on the design-system previews in all four themes, again with overlays open, plus the tab strip's and toolbar's keyboard contracts. Needs `npm run setup` once (Playwright's Chromium and Electron's binary).
- `npm run check:contrast` — every colour pair of the four themes against its WCAG target.
- `npm run build`, `npm run typecheck`, `npm run check:rules` — the browser builds and type-checks, and holds nothing the requirements rule out (constructors, legacy decorators and directives, `any`, zone.js). The build fails when one of Oriel's own pages is in the code the window UI starts with (`tools/check-chunks.mjs`): a new Oriel page goes into that script's list. It fails too when a part Oriel ships has no licence text (`tools/licences.mjs`): a dependency that brings none needs a notice in `tools/notices/`, pinned to its version.
- `npm test` — unit tests: `npm run test:node` (contract, main process, AI host, and in `tools/` the chunk gate, the icon tool, the licences tool and the accessibility kit, whose cases run in Playwright's Chromium), `test:ui` (`ng test browser`) and `test:lib`.
- `npm run check:a11y:browser` — axe-core on the window UI in all four themes: the shell, every open state and every Oriel page. A new surface or state gets an entry in `tools/a11y-states/`.
- Both accessibility gates fail on a text whose contrast axe leaves unjudged. It does that under any box, also an empty one, and for whatever a page holds below the fold: the kit judges such a text again, at a place of its scroller that shows it, or reports it (`tools/README.md`, "Contrast that axe leaves unjudged"). A box over text draws nothing, or is a surface the gate knows.
- `npm run e2e` — the real app against the fixture site. Run `npm run build` first, and don't rebuild `dist/` while it runs. New behaviour of the main process gets a test here as well as a unit test. The language model's tests fetch nothing from outside: an engine that answers by rule stands in for the model (`ORIEL_AI_ENGINE=scripted`, which only an unpackaged Oriel takes), and the real engine runs the model of 1.2 MB in `e2e/fixtures/models/`.
- `npm run check:package` — packages the build with that small model inside and starts it once: the archive, the fuses, the engine's native files, the licences with Chromium's credits and the model that came with the package are all checked (`tools/README.md`, Packaging). Run `npm run build` first. It is not part of `npm run check`; CI runs it on all three systems.
- CI (`.github/workflows/ci.yml`) is the gate on what is merged into `main`, and nothing else: it runs for pull requests into `main`, never for a push to a branch. Test a branch with the scripts above.
- Generated, never edited by hand: `projects/oriel-ui/styles/_theme-colors.scss` and `_aaa-overrides.scss`, `design-system/tokens.json` (`npm run theme`), `projects/oriel-ui/src/lib/icons/icon-set.ts` (`npm run icons`), `electron/icons/` (`npm run app-icon`, from `tools/app-icon/oriel.svg`: `npm test` fails when the SVG was changed and the files were not drawn again).

The Angular CLI MCP server in `.mcp.json` gives you Angular's current documentation and best practices. Angular's own guidance follows, generated by `ng generate ai-config --tool=claude-code` (Angular CLI 22.3).

---

You are an expert in TypeScript, Angular, and scalable web application development. You write functional, maintainable, performant, and accessible code following Angular and TypeScript best practices.

## TypeScript Best Practices

- Use strict type checking
- Prefer type inference when the type is obvious
- Avoid the `any` type; use `unknown` when type is uncertain

## Angular Best Practices

- Always use standalone components over NgModules
- Must NOT set `standalone: true` inside Angular decorators. It's the default in Angular v20+.
- Do NOT set `changeDetection: ChangeDetectionStrategy.OnPush` explicitly. `OnPush` is the default in Angular v22+.
- Use signals for state management
- Implement lazy loading for feature routes
- Do NOT use the `@HostBinding` and `@HostListener` decorators. Put host bindings inside the `host` object of the `@Component` or `@Directive` decorator instead
- Use `NgOptimizedImage` for all static images.
  - `NgOptimizedImage` does not work for inline base64 images.

## Accessibility Requirements

- It MUST pass all AXE checks.
- It MUST follow all WCAG AA minimums, including focus management, color contrast, and ARIA attributes.

## Components

- Keep components small and focused on a single responsibility
- Use `input()` and `output()` functions instead of decorators
- Use `model()` for two-way bound properties with `[(prop)]` syntax instead of pairing `input()` with `output()`
- Use `computed()` for derived state
- Use `linkedSignal()` for state derived from multiple reactive sources that must stay synchronized
- Prefer inline templates for small components
- Prefer Signal Forms (`@angular/forms/signals`) for new forms. They are stable in Angular v22+ and provide signal-based state, type-safe field access, and schema-based validation
- When not using Signal Forms, prefer Reactive forms instead of Template-driven ones
- Do NOT use `ngClass`, use `class` bindings instead
- Do NOT use `ngStyle`, use `style` bindings instead
- Do NOT import `CommonModule`, import only the directives and pipes the template uses, such as `AsyncPipe` or `DatePipe`
- When using external templates/styles, use paths relative to the component TS file.

## State Management

- Use signals for local component state
- Use `computed()` for derived state
- Keep state transformations pure and predictable
- Do NOT use `mutate` on signals, use `update` or `set` instead

## Templates

- Keep templates simple and avoid complex logic
- Use native control flow (`@if`, `@for`, `@switch`) instead of `*ngIf`, `*ngFor`, `*ngSwitch`
- Use the async pipe to handle observables
- Do not assume globals like (`new Date()`) are available.

## Services

- Design services around a single responsibility
- Prefer the `@Service` decorator over `@Injectable({providedIn: 'root'})` for new singleton services (Angular v22+)
- Use the `inject()` function instead of constructor injection
