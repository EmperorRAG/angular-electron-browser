// End-to-end tests: Playwright starts the real app (the production build, unpackaged) and drives it.
// Run `npm run build` first; `npm run e2e` does not build.
import { defineConfig } from '@playwright/test';

const CI = !!process.env['CI'];
const PORT = Number(process.env['ORIEL_FIXTURE_PORT'] ?? 4310);

export default defineConfig({
  testDir: './e2e/specs',
  outputDir: './test-results',
  // One app at a time: the tests share one screen and one keyboard focus.
  workers: 1,
  fullyParallel: false,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: CI ? [['github'], ['list']] : 'list',
  webServer: {
    command: 'node tools/fixture-server.mjs',
    url: `http://127.0.0.1:${PORT}/__ready`,
    reuseExistingServer: !CI,
  },
});
