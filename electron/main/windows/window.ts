import { BaseWindow, nativeTheme, WebContentsView } from 'electron';
import {
  NEW_TAB_URL,
  type OrielPlatform,
  SHELL_URL,
  type TabsState,
  type WindowState,
} from '@oriel/contract';
import { createPublisher } from '../ipc/publisher';
import { registerInvokeHandlers } from '../ipc/register';
import { PRELOAD_PATH } from '../paths';
import type { Sessions } from '../sessions/sessions';
import { createTabController, type TabController } from '../tabs/tab-controller';
import { scaleInsets } from './layout';
import { createPageArea } from './page-area';

export interface OrielWindow {
  readonly base: BaseWindow;
  /** The window UI: the Angular shell at `oriel://chrome/`. */
  readonly ui: WebContentsView;
  readonly tabs: TabController;
}

export interface WindowDeps {
  readonly sessions: Sessions;
  readonly platform: OrielPlatform;
  readonly onClosed: (window: OrielWindow) => void;
  /** The window UI has rendered for the first time. */
  readonly onUiReady?: () => void;
}

/** Height of the tab strip, which is the window's title bar (`--ori-strip-height`). */
const STRIP_HEIGHT = 52;
/** Centres the macOS window buttons in the strip. */
const TRAFFIC_LIGHTS = { x: 16, y: 19 };
/** Room the window buttons take in the strip: at the start on macOS, at the end on Windows and Linux. */
const MAC_BUTTONS_WIDTH = 84;
const CAPTION_BUTTONS_WIDTH = 138;
/** A UI that never reports ready must not leave an invisible app behind. */
const SHOW_ANYWAY_AFTER_MS = 5000;

// `surface-container` and `on-surface-variant` of the light and dark themes (design-system/tokens.json):
// what shows in the title bar before the UI has painted.
const CHROME = {
  light: { color: '#ebefec', symbol: '#3f4945' },
  dark: { color: '#1c201f', symbol: '#dae5e0' },
} as const;

const NO_TABS: TabsState = { tabs: [], activeId: null, canReopenClosed: false };

/**
 * One browser window: a `BaseWindow` holding the UI view (full window, transparent where the page shows) and one
 * native view per tab. A `BrowserWindow` would not do: its own page always paints beneath its child views, so it
 * could never draw a menu over a page.
 */
export function createOrielWindow(
  deps: WindowDeps,
  options: { readonly url?: string } = {},
): OrielWindow {
  const mac = deps.platform === 'mac';
  const chrome = nativeTheme.shouldUseDarkColors ? CHROME.dark : CHROME.light;

  const base = new BaseWindow({
    width: 1280,
    height: 840,
    minWidth: 480,
    minHeight: 360,
    show: false,
    title: 'Oriel',
    backgroundColor: chrome.color,
    titleBarStyle: 'hidden',
    ...(mac
      ? { trafficLightPosition: TRAFFIC_LIGHTS }
      : {
          titleBarOverlay: {
            color: chrome.color,
            symbolColor: chrome.symbol,
            height: STRIP_HEIGHT,
          },
        }),
  });

  const ui = new WebContentsView({
    webPreferences: {
      session: deps.sessions.ui,
      preload: PRELOAD_PATH,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      // The chrome keeps its size; zoom belongs to pages.
      zoomMode: 'disabled',
    },
  });
  ui.setBackgroundColor('#00000000');
  base.contentView.addChildView(ui);

  const area = createPageArea(base.contentView, ui);
  area.layout();
  base.contentView.on('bounds-changed', () => area.layout());

  const windowState = (): WindowState => {
    const fullscreen = base.isFullScreen();
    return {
      platform: deps.platform,
      private: false,
      focused: base.isFocused(),
      fullscreen,
      pageFullscreen: false,
      titleBar: fullscreen
        ? { start: 0, end: 0 }
        : mac
          ? { start: MAC_BUTTONS_WIDTH, end: 0 }
          : { start: 0, end: CAPTION_BUTTONS_WIDTH },
    };
  };

  const publisher = createPublisher({ window: windowState(), tabs: NO_TABS }, (event) => {
    if (!ui.webContents.isDestroyed()) {
      ui.webContents.send('event:state', event);
    }
  });
  const publishWindow = (): void => publisher.set('window', windowState());
  base.on('focus', publishWindow);
  base.on('blur', publishWindow);
  base.on('enter-full-screen', publishWindow);
  base.on('leave-full-screen', publishWindow);

  const tabs = createTabController({
    session: deps.sessions.browsing,
    area,
    publish: (state) => publisher.set('tabs', state),
    onEmpty: () => base.close(),
  });

  let shown = false;
  const show = (): void => {
    if (!shown && !base.isDestroyed()) {
      shown = true;
      base.show();
      ui.webContents.focus();
    }
  };
  const showAnyway = setTimeout(show, SHOW_ANYWAY_AFTER_MS);

  registerInvokeHandlers(ui.webContents, {
    'state:get': () => publisher.snapshot(),
    'ui:ready': () => {
      show();
      deps.onUiReady?.();
    },
    'layout:insets': (insets) =>
      area.setInsets(scaleInsets(insets, ui.webContents.getZoomFactor())),
    'layout:overlay': ({ open }) => area.setRaised(open),
    'focus:page': () => {
      tabs.focusPage();
    },
    'tab:new': (request) => tabs.open(request?.url, { background: request?.background }),
    'tab:close': ({ id }) => tabs.close(id),
    'tab:activate': ({ id }) => tabs.activate(id),
    'tab:move': (move) => tabs.move(move),
    'nav:go': ({ id, url }) => tabs.navigate(id, url),
    'nav:back': ({ id }) => tabs.back(id),
    'nav:forward': ({ id }) => tabs.forward(id),
    'nav:reload': ({ id }) => tabs.reload(id),
    'nav:stop': ({ id }) => tabs.stop(id),
    'command:run': () => undefined,
  });

  // The UI is one document for the life of the window: it never navigates, and a reload starts it lowered.
  ui.webContents.on('will-navigate', (event) => event.preventDefault());
  ui.webContents.on('did-start-loading', () => area.setRaised(false));
  ui.webContents.loadURL(SHELL_URL).catch((error: unknown) => {
    console.error('Oriel: the window UI did not load.', error);
    show();
  });

  const window: OrielWindow = { base, ui, tabs };
  base.on('closed', () => {
    clearTimeout(showAnyway);
    tabs.dispose();
    if (!ui.webContents.isDestroyed()) {
      ui.webContents.close();
    }
    deps.onClosed(window);
  });

  tabs.open(options.url ?? NEW_TAB_URL);
  return window;
}
