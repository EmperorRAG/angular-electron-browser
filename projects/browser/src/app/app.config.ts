import {
  type ApplicationConfig,
  inject,
  isDevMode,
  provideAppInitializer,
  provideBrowserGlobalErrorListeners,
  provideCheckNoChangesConfig,
} from '@angular/core';
import { provideOriel } from 'oriel-ui';
import { BrowserState } from './state/browser-state';

/** Everything but the bridge, which `main.ts` (Electron) and `main.mock.ts` (a browser tab) each provide. */
export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideOriel(), // zoneless change detection, the icon set and the accessibility defaults
    ...(isDevMode() ? [provideCheckNoChangesConfig({ exhaustive: true, interval: 1000 })] : []),
    // The first render waits for the first snapshot, so the window never shows an empty shell.
    provideAppInitializer(() => inject(BrowserState).load()),
  ],
};
