import { DOCUMENT, inject, InjectionToken, type Provider } from '@angular/core';
import type { OrielBridge } from '@oriel/contract';

declare global {
  interface Window {
    /** Set by the preload inside the Oriel app. Absent in a plain browser tab. */
    readonly oriel?: OrielBridge;
  }
}

/**
 * The window UI's channel to the main process. Everything the UI knows arrives through it and everything it
 * wants goes out through it: the UI owns no browser state.
 */
export const ORIEL_BRIDGE = new InjectionToken<OrielBridge>('ORIEL_BRIDGE');

/** The real bridge: `window.oriel`, exposed by the preload. */
export function provideElectronBridge(): Provider {
  return {
    provide: ORIEL_BRIDGE,
    useFactory: (): OrielBridge => {
      const bridge = inject(DOCUMENT).defaultView?.oriel;
      if (!bridge) {
        throw new Error(
          'window.oriel is missing: this build runs inside the Oriel app. In a browser tab, run `npm run start:ui`.',
        );
      }
      return bridge;
    },
  };
}
