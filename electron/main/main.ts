/**
 * The main process. It owns every piece of browser state; the window UI renders snapshots of it and sends
 * intents back. Start-up order matters and is fixed here: scheme privileges, sandbox and paths before the app
 * is ready; services, guards and the first window after.
 */
import { app, type NativeImage, nativeImage, nativeTheme, protocol, screen } from 'electron';
import { mkdirSync, watch } from 'node:fs';
import path from 'node:path';
import { type AiModelState, type AiState, ORIEL_SCHEME, type OrielPlatform } from '@oriel/contract';
import { createQuitHold } from './app/quit-hold';
import { BUILT_IN_FILES, builtInExtensions, createServices, shippedModels } from './app/services';
import { installAppMenu } from './commands/app-menu';
import { createCommandRunner } from './commands/run-command';
import { isAutomationUrl } from './automation/tab-door';
import { readBuiltInFiles } from './extensions/built-ins';
import { SMOKE_EXTENSION, smokeExtension } from './extensions/extension-smoke';
import { extensionRun, hostStartOf } from './extensions/extensions';
import { openExtensionHost } from './extensions/host-view';
import { GLOBAL_TIMERS } from './ipc/throttle';
import { ICONS_FOLDER, isPackaged, UI_ROOT } from './paths';
import { openStorage } from './persistence/storage';
import { watchSignIn } from './prompts/sign-in';
import { guardClientCertificates } from './security/client-certificates';
import { guardAllWebContents } from './security/web-contents-guard';
import type { Services } from './services';
import { createSessionKeeper, type SessionKeeper } from './session-restore/session-keeper';
import { browserUserAgent } from './sessions/user-agent';
import { readEngineBinary } from './translation/engine-pin';
import { openEngineView, openReaderView } from './translation/engine-view';
import { createPageSource } from './translation/page-source';
import { readReaderBinary } from './translation/pictures/reader-pin';
import {
  smokeReader,
  smokeTranslation,
  type TranslationSmoke,
} from './translation/translation-smoke';
import { appIcons } from './windows/app-icon';
import type { OrielWindow } from './windows/window';
import { controlOf, createWindowManager, type WindowManager } from './windows/window-manager';

const platform: OrielPlatform =
  process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'windows' : 'linux';
/**
 * `ORIEL_SMOKE=1` is the packaging check: start, wait for the window UI's first render, say so, say which icon
 * this run shows itself, start the engine that runs the language model, say how that went and what became of
 * the models that came with the package, have the engine load the one this computer is offered, and quit. It
 * proves that the packaged files, the `oriel:` protocol, the preload and the bridge all work together, that an
 * icon file is read from where the package keeps it, that the engine's native files load from where the
 * package put them, and that a model the package was given is found, is the file that was listed, and is one
 * the engine reads from where the package keeps it. After that, the translation engine starts once in a view
 * of its own from the files inside the archive, and main reads the page script there; then, once the engine's
 * view has ended, the picture reader starts once in a view of its own from there, on ONNX Runtime's binary and
 * its self-test (`translation/translation-smoke.ts`). Last, the built-in extension `claude`'s host starts once in
 * a view of its own from its files inside the archive, to its `ready` (`extensions/extension-smoke.ts`).
 */
const smoke = process.env['ORIEL_SMOKE'] === '1';
/**
 * The three variables only an unpackaged Oriel takes, read once: a seeded run (`ORIEL_AUTOMATION_SEED`), windows
 * that open behind at the start (`ORIEL_START_BEHIND`) and the tests' built-ins (`ORIEL_EXTENSION_FIXTURES`).
 */
const run = extensionRun(isPackaged(app.isPackaged), process.env);
/**
 * The whole smoke start's limit: three minutes. Its parts run one after another, and on a slow runner the AI
 * part and the licences alone have taken half a minute; then translation may take its own limit of half a
 * minute (`ENGINE_START_MS`) and the picture reader its own of a minute (`READER_START_MS`), each of which ends
 * in a line of its own. This one is for a start that hangs elsewhere.
 */
const SMOKE_TIMEOUT_MS = 180_000;
/** What an engine may be said to compute on, in the smoke start's own line. */
const DEVICE = /^[a-z0-9-]{1,32}$/;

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

// A packaged Oriel takes no debugging switch. Chromium's own would hand any program that can start Oriel its
// pages, cookies and all, and no fuse covers them (the fuses cover Node's `--inspect`), so they are dropped before
// Chromium reads them. What drives a packaged Oriel is an extension the person turned on, through the named
// operations of the automation service, and a program on this computer only through the endpoint, for such an
// extension and after the person's yes. Unpackaged, the end-to-end tests start the app with the switches.
if (isPackaged(app.isPackaged)) {
  for (const name of [
    'remote-debugging-port',
    'remote-debugging-pipe',
    'remote-debugging-address',
    'remote-allow-origins',
  ]) {
    app.commandLine.removeSwitch(name);
  }
}

app.userAgentFallback = browserUserAgent(app.userAgentFallback);
guardAllWebContents();
guardClientCertificates();

/** Development only: `tools/dev.mjs` rebuilds the UI into `dist/browser`; show the new build at once. */
function reloadUiWhenRebuilt(windows: WindowManager): void {
  let timer: NodeJS.Timeout | undefined;
  watch(UI_ROOT, { recursive: true }, () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      for (const window of windows.all()) {
        window.ui.webContents.reloadIgnoringCache();
      }
    }, 250);
  });
}

/** The normal window the person used last: what automation and the endpoint reach. Never a private one. */
function lastNormal(windows: WindowManager): OrielWindow | undefined {
  return windows.all().findLast((window) => !window.profile.private && !window.base.isDestroyed());
}

/** The model in use and where it stands, once nothing is hashing its file any more. `null`: there is none. */
function settledAi(ai: Services['ai']): Promise<AiModelState | null> {
  return new Promise((resolve) => {
    let stop = (): void => undefined;
    const look = (state: AiState): void => {
      const inUse = state.models.find(({ model }) => model.id === state.active) ?? null;
      if (inUse?.status.kind !== 'checking') {
        stop();
        resolve(inUse);
      }
    };
    stop = ai.subscribe(look);
    look(ai.get());
  });
}

/**
 * The second half of the smoke start: whether the engine starts, and what became of the models the package was
 * given. `oriel:smoke:models 1 stories-260k ready` says that one model came with this copy, that this computer
 * is offered it, and that its file hashed to what the package listed. `oriel:smoke:models 0`: none came with it.
 * `oriel:smoke:model-ok stories-260k` then says that the host's engine read that file and has the model in
 * memory: the host is another process than this one, and on a Mac it answers to the system for itself.
 */
async function smokeEngine(ai: Services['ai']): Promise<void> {
  const device = await ai.probe();
  console.log(
    device === null
      ? 'oriel:smoke:ai-failed'
      : `oriel:smoke:ai-ok ${DEVICE.test(device) ? device : 'unknown'}`,
  );
  const inUse = await settledAi(ai);
  const count = shippedModels().length;
  // Only a model that came with Oriel is spoken of. Its id is one the list's rules let through.
  if (inUse?.model.origin !== 'shipped') {
    console.log(`oriel:smoke:models ${count}`);
    return;
  }
  const { model, status } = inUse;
  console.log(`oriel:smoke:models ${count} ${model.id} ${status.kind}`);
  if (status.kind === 'ready') {
    console.log(`oriel:smoke:model-${(await ai.warm()) ? 'ok' : 'failed'} ${model.id}`);
  }
}

/** How long the credits' tab may take to load: a file of 5.6 MB from beside the archive. */
const CREDITS_TIMEOUT_MS = 15_000;

/**
 * The licences' part of the smoke start: how many parts the list that came with the package holds
 * (`oriel:smoke:licences 123`), then the credits opened in a tab as the window UI's request opens them, and
 * `oriel:smoke:credits-ok` once that tab's document has loaded with Chromium's title for it, "Credits": the
 * document beside the archive is the pinned one (`licences/credits.ts`), and a tab loads it from there.
 * `oriel:smoke:credits-failed` otherwise, with the reason on stderr: `oriel:smoke:credits not there` when the
 * app has no credits or not the pinned ones, or a tab's error code with Chromium's words for it
 * (`oriel:smoke:credits -6 ERR_FILE_NOT_FOUND`).
 */
async function smokeLicences(services: Services, windows: WindowManager): Promise<void> {
  const list = services.licences.list();
  console.log(
    `oriel:smoke:licences ${list.groups.reduce((parts, group) => parts + group.entries.length, 0)}`,
  );
  const url = services.licences.creditsUrl();
  const tabs = windows.current()?.tabs;
  if (url === null || tabs === undefined) {
    console.error(`oriel:smoke:credits ${url === null ? 'not there' : 'no window'}`);
    console.log('oriel:smoke:credits-failed');
    return;
  }
  const id = tabs.open(url, { afterId: tabs.activeId() ?? undefined });
  const started = Date.now();
  for (;;) {
    const tab = tabs.state().tabs.find((each) => each.id === id);
    const { kind } = tab?.content ?? { kind: 'gone' };
    if (tab && kind === 'web' && !tab.loading && tab.title === 'Credits') {
      console.log('oriel:smoke:credits-ok');
      return;
    }
    if (!tab || kind !== 'web' || Date.now() - started > CREDITS_TIMEOUT_MS) {
      // What the tab came to, for whoever reads why: an error's code and Chromium's words for it.
      const content = tab?.content;
      const reason =
        content?.kind === 'error'
          ? `${content.code} ${content.description}`
          : `${kind}, ${tab?.loading ? 'loading' : 'loaded'}, title ${JSON.stringify(tab?.title)}`;
      console.error(`oriel:smoke:credits ${reason}`);
      console.log('oriel:smoke:credits-failed');
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/**
 * The icon this run shows itself, as a picture: the system has Oriel's icon wherever a package can carry it,
 * and a run fills in the rest (`windows/app-icon.ts`). A file that is missing or is no picture gives an empty
 * one, and Electron's own icon stays where it is.
 */
/** Prints what a part of the smoke start said: its lines on stdout, its notes on stderr. */
function say({ lines, notes }: TranslationSmoke): void {
  for (const line of lines) {
    console.log(line);
  }
  for (const note of notes) {
    console.error(note);
  }
}

function ownIcon(): { readonly where: 'window' | 'dock'; readonly image: NativeImage } | null {
  const { window, dock } = appIcons(platform, isPackaged(app.isPackaged));
  const [where, name] = window !== null ? (['window', window] as const) : (['dock', dock] as const);
  return name === null
    ? null
    : { where, image: nativeImage.createFromPath(path.join(ICONS_FOLDER, name)) };
}

async function start(): Promise<void> {
  await app.whenReady();
  if (smoke) {
    setTimeout(() => {
      console.error('oriel:smoke:timeout');
      app.exit(1);
    }, SMOKE_TIMEOUT_MS);
  }
  const icon = ownIcon();
  const shown = icon !== null && !icon.image.isEmpty();
  if (shown && icon.where === 'dock') {
    app.dock?.setIcon(icon.image);
  }

  // The built-in extensions, each held to the index the build wrote, before anything can ask for one.
  const builtIns = await builtInExtensions(run);

  // The services, the saved session and the windows need each other: the windows are made first, and look the
  // others up late.
  const windows: WindowManager = createWindowManager({
    platform,
    icon: shown && icon.where === 'window' ? icon.image : null,
    services: () => services,
    session: () => session,
    workAreas: () => screen.getAllDisplays().map((display) => display.workArea),
    runCommand: (id, window, from) => runCommand(id, window, from),
    // The automation service, as every window reads it: one source for the gate, Stop and what each window shows.
    control: () => controlOf(services.automation, run.seeded),
    // `ORIEL_START_BEHIND`, read only by an unpackaged Oriel (`extensionRun`): no window takes the keyboard.
    startBehind: run.behind,
    onUiReady() {
      if (smoke) {
        console.log('oriel:smoke:ok');
        if (icon !== null) {
          // `0x0`: the file was not there, or was no picture.
          const { width, height } = icon.image.getSize();
          console.log(`oriel:smoke:icon ${icon.where} ${width}x${height}`);
        }
        // Translation's part comes last, so that nothing else starts beside its engine view, and the picture
        // reader's after it, once the engine's view has ended. What each says is printed before the next starts.
        void smokeEngine(services.ai)
          .then(() => smokeLicences(services, windows))
          .then(() =>
            smokeTranslation({
              wasm: () => readEngineBinary({ scripted: false }),
              open: openEngineView,
              pageScript: createPageSource(),
              now: GLOBAL_TIMERS.now,
              timers: GLOBAL_TIMERS,
            }),
          )
          .then(say)
          .then(() =>
            smokeReader({
              wasm: () => readReaderBinary({ scripted: false }),
              open: openReaderView,
              now: GLOBAL_TIMERS.now,
              timers: GLOBAL_TIMERS,
            }),
          )
          .then(say)
          .then(() => {
            // From the files inside the archive alone: a packaged run reads no tests' folder.
            const claude = builtIns.find(({ manifest }) => manifest.id === SMOKE_EXTENSION) ?? null;
            return smokeExtension({
              start: claude === null ? null : hostStartOf(claude.manifest, []),
              files: () =>
                claude === null ? Promise.resolve(null) : readBuiltInFiles(BUILT_IN_FILES, claude),
              open: (files) => openExtensionHost(SMOKE_EXTENSION, files),
              now: GLOBAL_TIMERS.now,
              timers: GLOBAL_TIMERS,
            });
          })
          .then(say)
          .then(() => app.quit());
      }
    },
  });
  const storage = openStorage(path.join(app.getPath('userData'), 'oriel'));
  const services: Services = createServices({
    storage,
    ownerOf: (contents) => windows.ownerOf(contents),
    notify: (notice, isPrivate) => windows.notify(notice, isPrivate),
    extensions: { run, builtIns },
    platform,
    windows: {
      openTab(windowId, url, background) {
        // `http:` and `https:` alone; the tab controller then holds the address to the one address policy.
        const window = windowId === null ? lastNormal(windows) : windows.byId(windowId);
        if (!isAutomationUrl(url) || !window || window.profile.private) {
          return null;
        }
        return window.tabs.open(url, {
          background,
          afterId: window.tabs.activeId() ?? undefined,
        });
      },
      openEmpty(windowId, background) {
        // The tab controller's own new tab, as the person's new-tab command opens it: never an address of the caller's.
        const window = windowId === null ? lastNormal(windows) : windows.byId(windowId);
        if (!window || window.profile.private) {
          return null;
        }
        return window.tabs.open(undefined, {
          background,
          afterId: window.tabs.activeId() ?? undefined,
        });
      },
      lastWindow() {
        const window = lastNormal(windows);
        return window ? String(window.base.id) : null;
      },
      ask: (question, signal) =>
        lastNormal(windows)?.ask(question, signal) ?? Promise.resolve(null),
      windowIdOf(contents) {
        const window = windows.windowOf(contents);
        return window && !window.base.isDestroyed() ? String(window.base.id) : undefined;
      },
    },
  });
  // What the last run left is read here, before this run has a window to write about.
  const session: SessionKeeper = createSessionKeeper({
    file: storage.file('session'),
    windows: () => windows.snapshots(),
    keepsTabs: () => services.settings.get().restoreTabs,
  });
  // "Continue where you left off" may have been turned on or off: the tabs are kept from now on, or dropped.
  services.settings.subscribe(() => session.changed());
  // Leaving the browser goes the long way round: `before-quit`, below, writes what is to be kept first.
  const quit = (): void => app.quit();
  const runCommand = createCommandRunner({ services, windows, quit });
  watchSignIn({ prompts: services.prompts, ownerOf: (contents) => windows.ownerOf(contents) });

  // Light, dark or as the system has it. Electron applies the choice to every page too: a site that follows
  // `prefers-color-scheme` follows the browser, as people expect of one.
  const applyAppearance = (): void => {
    nativeTheme.themeSource = services.settings.get().appearance;
  };
  applyAppearance();
  services.settings.subscribe(applyAppearance);

  installAppMenu({
    platform,
    appName: app.getName(),
    windows,
    settings: services.settings,
    runCommand,
    quit,
  });

  // "Continue where you left off": each window of the last run, where it was, with its tabs. The one used last
  // is the last of them, and the only one that takes the keyboard. In a run that starts behind
  // (`ORIEL_START_BEHIND`), none of the windows it opens at its start takes the keyboard.
  const left = session.saved?.windows ?? [];
  for (const [at, { tabs, ...place }] of left.entries()) {
    try {
      windows.open({ place, tabs, behind: run.behind || at < left.length - 1 });
    } catch (error) {
      // One window that cannot be made keeps neither the others nor the browser from opening.
      console.error('Oriel: a window of the last session could not be opened.', error);
    }
  }
  if (!windows.all().length) {
    // One window, where the last one was.
    windows.open(run.behind ? { behind: true } : undefined);
  }
  app.on('activate', () => {
    if (!windows.all().length) {
      windows.open();
    }
  });
  app.on('second-instance', () => {
    const window = windows.current();
    if (!window) {
      windows.open();
      return;
    }
    if (window.base.isMinimized()) {
      window.base.restore();
    }
    window.base.focus();
  });

  // Quitting waits for whatever is still to be written, however often it is asked for meanwhile.
  const holdsQuit = createQuitHold({
    save: async () => {
      // The windows are still open: as they are now is how the next run finds them.
      session.quitting();
      // Meanwhile programs at the endpoint hear `quitting`, and its socket, folder and document go.
      await Promise.all([storage.flush(), services.endpoint.close().catch(() => undefined)]);
    },
    quit,
    failed: (error) => console.error('Oriel: the last changes were not saved.', error),
  });
  app.on('before-quit', (event) => {
    if (holdsQuit()) {
      event.preventDefault();
    }
  });
  // Every window has closed by now, so nothing is left to record a visit.
  app.on('will-quit', () => services.close());

  if (__ORIEL_DEV__) {
    reloadUiWhenRebuilt(windows);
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
