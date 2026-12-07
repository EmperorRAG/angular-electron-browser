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

const bridge = createMockBridge([
  'oriel://newtab/',
  'https://tides.example/hout-bay',
  'http://radio.example/live',
]);
// Tools drive the mock from outside (tools/a11y-browser.mjs). The marker also keeps this build out of a package.
Object.assign(globalThis, { __orielMock: bridge });

bootstrapApplication(
  App,
  mergeApplicationConfig(appConfig, { providers: [{ provide: ORIEL_BRIDGE, useValue: bridge }] }),
).catch((error: unknown) => console.error(error));
