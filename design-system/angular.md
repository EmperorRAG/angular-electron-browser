# Angular code rules

Oriel is written for **Angular 22.3.2** and follows the Angular team's own guidance for v22 (angular.dev's agent best practices). The library under `source/oriel-ui/` is the reference: it compiles in full AOT with strict template type-checking. Write every Oriel screen the same way.

## Setup

```bash
npx @angular/cli@22.3 new browser --style=scss --zoneless --ssr=false --prefix=ori
cd browser
npx ng add @angular/material@22.3.2          # Material 3 + CDK
npm i @angular/aria@22.3.2
npx ng generate @angular/material:theme-color --primary-color='#2E7D6B' --tertiary-color='#B5651D' --include-high-contrast
```

```ts
// app.config.ts
export const appConfig: ApplicationConfig = {
  providers: [provideBrowserGlobalErrorListeners(), provideOriel()],
};
```

```scss
// styles.scss
@use 'oriel-ui/styles' as ori;

html {
  color-scheme: light dark; // follow the OS; set `light` or `dark` to force one
  @include ori.theme(); // M3 theme + AAA text tuning, Google Sans Flex, density 0
  @include ori.focus-indicators();
  @include ori.component-overrides();
}

@media (prefers-contrast: more) {
  html {
    @include ori.high-contrast();
  }
}
```

Self-host the fonts. Copy `fonts/*.woff2` from this system and declare them with `@font-face`. Do not link Google Fonts from the browser shell.

## Zoneless, enforced

- Do not install `zone.js`, and do not add it to `polyfills`. `provideOriel()` adds `provideZonelessChangeDetection()` and throws in dev mode if a `Zone` global exists.
- Keep all view state in signals. A timer, IPC message or `fetch` result reaches the screen by writing a signal, never by relying on something to “trigger change detection”.
- In development, add `provideCheckNoChangesConfig({ exhaustive: true, interval: 1000 })` (developer preview) to catch state changed outside signals.
- Never call `ChangeDetectorRef.detectChanges()` or `markForCheck()` to make something appear. If it doesn't appear, the state isn't a signal.

## Decorators

- **`@Component`, `@Directive`, `@Pipe` are standalone by default.** Never write `standalone: true` and never write an `NgModule`.
- **OnPush is the default in v22.** Never set `changeDetection`. (`ChangeDetectionStrategy.Default` is deprecated in favour of `Eager`; neither belongs in Oriel.)
- **Singletons are `@Service()`**, the v22 decorator that provides in root automatically. Use `@Service({ autoProvided: false })` when a provider list must decide. Don't use `@Injectable({ providedIn: 'root' })` in new code.
- **Host bindings live in `host: {}`.** Never use `@HostBinding` or `@HostListener` (kept only for backwards compatibility). Host listeners type `$event` as `Event`: narrow it inside the handler.
- **No decorator inputs, outputs or queries.** No `@Input`, `@Output`, `@ViewChild`, `@ContentChildren`; use the functions below.
- `experimentalDecorators: true` stays in `tsconfig.json`, as `ng new` writes it. Angular's compiler consumes the decorators.

```ts
@Component({
  selector: 'ori-download-item',
  imports: [MatIconButton, MatIcon, MatProgressBar, OriBytes], // only what the template uses
  templateUrl: './download-item.html',
  styleUrl: './download-item.scss',
  host: { role: 'listitem', '[class.ori-download-item--failed]': 'download().state === "failed"' },
})
export class OriDownloadItem {
  readonly download = input.required<OriDownload>();
  readonly cancel = output<string>();
  protected readonly percent = computed(() => {
    const { receivedBytes, totalBytes } = this.download();
    return totalBytes > 0 ? Math.round((receivedBytes / totalBytes) * 100) : 0;
  });
}
```

## Signals

- Use `input()`, `input.required()`, `output()` and `model()` for component APIs. Use `model()` for two-way bindings (`[(selected)]`, `[(remember)]`). Never pair an input with a `…Change` output by hand.
- Use `computed()` for derived state. Use `linkedSignal()` for state that resets when a source changes. The omnibox's text follows the page URL; a favicon's broken state resets when its URL changes.
- Use `viewChild()`, `viewChildren()`, `contentChild()` and `contentChildren()` for queries.
- Use `effect()` only to reach outside Angular. Use `afterRenderEffect()` or `afterNextRender()` for DOM work after render (focus hand-off, auto-focus).
- Update with `set()` and `update()` and keep updates immutable. There is no `mutate()`.
- Mark members that only the template reads as `protected`, and make every field `readonly`.
- **No constructors.** Dependencies come from `inject()` in field initialisers, and only where a component truly needs a service (overlays, focus management). Presentational parts take data through inputs and report intent through outputs, never through injected state.
- Use built-in control flow (`@if`, `@for` with `track`, `@switch`, `@let`). Use `[class.x]` and `[style.x]`, never `ngClass` or `ngStyle`.

## Signal Forms (stable since v22)

Use Signal Forms for every form; don't use Reactive or template-driven forms in new code. The model is one `signal()` and the form is a view of it.

```ts
export const settingsSchema = schema<BrowserSettings>((path) => {
  required(path.homepage, { message: 'Enter a homepage address.' });
  validate(path.homepage, ({ value }) =>
    !value() || isWebAddress(value()) ? undefined : { kind: 'webAddress', message: 'Use a full address that starts with https://' },
  );
  debounce(path.homepage, 'blur');
  hidden(path.customSearchUrl, { when: ({ valueOf }) => valueOf(path.searchEngine) !== 'custom' });
  required(path.customSearchUrl, { message: 'Enter the search address.' });
  pattern(path.customSearchUrl, /%s/, { message: 'Put %s where the search words go.' });
});

protected readonly settings = signal<BrowserSettings>(defaults);
protected readonly settingsForm = form(this.settings, settingsSchema, {
  submission: {
    action: async (field) => { await save(field().value()); return undefined; },
    onInvalid: (field) => field().errorSummary()[0]?.fieldTree().focusBoundControl(),
  },
});
```

```html
<form [formRoot]="settingsForm">
  <mat-form-field>
    <mat-label>Homepage</mat-label>
    <input matInput type="url" autocomplete="url" [formField]="settingsForm.homepage" />
    <mat-error>{{ settingsForm.homepage().errors()[0]?.message }}</mat-error>
  </mat-form-field>
  @if (!settingsForm.customSearchUrl().hidden()) { … }
  <mat-select [formField]="settingsForm.searchEngine">…</mat-select>
  <mat-slide-toggle [formField]="settingsForm.restoreTabs">Continue where you left off</mat-slide-toggle>
  <ori-theme-picker [formField]="settingsForm.appearance" />
  <button matButton="filled" type="submit" [disabled]="settingsForm().submitting()">Save settings</button>
</form>
```

- Bind with **`[formField]`** (the `FormField` directive) and submit with **`[formRoot]`** (`FormRoot` sets `novalidate`, prevents the native submit and calls the form's `submission.action`).
- Put rules in a reusable **`schema()`**. Conditional rules use **`{ when: … }`**. Passing a function straight to `disabled()`, `hidden()` or `readonly()` is deprecated in v22.
- Angular Material 22.3 controls understand Signal Forms. `matInput`, `mat-select`, `mat-checkbox` and `mat-slide-toggle` read the bound field's state, so `mat-error` appears when the field is touched and invalid and `required` adds the marker.
- Write custom controls by implementing **`FormValueControl<T>`** (a `value = model<T>()`; optionally `disabled`, `touch`, `focus()`, …) or **`FormCheckboxControl`** (`checked = model<boolean>()`). `OriThemePicker`, `OriFindBar` and `OriOmnibox` are the references: each holds no form of its own, emits `touch` when focus leaves it, and leaves the model to its parent. Use ControlValueAccessor only for legacy interop.
- A plain `(valueChange)` listener may sit beside `[formField]` on a custom control. It hears only the person's edits: a value the form writes is not emitted. Read the new value from `$event`, never from the form's model, which may not have it yet.
- Guard hidden fields with `@if (!field().hidden())`. Reset with `form().reset(value)`. Show pending submission with `form().submitting()`.
- Every error has a human `message` that says how to fix it.

## Standalone directives and composition

- Behaviour that more than one element needs is a **standalone directive**, not a base class: `oriShortcut`, `oriFavicon`, `oriAutoSelect`, `oriToolbarAction`.
- **Compose with `hostDirectives`** instead of inheritance. `oriToolbarAction` is Angular Aria `ToolbarWidget` plus Material `MatTooltip` behind one attribute, with their inputs re-exposed (`inputs: ['matTooltip: oriToolbarAction']`).
- Use Angular Aria's directives (`ngTabs`, `ngToolbar`, `ngCombobox`, `ngListbox`, …) for keyboard and ARIA behaviour, and Material's directives (`matTooltip`, `matMenuTriggerFor`, `matContextMenuTriggerFor`, `mat-dialog-close`) for overlays. Never hand-roll either.
- Import only the directives and pipes a template uses. There is no `CommonModule`.
