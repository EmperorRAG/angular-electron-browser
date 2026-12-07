import {
  type ApplicationConfig,
  inject,
  isDevMode,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
  provideCheckNoChangesConfig,
  provideEnvironmentInitializer,
} from '@angular/core';
import {
  MAT_TOOLTIP_DEFAULT_OPTIONS,
  type MatTooltipDefaultOptions,
} from '@angular/material/tooltip';
import { provideOriel } from 'oriel-ui';
import { FocusHandOff } from './focus/hand-off';
import { Panes } from './focus/panes';
import { provideOverlayWatch } from './overlay/overlay-watch';
import { BrowserState } from './state/browser-state';

/** Everything but the bridge, which `main.ts` (Electron) and `main.mock.ts` (a browser tab) each provide. */
export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideOriel(), // zoneless change detection, the icon set and the accessibility defaults
    {
      // The design system's timings, and one thing more: a tooltip opens upwards. Tooltips do not raise the
      // window UI above the page, so one that opened downwards from the toolbar would be hidden behind the page.
      provide: MAT_TOOLTIP_DEFAULT_OPTIONS,
      useValue: {
        showDelay: 500,
        hideDelay: 200,
        touchendHideDelay: 1500,
        position: 'above',
      } satisfies MatTooltipDefaultOptions,
    },
    provideOverlayWatch(), // menus, panels and dialogs raise the window UI above the page
    // Both listen from the start: for F6, and for the moment focus should go back to the page.
    provideEnvironmentInitializer(() => {
      inject(Panes);
      inject(FocusHandOff);
    }),
    ...(isDevMode() ? [provideCheckNoChangesConfig({ exhaustive: true, interval: 1000 })] : []),
    // The first render waits for the first snapshot, so the window never shows an empty shell.
    provideAppInitializer(() => inject(BrowserState).load()),
  ],
};
