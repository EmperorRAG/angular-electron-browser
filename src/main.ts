/**
 * Preview runtime for the Oriel design system artifact. Bundled to ONE classic script (components/bundle.js)
 * that assigns `window.Oriel`. Previews call `Oriel.mount('#root', 'TabStrip')`.
 *
 * This is not how an app boots Oriel — an app uses bootstrapApplication(App, { providers: [provideOriel()] }).
 */
import {
  ApplicationRef,
  ComponentRef,
  createComponent,
  inputBinding,
  isDevMode,
  provideBrowserGlobalErrorListeners,
  provideCheckNoChangesConfig,
  VERSION,
} from '@angular/core';
import { createApplication } from '@angular/platform-browser';
import * as oriel from 'oriel-ui';
import { provideOriel } from 'oriel-ui';
import { DemoName, DEMOS } from './demos';

let application: Promise<ApplicationRef> | undefined;

function app(): Promise<ApplicationRef> {
  return (application ??= createApplication({
    providers: [
      provideBrowserGlobalErrorListeners(),
      provideOriel(), // zoneless change detection + icons + a11y defaults
      ...(isDevMode() ? [provideCheckNoChangesConfig({ exhaustive: true, interval: 1000 })] : []),
    ],
  }));
}

/** Renders a preview host into `target`. Extra inputs are bound with `inputBinding()`. */
async function mount(
  target: string | Element,
  name: DemoName,
  inputs: Readonly<Record<string, unknown>> = {},
): Promise<ComponentRef<unknown>> {
  const appRef = await app();
  const hostElement = typeof target === 'string' ? document.querySelector(target) : target;
  if (!hostElement) {
    throw new Error(`Oriel.mount: no element matches ${String(target)}`);
  }
  const component = DEMOS[name];
  if (!component) {
    throw new Error(`Oriel.mount: unknown preview "${name}". Known: ${Object.keys(DEMOS).join(', ')}`);
  }
  const ref = createComponent(component, {
    environmentInjector: appRef.injector,
    hostElement,
    bindings: Object.entries(inputs).map(([key, value]) => inputBinding(key, () => value)),
  });
  appRef.attachView(ref.hostView);
  return ref;
}

const api = {
  angular: VERSION.full,
  zoneless: !('Zone' in globalThis),
  previews: Object.keys(DEMOS) as DemoName[],
  mount,
  /** The library's exports (components, directives, pipes, providers) for inspection in devtools. */
  lib: oriel,
};

declare global {
  interface Window {
    Oriel: typeof api;
  }
}

window.Oriel = api;
