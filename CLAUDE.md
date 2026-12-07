# Oriel

Oriel is M-J's desktop web browser, Electron (Chromium) with an Angular UI, and the design system that UI is made of. This workspace holds both. M-J decided the browser's architecture (below): keep to it, and plan a change to it with M-J before making one.

## What's here

- `electron/main/` — the browser's main process. `electron/preload/` — the window UI's preload, one file.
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
- **Main is made of functions**: each module exports `createX(deps)` and takes Electron's parts as `deps` or as plain shapes. The modules that hold the rules never import `electron`; `electron/main/pure-modules.spec.ts` lists them and fails if one does. `new` is for Electron's own classes only.
- **The contract is the only thing both sides import**, and it imports nothing from Electron, Angular or Node. A new request is a channel in `contract/channels.ts`, a guard for its argument in `contract/guards.ts`, a handler in `electron/main/windows/window-ipc.ts` and an answer in the mock bridge (`projects/browser/src/app/mock/mock-bridge.ts`).
- **Web pages get no bridge.** Handlers are registered on the UI view's own `ipc`, each call is checked for its sender and its argument, and a file path never crosses to the UI. A page, a server and a file on disk are hostile: validate what they give before using it.
- **The window UI makes no markup from text and fetches nothing.** Its content security policy (`electron/main/sessions/csp.ts`) allows the app's own scripts, styles by nonce and no network, with Trusted Types limited to Angular's two policies: `innerHTML` and `bypassSecurityTrust…` in the app fail at run time, and the end-to-end tests' `ui` fixture fails a test on such an error. Main fetches site icons.
- **One address policy** (`electron/main/sessions/url-policy.ts`) decides what may load, for every navigation, redirect and new window.
- **One command table** (`contract/commands.ts`) feeds the application menu, main's key matching and the UI's shortcut hints. The UI registers no global shortcut of its own: main dispatches commands, the reserved ones before the page sees the key.
- **Raise and dock.** While a menu, popup, question or dialog is open, main raises the UI view above the page; the find bar and the notices dock in bands and the page shrinks. CDK overlays are tracked for this by themselves; a popup that is plain DOM needs its own raise (`projects/browser/src/app/overlay/`). Tooltips never raise, so they must stay inside the chrome.
- **Oriel's own pages** (new tab, history, bookmarks, downloads, settings, and the error, crashed and certificate states) are drawn by the window UI in the page area, loaded with `@defer`, not the Router: the address belongs to the tab, and main owns it. Such a tab keeps a hidden native view with a blank placeholder, so Back and Forward use Chromium's history.
- **The mock bridge keeps the UI runnable without Electron**: `npm run start:ui`, the UI's unit tests and the accessibility gate all use it. What main does for the UI, the mock must do too.
- **On disk** (`<userData>/oriel/`): JSON documents through `electron/main/persistence/`, and `history.sqlite`. A private window is given no storage and writes nothing.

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
- `npm run build`, `npm run typecheck`, `npm run check:rules` — the browser builds and type-checks, and holds nothing the requirements rule out (constructors, legacy decorators and directives, `any`, zone.js).
- `npm test` — unit tests: `npm run test:node` (contract and main process), `test:ui` (`ng test browser`) and `test:lib`.
- `npm run check:a11y:browser` — axe-core on the window UI in all four themes: the shell, every open state and every Oriel page. A new surface or state gets an entry in `tools/a11y-states/`.
- `npm run e2e` — the real app against the fixture site. Run `npm run build` first, and don't rebuild `dist/` while it runs. New behaviour of the main process gets a test here as well as a unit test.
- CI (`.github/workflows/ci.yml`) is the gate on what is merged into `main`, and nothing else: it runs for pull requests into `main`, never for a push to a branch. Test a branch with the scripts above.
- Generated, never edited by hand: `projects/oriel-ui/styles/_theme-colors.scss` and `_aaa-overrides.scss`, `design-system/tokens.json` (`npm run theme`), `projects/oriel-ui/src/lib/icons/icon-set.ts` (`npm run icons`).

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
