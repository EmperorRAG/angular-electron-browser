/**
 * The window UI in a plain browser tab, against the mock bridge: `npm run start:ui`, and the build the
 * accessibility gate tests. The Oriel app itself starts from `main.ts`.
 */
import { mergeApplicationConfig } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { App } from './app/app';
import { appConfig } from './app/app.config';
import { ORIEL_BRIDGE } from './app/bridge/bridge';
import { createMockBridge } from './app/mock/mock-bridge';
import { SEED, SEED_NOW, seedPrompts } from './app/mock/mock-seed';

const bridge = createMockBridge(SEED);
// Tools drive the mock from outside (tools/a11y-browser.mjs), and open it at the moment its sample data is dated
// from. The marker also keeps this build out of a package.
Object.assign(globalThis, {
  __orielMock: bridge,
  __orielSeed: { now: SEED_NOW, prompts: seedPrompts },
});

bootstrapApplication(
  App,
  mergeApplicationConfig(appConfig, { providers: [{ provide: ORIEL_BRIDGE, useValue: bridge }] }),
).catch((error: unknown) => console.error(error));
