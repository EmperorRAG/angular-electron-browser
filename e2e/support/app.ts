import { type ElectronApplication, _electron, type Page, test as base } from '@playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../..');

/** The fixture site (`tools/fixture-server.mjs`). */
export const SITE = `http://127.0.0.1:${process.env['ORIEL_FIXTURE_PORT'] ?? 4310}`;

/** The window UI's address. Every other page of the app is a tab. */
export const UI = /^oriel:\/\/chrome\//;

export interface OrielFixtures {
  /** A fresh profile folder per test, removed afterwards. */
  readonly profile: string;
  readonly app: ElectronApplication;
  /** The window UI: the Angular shell. */
  readonly ui: Page;
  /** Console errors and uncaught exceptions of the window UI, collected from launch. */
  readonly uiErrors: string[];
}

/**
 * Finds one of the app's pages by its address. The window holds several web contents (the UI and one per tab),
 * so "the first window" means nothing here.
 */
export async function pageByUrl(app: ElectronApplication, url: RegExp | string): Promise<Page> {
  const matches = (page: Page): boolean =>
    typeof url === 'string' ? page.url() === url : url.test(page.url());
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    const found = app.windows().find(matches);
    if (found) {
      return found;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(
    `No page at ${String(url)}. Open pages: ${
      app
        .windows()
        .map((page) => page.url())
        .join(', ') || 'none'
    }`,
  );
}

export const test = base.extend<OrielFixtures>({
  profile: async ({}, use) => {
    const folder = await mkdtemp(path.join(os.tmpdir(), 'oriel-e2e-'));
    await use(folder);
    await rm(folder, { recursive: true, force: true });
  },

  app: async ({ profile }, use) => {
    const app = await _electron.launch({
      args: [ROOT],
      cwd: ROOT,
      // The app follows the operating system; Playwright must not force a colour scheme on it.
      colorScheme: null,
      // `env` replaces the environment, so pass the rest of it on.
      env: {
        ...process.env,
        ORIEL_E2E: '1',
        ORIEL_USER_DATA_DIR: path.join(profile, 'data'),
        ORIEL_DOWNLOADS_DIR: path.join(profile, 'downloads'),
      },
    });
    await use(app);
    await app.close();
  },

  uiErrors: async ({ app }, use) => {
    const errors: string[] = [];
    const listen = (page: Page): void => {
      if (!UI.test(page.url())) {
        return;
      }
      page.on('pageerror', (error) => errors.push(`uncaught: ${error.message}`));
      page.on('console', (message) => {
        if (message.type() === 'error') {
          errors.push(`console: ${message.text()}`);
        }
      });
    };
    app.windows().forEach(listen);
    app.on('window', listen);
    await use(errors);
  },

  ui: async ({ app, uiErrors: _uiErrors }, use) => {
    const ui = await pageByUrl(app, UI);
    await ui.waitForSelector('ori-root [role="tab"]');
    await use(ui);
  },
});

export { expect } from '@playwright/test';
