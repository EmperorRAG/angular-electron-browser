// npm start — the browser in development.
//
// Three watch builds run side by side: the window UI (ng build --watch, into dist/browser), the main process and
// the preload (esbuild, into dist/electron). The app starts once all three have built. It loads the UI from
// oriel://chrome/ exactly as a packaged app does (never from a dev server), reloads the UI when dist/browser
// changes, and restarts when the main process or the preload changes.
import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { watch } from './electron-build.mjs';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const startedAt = Date.now();
const UI_ENTRY = 'dist/browser/index.html';

const ng = spawn(
  process.execPath,
  [
    require.resolve('@angular/cli/bin/ng'),
    'build',
    'browser',
    '--configuration',
    'development',
    '--watch',
  ],
  { stdio: 'inherit' },
);

let app;
let restarting = false;
let stopping = false;
const built = new Set();

function uiIsBuilt() {
  try {
    return statSync(UI_ENTRY).mtimeMs >= startedAt; // not a build left over from an earlier run
  } catch {
    return false;
  }
}

function launch() {
  app = spawn(electronBinary, ['.'], { stdio: 'inherit' });
  app.on('exit', (code) => {
    if (restarting) {
      restarting = false;
      launch();
    } else {
      stop(code ?? 0);
    }
  });
}

function startWhenReady() {
  if (!app && !stopping && built.size === 2 && uiIsBuilt()) {
    launch();
  }
}

const stopWatching = await watch((name, result) => {
  if (result.errors.length) {
    return;
  }
  built.add(name);
  if (app) {
    restarting = true;
    app.kill();
  } else {
    startWhenReady();
  }
});

const waitingForUi = setInterval(() => {
  if (uiIsBuilt()) {
    clearInterval(waitingForUi);
    startWhenReady();
  }
}, 250);

function stop(code) {
  if (stopping) {
    return;
  }
  stopping = true;
  clearInterval(waitingForUi);
  ng.kill();
  app?.kill();
  void stopWatching().finally(() => process.exit(code));
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
ng.on('exit', (code) => stop(code ?? 1));
