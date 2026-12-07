# NavToolbar

Back, forward, reload or stop, and home, as one WAI-ARIA toolbar, with slots for the omnibox and the browser actions and a page-load progress bar.

## You provide

| Input / output | Type | Notes |
| --- | --- | --- |
| `canGoBack` `canGoForward` | `boolean` | disabled buttons stay focusable (`aria-disabled`) |
| `loading` | `boolean` | Reload becomes Stop and the progress bar shows |
| `progress` | `number \| null` | 0–100. `null` shows indeterminate progress while loading |
| `showHome` | `boolean` | default `true` |
| `label` | `string` | toolbar name, default “Navigation” |
| `(back)` `(forward)` `(reload)` `(stop)` `(home)` | `void` | |
| default slot | — | the `ori-omnibox` |
| `[oriToolbarEnd]` slot | — | your own `ngToolbar` of actions |

```html
<ori-nav-toolbar [canGoBack]="history.canGoBack()" [loading]="tab().loading" (back)="history.back()" (reload)="tab.reload()">
  <ori-omnibox [url]="tab().url" (navigate)="go($event)" />
  <div oriToolbarEnd ngToolbar aria-label="Browser actions">
    <button matIconButton oriToolbarAction="Downloads"><mat-icon svgIcon="ori:download" aria-hidden="true" /></button>
  </div>
</ori-nav-toolbar>
```

## Accessibility

- One Tab stop enters the button group, and ← → move between buttons. Each button is `oriToolbarAction`: its name equals its tooltip, and its shortcut is announced (`aria-keyshortcuts`: Alt+ArrowLeft, Mod+R, …).
- The omnibox is projected beside the toolbar, never inside it: a text field needs ← → for editing.
- The progress bar is a named `progressbar` (“Loading page”) and is present only while loading.
