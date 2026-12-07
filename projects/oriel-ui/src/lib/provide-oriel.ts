import {
  EnvironmentProviders,
  inject,
  isDevMode,
  makeEnvironmentProviders,
  provideAppInitializer,
  provideEnvironmentInitializer,
  provideZonelessChangeDetection,
} from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { MAT_BUTTON_CONFIG, MatButtonConfig } from '@angular/material/button';
import { MAT_FORM_FIELD_DEFAULT_OPTIONS, MatFormFieldDefaultOptions } from '@angular/material/form-field';
import { MatIconRegistry } from '@angular/material/icon';
import { MAT_SNACK_BAR_DEFAULT_OPTIONS, MatSnackBarConfig } from '@angular/material/snack-bar';
import { MAT_TOOLTIP_DEFAULT_OPTIONS, MatTooltipDefaultOptions } from '@angular/material/tooltip';
import { ORI_ICON_NAMESPACE, ORI_ICONS } from './icons/icon-set';

/**
 * Everything the Oriel components expect, in one call:
 *
 * ```ts
 * export const appConfig: ApplicationConfig = {
 *   providers: [provideBrowserGlobalErrorListeners(), provideOriel()],
 * };
 * ```
 *
 * - zoneless change detection, enforced (dev mode throws if zone.js is loaded),
 * - the `ori:` SVG icon set (Material Symbols),
 * - Material defaults the accessibility rules depend on.
 */
export function provideOriel(): EnvironmentProviders {
  return makeEnvironmentProviders([
    provideZonelessChangeDetection(),
    provideEnvironmentInitializer(() => {
      if (isDevMode() && 'Zone' in globalThis) {
        throw new Error(
          'Oriel runs zoneless: zone.js is loaded. Remove "zone.js" from angular.json polyfills and package.json.',
        );
      }
    }),
    provideAppInitializer(() => {
      const registry = inject(MatIconRegistry);
      const sanitizer = inject(DomSanitizer);
      for (const [name, svg] of Object.entries(ORI_ICONS)) {
        // Build-time constants generated from Material Symbols — never user or network content.
        registry.addSvgIconLiteralInNamespace(ORI_ICON_NAMESPACE, name, sanitizer.bypassSecurityTrustHtml(svg));
      }
    }),
    {
      // Outline fields only: the filled container is `surface-variant`, which this system never puts text on.
      provide: MAT_FORM_FIELD_DEFAULT_OPTIONS,
      useValue: { appearance: 'outline', subscriptSizing: 'dynamic' } satisfies MatFormFieldDefaultOptions,
    },
    {
      // Disabled buttons stay focusable and announce aria-disabled (APG toolbar guidance; tooltips still work).
      provide: MAT_BUTTON_CONFIG,
      useValue: { disabledInteractive: true } satisfies MatButtonConfig,
    },
    {
      provide: MAT_TOOLTIP_DEFAULT_OPTIONS,
      useValue: { showDelay: 500, hideDelay: 200, touchendHideDelay: 1500 } satisfies MatTooltipDefaultOptions,
    },
    {
      // WCAG 2.2.1 / 2.2.3: snack bars never time out on their own; status text is announced politely.
      provide: MAT_SNACK_BAR_DEFAULT_OPTIONS,
      useValue: { duration: 0, politeness: 'polite' } satisfies MatSnackBarConfig,
    },
  ]);
}
