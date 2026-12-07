/**
 * The main process. It owns every piece of browser state; the window UI renders snapshots of it and sends
 * intents back. Start-up order matters and is fixed here: scheme privileges, sandbox and paths before the app
 * is ready; sessions, guards and the first window after.
 */
import { app, Menu, protocol } from 'electron';
import { mkdirSync, watch } from 'node:fs';
import { ORIEL_SCHEME, type OrielPlatform } from '@oriel/contract';
import { UI_ROOT } from './paths';
import { guardAllWebContents } from './security/web-contents-guard';
import { createSessions, type Sessions } from './sessions/sessions';
import { browserUserAgent } from './sessions/user-agent';
import { createOrielWindow, type OrielWindow } from './windows/window';

const platform: OrielPlatform =
  process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'windows' : 'linux';
const windows = new Set<OrielWindow>();
/**
 * `ORIEL_SMOKE=1` is the packaging check: start, wait for the window UI's first render, say so and quit.
 * It proves that the packaged files, the `oriel:` protocol, the preload and the bridge all work together.
 */
const smoke = process.env['ORIEL_SMOKE'] === '1';
const SMOKE_TIMEOUT_MS = 20_000;

// `oriel:` behaves like https: real origins, relative addresses, a secure context. It gets no way round the
// content security policy, no service workers and no cross-origin access.
protocol.registerSchemesAsPrivileged([
  { scheme: ORIEL_SCHEME, privileges: { standard: true, secure: true } },
]);
app.enableSandbox();

// Tests, and anyone who wants a second profile, point the app at their own folders.
for (const [name, variable] of [
  ['userData', 'ORIEL_USER_DATA_DIR'],
  ['downloads', 'ORIEL_DOWNLOADS_DIR'],
] as const) {
  const folder = process.env[variable];
  if (folder) {
    mkdirSync(folder, { recursive: true });
    app.setPath(name, folder);
  }
}

app.userAgentFallback = browserUserAgent(app.userAgentFallback);
guardAllWebContents();

function openWindow(sessions: Sessions): OrielWindow {
  const window = createOrielWindow({
    sessions,
    platform,
    onClosed: (closed) => windows.delete(closed),
    onUiReady: () => {
      if (smoke) {
        console.log('oriel:smoke:ok');
        app.quit();
      }
    },
  });
  windows.add(window);
  return window;
}

/** Development only: `tools/dev.mjs` rebuilds the UI into `dist/browser`; show the new build at once. */
function reloadUiWhenRebuilt(): void {
  let timer: NodeJS.Timeout | undefined;
  watch(UI_ROOT, { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      for (const window of windows) {
        window.ui.webContents.reloadIgnoringCache();
      }
    }, 250);
  });
}

async function start(): Promise<void> {
  await app.whenReady();
  if (smoke) {
    setTimeout(() => {
      console.error('oriel:smoke:timeout');
      app.exit(1);
    }, SMOKE_TIMEOUT_MS);
  }
  const sessions = createSessions();

  // macOS needs the Edit menu for copy and paste to work at all. The full menu comes from the command table.
  Menu.setApplicationMenu(
    platform === 'mac'
      ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }])
      : null,
  );

  openWindow(sessions);
  app.on('activate', () => {
    if (!windows.size) {
      openWindow(sessions);
    }
  });
  app.on('second-instance', () => {
    const [first] = windows;
    if (!first) {
      openWindow(sessions);
      return;
    }
    if (first.base.isMinimized()) {
      first.base.restore();
    }
    first.base.focus();
  });

  if (__ORIEL_DEV__) {
    reloadUiWhenRebuilt();
  }
}

app.on('window-all-closed', () => {
  if (platform !== 'mac') {
    app.quit();
  }
});

if (app.requestSingleInstanceLock()) {
  start().catch((error: unknown) => {
    console.error('Oriel could not start.', error);
    app.exit(1);
  });
} else {
  app.quit();
}
