// npm start — the browser in development.
//
// Watch builds run side by side: the window UI (ng build --watch, into dist/browser), and every bundle of
// tools/electron-build.mjs (esbuild: the main process, the two preloads, the AI host and the page script into
// dist/electron, the translation engine's page into dist/engines). The app starts once all of them have built. It
// loads the UI from oriel://chrome/ exactly as a packaged app does (never from a dev server), reloads the UI when
// dist/browser changes, and restarts when any of those bundles changes.
//
// Before the app first starts, tools/licences.mjs writes the list of licences that the licences page shows, as
// `npm run build` does. The UI's watch build lists its packages for it (--extract-licenses), which the
// development configuration does not do by itself.
import { spawn, spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { targets, watch } from './electron-build.mjs';

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const startedAt = Date.now();
/** What the UI's build writes before the app may start: the UI, and the list of the packages it holds. */
const UI_FILES = ['dist/browser/index.html', 'dist/browser/3rdpartylicenses.txt'];

const ng = spawn(
  process.execPath,
  [
    require.resolve('@angular/cli/bin/ng'),
    'build',
    'browser',
    '--configuration',
    'development',
    '--extract-licenses',
    '--watch',
  ],
  { stdio: 'inherit' },
);

let app;
let restarting = false;
let stopping = false;
const built = new Set();
const bundles = Object.keys(targets(true)).length;

function uiIsBuilt() {
  try {
    // Not a build left over from an earlier run.
    return UI_FILES.every((file) => statSync(file).mtimeMs >= startedAt);
  } catch {
    return false;
  }
}

/** The list the licences page shows. Without it the page says that this build has none, and the app runs on. */
function writeLicences() {
  const run = spawnSync(process.execPath, ['tools/licences.mjs'], { stdio: 'inherit' });
  if (run.status !== 0) {
    console.warn('dev: the licences page has no list in this run.');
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
  if (!app && !stopping && built.size === bundles && uiIsBuilt()) {
    writeLicences();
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
