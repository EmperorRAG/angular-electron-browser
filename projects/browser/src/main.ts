import { mergeApplicationConfig } from '@angular/core';
import { bootstrapApplication } from '@angular/platform-browser';
import { App } from './app/app';
import { appConfig } from './app/app.config';
import { provideElectronBridge } from './app/bridge/bridge';

bootstrapApplication(
  App,
  mergeApplicationConfig(appConfig, { providers: [provideElectronBridge()] }),
).catch((error: unknown) => console.error(error));
