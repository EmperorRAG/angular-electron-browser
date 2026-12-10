import {
  BaseWindow,
  dialog,
  type Input,
  type NativeImage,
  nativeTheme,
  screen,
  WebContentsView,
} from 'electron';
import {
  type BookmarksState,
  type CommandId,
  type EventChannel,
  type Events,
  type InternalPage,
  internalUrl,
  NEW_TAB_URL,
  NO_PICTURES,
  type NoticeEvent,
  type OrielPlatform,
  type ExtensionsState,
  type PromptsState,
  SHELL_URL,
  type TabsState,
  type WindowState,
} from '@oriel/contract';
import { movesFocus } from '../commands/key-match';
import { createReservedMatcher } from '../commands/shortcuts';
import { buildPageMenu } from '../context-menu/page-menu';
import { ADD_BUTTON, NOT_ADD_BUTTON } from '../ai/own-models';
import { CANCEL_BUTTON, OPEN_BUTTON, openQuestion } from '../downloads/open-question';
import { withBookmarkIcons } from '../favicons/bookmark-icons';
import { createPublisher } from '../ipc/publisher';
import { type InvokeGate, registerInvokeHandlers } from '../ipc/register';
import {
  type CommandOutcome,
  UI_METHODS,
  type ViewDoor,
  type UiMethod,
  type WindowDoor,
} from '../automation/doors';
import { createViewDoor } from '../automation/view-door';
import { PRELOAD_PATH } from '../paths';
import type { AddAsk, Profile, Services } from '../services';
import {
  keptMaximized,
  type SavedBounds,
  type SavedWindow,
} from '../session-restore/saved-session';
import { LEAVE_BUTTON, leaveQuestion, STAY_BUTTON } from '../tabs/leave-question';
import { keptOfTabs } from '../session-restore/kept-tabs';
import { createTabController, type TabController, type TabRecord } from '../tabs/tab-controller';
import { permissionOrigin } from '../permissions/origin';
import { createFullscreenNotice, isPointerPress, isPress } from './fullscreen-notice';
import type { Ask } from '../extensions/types';
import type { LoadAsk } from '../extensions/folder-types';
import { extensionsOf } from './extensions-slice';
import { languagesOf } from './languages-slice';
import { MIN_WINDOW } from './layout';
import { createPageArea } from './page-area';
import { createUiWait } from './ui-wait';
import {
  answerOf,
  createUiFocusHold,
  createWindowDoor,
  keyAction,
  questionBox,
  type WindowControl,
} from './window-door';
import { createWindowHandlers } from './window-ipc';

export interface OrielWindow {
  readonly base: BaseWindow;
  /** The window UI: the Angular shell at `oriel://chrome/`. */
  readonly ui: WebContentsView;
  readonly tabs: TabController;
  readonly profile: Profile;
  /** Has the window UI carry out a command. The UI takes keyboard focus first: these commands all need it. */
  sendCommand(id: CommandId, from: 'page' | 'ui'): void;
  /** Says something in the window's snack bar. */
  notify(notice: NoticeEvent): void;
  /** Shows one of Oriel's own pages: in the tab that has it, in place of a new tab page, or in a new tab. */
  openInternal(page: InternalPage): void;
  /**
   * A menu or a dialog of the window UI, or a question of the system's own on this window, is open and has the
   * keyboard. Until it closes, a shortcut does nothing: the tab it would close or leave is out of reach behind
   * what is open.
   */
  isModal(): boolean;
  /** Puts the window in full screen, or takes it out. */
  toggleFullscreen(): void;
  /** The window as a saved session keeps it: where it is, and each tab with its history. */
  snapshot(): SavedWindow;
  /**
   * A question in a box of the system's on this window, which counts among its questions (`isModal`) and goes
   * when the window closes. `null`: nobody answered (the signal aborted, the window is gone or closed).
   */
  readonly ask: Ask;
  /** What the classes of `contract/person-only.ts` are enforced with in this window, requests and commands. */
  readonly gate: InvokeGate;
  /**
   * Whether a press in the window's own interface may load `url` (the address bar, a bookmark, a link on one of
   * Oriel's pages, Home): any address while no extension controls the window; else one of Oriel's own pages, or a
   * site its controller may use (`Automation.mayOpen`). A private window is never controlled.
   */
  mayOpen(url: string): boolean;
  /** The window's door for the automation service; `null` for a private window, which never gets one. */
  door(): WindowDoor | null;
  /** Stops every extension's control: never asked about, never refused. */
  stopControl(): void;
  /** Publishes the window's control state (`WindowState.control`) anew: the window manager calls it. */
  publishControl(): void;
}

export interface WindowDeps {
  readonly services: Services;
  readonly profile: Profile;
  readonly platform: OrielPlatform;
  /** The window's icon, where the system has none for it (`app-icon.ts`). */
  readonly icon: NativeImage | null;
  readonly runCommand: (id: CommandId, window: OrielWindow, from: 'page' | 'ui') => CommandOutcome;
  /** Opens another window, for an address a page's menu sends there. */
  readonly openWindow: (options: WindowOptions & { readonly private: boolean }) => void;
  readonly onFocused: (window: OrielWindow) => void;
  /** Something a saved session keeps of the window has changed: its tabs, a page it shows, where it is. */
  readonly onChanged: (window: OrielWindow) => void;
  /** The window is about to close, with its tabs still in it. */
  readonly onClosing: (window: OrielWindow) => void;
  readonly onClosed: (window: OrielWindow) => void;
  /** The window is on the screen for the first time. */
  readonly onShown?: (window: OrielWindow) => void;
  /** The window UI has rendered for the first time. */
  readonly onUiReady?: () => void;
  /** The automation service, as far as a window reads it (`NO_WINDOW_CONTROL` when there is none). */
  readonly control: () => WindowControl;
}

/** Where a window opens, and how: as one was left. */
export interface WindowPlace {
  /** `null`: the default place and size. */
  readonly bounds: SavedBounds | null;
  readonly maximized: boolean;
  readonly fullscreen?: boolean;
}

export interface WindowOptions {
  /** What the first tab shows. Without it: the homepage, or the new tab page. */
  readonly url?: string;
  /** Without it: the default place and size. */
  readonly place?: WindowPlace | null;
  /** The tabs to open in place of the first tab: a session that comes back. */
  readonly tabs?: readonly TabRecord[];
  /**
   * The window opens without taking the keyboard: one of several that come back, and not the one used last.
   */
  readonly behind?: boolean;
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
export function createOrielWindow(deps: WindowDeps, options: WindowOptions = {}): OrielWindow {
  const { services, profile } = deps;
  const mac = deps.platform === 'mac';
  const chromeNow = (): (typeof CHROME)['light' | 'dark'] =>
    nativeTheme.shouldUseDarkColors ? CHROME.dark : CHROME.light;
  const chrome = chromeNow();

  const place = options.place ?? null;
  const base = new BaseWindow({
    width: 1280,
    height: 840,
    ...place?.bounds,
    minWidth: MIN_WINDOW.width,
    minHeight: MIN_WINDOW.height,
    show: false,
    title: 'Oriel',
    ...(deps.icon ? { icon: deps.icon } : {}),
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
      session: services.uiSession,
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
  if (!mac) {
    // The application menu is there for its shortcuts. Windows and Linux would draw it as a bar in the window;
    // Oriel's own menu, at the end of the toolbar, takes its place.
    base.setMenuBarVisibility(false);
  }

  const area = createPageArea(base.contentView, ui);
  area.layout();
  base.contentView.on('bounds-changed', () => area.layout());

  function emit<K extends EventChannel>(channel: K, payload: Events[K]): void {
    if (!ui.webContents.isDestroyed()) {
      ui.webContents.send(`event:${channel}`, payload);
    }
  }

  // Full screen has two owners. The person can put the window there (the command; on macOS also the green
  // button). A page can take the whole screen for itself, and Electron then puts the window in full screen for
  // it. Only the first kind stays when a page gives the screen back.
  let pageFullscreen = false;
  let ownFullscreen = false;
  // A page that takes the screen is given a notice of it, which names whose page it is and goes at the person's
  // next press (`fullscreen-notice.ts`). The window UI draws it, in a view no larger than the notice.
  const notice = createFullscreenNotice();
  let noticeOrigin: string | null = null;
  // For the notice the UI's view changes its size behind the page, and comes into sight when the UI has drawn
  // itself for the new one (`layout:drawn`). This waits for that with the page area.
  const uiWait = createUiWait({
    area,
    setThrottling: (allowed) => {
      if (!ui.webContents.isDestroyed()) {
        ui.webContents.setBackgroundThrottling(allowed);
      }
    },
  });
  /**
   * The window was maximized when it last said so itself. Minimized or in full screen it says that it is not,
   * whatever it goes back to (`keptMaximized`).
   */
  let maximized = false;

  /** How automation names this window (`WindowDoor.windowId`). */
  const windowId = String(base.id);
  /**
   * Whether an extension controls this window's own interface now (`ControlState.window`), read from the one source
   * every window reads (`deps.control()`); the window manager's subscription publishes it anew (`publishControl`).
   */
  const controlled = (): boolean => deps.control().control(windowId).window !== null;
  const extensionsShown = (): ExtensionsState =>
    extensionsOf(services.extensions.get(), { private: profile.private, controlled: controlled() });

  const windowState = (): WindowState => {
    const fullscreen = base.isFullScreen();
    return {
      platform: deps.platform,
      private: profile.private,
      focused: base.isFocused(),
      fullscreen,
      pageFullscreen,
      fullscreenNotice: notice.showing ? { origin: noticeOrigin } : null,
      viewChange: area.viewChange,
      titleBar: fullscreen
        ? { start: 0, end: 0 }
        : mac
          ? { start: MAC_BUTTONS_WIDTH, end: 0 }
          : { start: 0, end: CAPTION_BUTTONS_WIDTH },
      backdrop: 'transparent',
      control: deps.control().control(windowId),
    };
  };

  // Prompts of every window share one queue; a window's UI hears only about its own tabs'.
  const ownPrompts = (all: PromptsState): PromptsState => ({
    prompts: all.prompts.filter((prompt) => tabs.has(prompt.tabId)),
  });

  // Bookmarks carry the icon of their site as the normal profile last saw it, in a private window too.
  const bookmarksShown = (): BookmarksState =>
    withBookmarkIcons(services.bookmarks.get(), (url) => services.favicons.ofPage(url));

  const publisher = createPublisher(
    {
      window: windowState(),
      tabs: NO_TABS,
      bookmarks: bookmarksShown(),
      downloads: profile.downloads.get(),
      prompts: { prompts: [] },
      settings: services.settings.get(),
      sitePermissions: profile.permissions.get(),
      ai: services.ai.get(),
      languages: languagesOf(services.translation, services.pictures, profile.private),
      extensions: extensionsShown(),
    },
    (event) => emit('state', event),
  );
  const publishWindow = (): void => publisher.set('window', windowState());
  const publishExtensions = (): void => publisher.set('extensions', extensionsShown());

  /** The person pressed a key or a pointer, in the page that has the screen or on the notice of it. */
  const pressed = (): void => {
    if (notice.press(performance.now())) {
      area.setNotice(false);
      uiWait.sync();
      publishWindow();
    }
  };

  /**
   * The window UI's view door: automation's way into the window's own interface, and its marks of the input it
   * sends, which the UI's `input-event` reads. A private window's is never handed to anything.
   */
  const uiDoor = createViewDoor({
    view: ui,
    methods: UI_METHODS,
    keepDrawing: () => uiWait.keepDrawing(),
  });
  /**
   * A command's wish for the UI's keyboard: at once in the window the person works in, else held back for the
   * window's focus, as one hold with the tab controller's keyboard: the later of a command's wish and a page's
   * wins (AM-6).
   */
  const uiFocus = createUiFocusHold({
    windowFocused: () => !base.isDestroyed() && base.isFocused(),
    focusUi: () => {
      if (!ui.webContents.isDestroyed()) {
        ui.webContents.focus();
      }
    },
    // The tab controller is made below; the hold reads it only once a command has come.
    claim: () => tabs.keyboardWantsUi(),
    uiHolds: () => tabs.keyboardHolder() === 'ui',
  });

  let modal = false;
  /** The questions of the system's own that are open on this window. Each entry ends its question with a no. */
  const questions = new Set<() => void>();
  /**
   * Puts a question in a dialog of the system's own on this window, and resolves with its answer. `none` is the
   * answer nobody gave: when the window is gone, when it closes and takes its question with it, and when the
   * dialog fails.
   */
  const asked = <T>(none: T, open: () => Promise<T>): Promise<T> => {
    if (base.isDestroyed()) {
      return Promise.resolve(none);
    }
    return new Promise<T>((resolve) => {
      const dismiss = (): void => resolve(none);
      questions.add(dismiss);
      Promise.resolve()
        .then(open)
        .catch(() => none)
        .then((answer) => {
          questions.delete(dismiss);
          resolve(answer);
        });
    });
  };
  /**
   * Asks whether a downloaded file of a kind that can run programs is to be opened, in a dialog of the system's
   * own on this window. It is not one of the window UI's dialogs: whether such a file runs must not hang on
   * what the UI draws, or leaves out. Cancel is what Enter and Escape choose.
   */
  const confirmOpen = (fileName: string): Promise<boolean> => {
    const { message, detail, buttons } = openQuestion(fileName);
    return asked(false, () =>
      dialog
        .showMessageBox(base, {
          type: 'warning',
          message,
          detail,
          buttons: [...buttons],
          defaultId: CANCEL_BUTTON,
          cancelId: CANCEL_BUTTON,
          noLink: true,
        })
        .then(({ response }) => response === OPEN_BUTTON),
    );
  };
  /**
   * A question about extensions, or a vouched request, in a box of the system's on this window, which is always
   * its parent (`signal` does not work on macOS without one). No is the default and what Escape chooses. It counts
   * among the window's questions while it is open, so automation sends the window nothing meanwhile, and it goes
   * with the window. Nothing of the answer is kept.
   */
  const ask: Ask = (question, signal) =>
    asked<Awaited<ReturnType<Ask>>>(null, () =>
      signal?.aborted === true
        ? Promise.resolve(null)
        : dialog
            .showMessageBox(base, questionBox(question, signal))
            .then((result) => answerOf(result, signal)),
    );
  /**
   * The two questions about a model file of the person's own, in dialogs of the system's own on this window:
   * which file, and whether the one Oriel has looked into is to be added. The file's path goes to the main
   * process's own code and nowhere else: the window UI never sees it. Cancel is what Enter and Escape choose.
   */
  const addAsk: AddAsk = {
    pick: () =>
      asked(null, () =>
        dialog
          .showOpenDialog(base, {
            title: 'Add a model file',
            // macOS shows no title on such a dialog, and this line in its place.
            message: 'Choose a model file to add',
            buttonLabel: 'Choose',
            filters: [{ name: 'Model files', extensions: ['gguf'] }],
            // One file. And not one for the system's list of recent documents: what a person runs as a
            // model is nobody else's business.
            properties: ['openFile', 'dontAddToRecent'],
          })
          .then(({ canceled, filePaths }) => (canceled ? null : (filePaths[0] ?? null))),
      ),
    confirm: ({ message, detail, buttons }) =>
      asked(false, () =>
        dialog
          .showMessageBox(base, {
            type: 'warning',
            message,
            detail,
            buttons: [...buttons],
            defaultId: NOT_ADD_BUTTON,
            cancelId: NOT_ADD_BUTTON,
            noLink: true,
          })
          .then(({ response }) => response === ADD_BUTTON),
      ),
  };
  /**
   * The two questions of "Load from folder…", in dialogs of the system's own on this window: which folder, and
   * whether the extension Oriel read there is to be loaded. The folder's path stays in main: the window UI never
   * sees it. Cancel is what Enter and Escape choose.
   */
  const loadAsk: LoadAsk = {
    pick: () =>
      asked(null, () =>
        dialog
          .showOpenDialog(base, {
            title: 'Load an extension',
            message: 'Choose the folder of an extension',
            buttonLabel: 'Load',
            properties: ['openDirectory', 'dontAddToRecent'],
          })
          .then(({ canceled, filePaths }) => (canceled ? null : (filePaths[0] ?? null))),
      ),
    confirm: ({ message, detail, yes, no }) =>
      asked(false, () =>
        dialog
          .showMessageBox(base, {
            type: 'warning',
            message,
            detail,
            buttons: [yes, no],
            defaultId: 1,
            cancelId: 1,
            noLink: true,
          })
          .then(({ response }) => response === 0),
      ),
  };
  const reserved = createReservedMatcher(deps.platform);
  /**
   * Carries out a reserved shortcut before the page, or the window UI, sees the key. `true`: the key is used up.
   * Not while a menu or a dialog of the UI, or a question of the system's own, has the keyboard, but for Stop
   * (`control.stop`), which runs whatever is open; and never while a text is being composed (`keyAction`).
   */
  const takeKey = (input: Input, from: 'page' | 'ui'): boolean => {
    const action = keyAction(input, {
      reserved,
      blocked: modal || questions.size > 0,
      fullscreenInUi: false,
    });
    if (action.kind !== 'run') {
      return false;
    }
    deps.runCommand(action.id, window, from);
    return true;
  };

  /** What a saved session keeps of the tabs as they were last published (`keptOfTabs`). */
  let keptTabs = '';
  const tabs = createTabController({
    session: profile.session,
    private: profile.private,
    area,
    history: profile.history,
    favicons: profile.favicons,
    translation: services.translation,
    pictures: services.pictures,
    certificateExceptions: profile.certificateExceptions,
    publish: (state) => {
      publisher.set('tabs', state);
      // Most of what is published is nothing a session keeps: a title, a sound, a search of the page.
      const kept = keptOfTabs(state);
      if (kept !== keptTabs) {
        keptTabs = kept;
        deps.onChanged(window);
      }
    },
    onPageLeft: (tabId) => services.prompts.cancelForTab(tabId),
    windowFocused: () => !base.isDestroyed() && base.isFocused(),
    // How automation names this window, and the service each tab's door goes to: never a private window's.
    windowId,
    ...(profile.private ? {} : { automation: services.automation }),
    // A seeded run's pages are made without their dialogs, and leave without their question (AM-2).
    seeded: deps.control().seeded,
    onKeyboardLeft: (tabId) => {
      // The view that had the keyboard is hidden: without this, every key would go to a page nobody sees. The
      // controller holds this back while the window is behind others (AM-6), and the check stays here too.
      if (!ui.webContents.isDestroyed() && !base.isDestroyed() && base.isFocused()) {
        ui.webContents.focus();
        emit('page', { kind: 'left', tabId });
      }
    },
    onKeyboardEntered: (tabId) => {
      // A page took the keyboard: a command's held wish for the UI's is no longer the last word (AM-6).
      uiFocus.drop();
      emit('page', { kind: 'entered', tabId });
    },
    onPopupBlocked: () => window.notify({ message: 'Pop-up blocked' }),
    onExternal: (request) => services.openExternal(request),
    onKey: (input) => {
      // The person tabs on in the page while one of its questions lies over it: the UI is told, and puts the
      // question aside so that nothing they tab to is hidden under it.
      const tabId = tabs.activeId();
      if (tabId && asking.has(tabId) && movesFocus(input)) {
        emit('page', { kind: 'tabbed', tabId });
      }
      return takeKey(input, 'page');
    },
    onInput: (tabId, input, agent) => {
      // Automation's press is not the person's: it never takes the notice away.
      if (!agent && notice.showing && tabId === tabs.activeId() && isPress(input)) {
        pressed();
      }
    },
    animatesFullscreen: mac,
    confirmLeave: (page) => {
      const { message, detail, buttons } = leaveQuestion(page);
      // The page waits for the answer, so the question cannot be one of the window UI's dialogs.
      const choice = dialog.showMessageBoxSync(base, {
        type: 'question',
        message,
        detail,
        buttons: [...buttons],
        defaultId: STAY_BUTTON,
        cancelId: STAY_BUTTON,
        noLink: true,
      });
      return choice === LEAVE_BUTTON;
    },
    onPageFullscreen: (full, url) => {
      pageFullscreen = full;
      area.setFullPage(full);
      if (full) {
        // Whose page it is: the tab's own site, as a permission would name it. A frame of another site that
        // was let take the screen is not named: the address bar would not name it either.
        noticeOrigin = url === null ? null : permissionOrigin(url);
        notice.enter(performance.now());
        area.setNotice(true);
      } else {
        // The page area has taken the notice away with the screen.
        notice.leave();
      }
      uiWait.sync();
      // Electron takes the window out of full screen when a page gives the screen back by itself. A page that
      // was closed while it had the screen leaves the window there: bring it back, unless the person had put
      // the window in full screen themselves.
      if (!full && !ownFullscreen && base.isFullScreen()) {
        base.setFullScreen(false);
      }
      publishWindow();
    },
    onContextMenu: (tabId, contents, params, origin) => {
      const tab = tabs.state().tabs.find((each) => each.id === tabId);
      const menu = buildPageMenu(contents, params, {
        base,
        origin,
        settings: services.settings,
        private: profile.private,
        webPage: tab?.content.kind === 'web',
        translation: tab?.translation.phase ?? 'none',
        pictures: tab?.pictures ?? NO_PICTURES,
        // Both commands act on the active tab, as they do from the application menu: only while it is still the
        // tab whose page the menu was for.
        runCommand: (id) => {
          if (tabs.activeId() === tabId) {
            deps.runCommand(id, window, 'page');
          }
        },
        openTab: (url, { background }) => tabs.open(url, { background, afterId: tabId }),
        openWindow: (url, options) => deps.openWindow({ url, private: options.private }),
        back: () => tabs.back(tabId),
        forward: () => tabs.forward(tabId),
        reload: () => tabs.reload(tabId),
      });
      // Automation's right-click is offered the menu as data; a person's pops up as always.
      if (menu && services.automation.takesMenu(tabId)) {
        services.automation.offerMenu(tabId, menu.offered);
      } else {
        menu?.popup();
      }
    },
    onEmpty: () => base.close(),
  });

  /** The languages and the picture readers, one slice: either moving on publishes it again. */
  const publishLanguages = (): void =>
    publisher.set(
      'languages',
      languagesOf(services.translation, services.pictures, profile.private),
    );
  let promptIds = '';
  /** The tabs of this window with a question open. */
  let asking: ReadonlySet<string> = new Set();
  const stopListening = [
    services.bookmarks.subscribe(() => publisher.set('bookmarks', bookmarksShown())),
    services.favicons.subscribe(() => publisher.set('bookmarks', bookmarksShown())),
    services.settings.subscribe((value) => publisher.set('settings', value)),
    profile.downloads.subscribe((value) => publisher.set('downloads', value)),
    profile.permissions.subscribe((value) => publisher.set('sitePermissions', value)),
    services.ai.subscribe((value) => publisher.set('ai', value)),
    services.extensions.subscribe(publishExtensions),
    services.translation.languages.subscribe(publishLanguages),
    services.pictures.readers.subscribe(publishLanguages),
    profile.history.subscribe(() => emit('invalidate', { topic: 'history' })),
    services.prompts.subscribe((value) => {
      const own = ownPrompts(value);
      const ids = own.prompts.map((prompt) => prompt.id).join(' ');
      if (ids !== promptIds) {
        promptIds = ids;
        asking = new Set(own.prompts.map((prompt) => prompt.tabId));
        publisher.set('prompts', own);
      }
    }),
  ];

  let shown = false;
  const show = (): void => {
    if (!shown && !base.isDestroyed()) {
      shown = true;
      if (place?.maximized) {
        base.maximize();
      }
      if (options.behind) {
        base.showInactive();
      } else {
        base.show();
      }
      if (place?.fullscreen) {
        ownFullscreen = true;
        base.setFullScreen(true);
      }
      if (!options.behind) {
        ui.webContents.focus();
      }
      deps.onShown?.(window);
    }
  };
  const showAnyway = setTimeout(show, SHOW_ANYWAY_AFTER_MS);

  const window: OrielWindow = {
    base,
    ui,
    tabs,
    profile,
    sendCommand(id, from) {
      if (!ui.webContents.isDestroyed()) {
        // No focus while the window is not focused (AM-6): on macOS it would bring Oriel and the window to the
        // front over the person's other apps. The UI is focused when the window next is, unless a page was
        // wished the keyboard, or took it, after this.
        uiFocus.want();
        emit('command', { id, from });
      }
    },
    notify: (notice) => emit('notice', notice),
    openInternal(page) {
      const state = tabs.state();
      const holder = state.tabs.find(
        (tab) => tab.content.kind === 'internal' && tab.content.page === page,
      );
      const active = state.tabs.find((tab) => tab.id === state.activeId);
      if (holder) {
        tabs.activate(holder.id);
      } else if (active?.content.kind === 'internal' && active.content.page === 'newtab') {
        tabs.navigate(active.id, internalUrl(page));
      } else {
        tabs.open(internalUrl(page), { afterId: active?.id });
      }
    },
    isModal: () => modal || questions.size > 0,
    toggleFullscreen() {
      ownFullscreen = !base.isFullScreen();
      base.setFullScreen(ownFullscreen);
    },
    ask,
    gate: {
      controlled: () => deps.control().control(windowId).window,
      get seeded() {
        return deps.control().seeded;
      },
      asking: () => questions.size > 0,
      ask,
      lastTab: () => {
        const shown = tabs.state().tabs;
        return shown.length === 1 ? (shown[0]?.id ?? null) : null;
      },
    },
    mayOpen: (url) => profile.private || services.automation.mayOpen(windowId, url),
    door: () => windowDoor,
    stopControl: () => deps.control().stop(),
    publishControl() {
      // A window that is closing disposes of its tabs, and the control's change that brings is published to every
      // window, this one too: its base is gone by then, and reading it would throw out of the close.
      if (base.isDestroyed()) {
        return;
      }
      publishWindow();
      publisher.set('extensions', extensionsShown());
    },
    snapshot: () => ({
      // Where the window is when it is neither maximized nor in full screen: where it goes back to from there.
      bounds: base.getNormalBounds(),
      maximized: keptMaximized(
        {
          maximized: base.isMaximized(),
          minimized: base.isMinimized(),
          fullscreen: base.isFullScreen(),
        },
        maximized,
      ),
      // A page that has the whole screen is no reason to open the window that way the next time.
      fullscreen: ownFullscreen && base.isFullScreen(),
      tabs: tabs.records(),
    }),
  };

  /** The UI's view door as automation gets it: its members by name, without the marks that stay here. */
  const uiView: ViewDoor<UiMethod> = {
    protocol: uiDoor.protocol,
    size: () => uiDoor.size(),
    zoom: () => uiDoor.zoom(),
    capture: () => uiDoor.capture(),
    input: (event) => uiDoor.input(event),
    // A picture of a tab whose page area this UI has not measured yet keeps the UI drawing until it does.
    keepDrawing: () => uiWait.keepDrawing(),
  };
  /** The window's door for automation, made once, for a window that is not private alone. */
  const windowDoor: WindowDoor | null = profile.private
    ? null
    : createWindowDoor({
        windowId,
        ui: uiView,
        account: () => area.account(),
        activeTab: () => tabs.activeId(),
        keyboard: () => tabs.keyboardHolder(),
        isModal: () => modal,
        asking: () => questions.size > 0,
        runCommand: (id, from) => deps.runCommand(id, window, from),
        contentSize: () => {
          if (base.isDestroyed()) {
            return { width: 0, height: 0 };
          }
          const [width = 0, height = 0] = base.getContentSize();
          return { width, height };
        },
        workArea: () => {
          if (base.isDestroyed()) {
            return { width: 0, height: 0 };
          }
          const { width, height } = screen.getDisplayMatching(base.getBounds()).workArea;
          return { width, height };
        },
        isFullScreen: () => !base.isDestroyed() && base.isFullScreen(),
        setContentSize: ({ width, height }) => {
          if (!base.isDestroyed()) {
            base.setContentSize(width, height);
          }
        },
        ask,
      });

  registerInvokeHandlers(
    ui.webContents,
    createWindowHandlers({
      window,
      services,
      area,
      snapshot: () => publisher.snapshot(),
      runCommand: (id) => deps.runCommand(id, window, 'ui'),
      confirmOpen,
      addAsk,
      loadAsk,
      ask,
      onDrawn(change) {
        area.setDrawn(change);
        uiWait.sync();
      },
      onOverlay(open, hasKeyboard) {
        if (open) {
          // The window UI has something to show (a menu, a question from the page): a page that has the whole
          // screen gives it back, so that what is asked is seen, and seen to come from the browser.
          tabs.leaveFullscreen();
        }
        area.setRaised(open);
        modal = hasKeyboard;
      },
      onUiReady() {
        show();
        deps.onUiReady?.();
      },
    }),
    window.gate,
  );

  base.on('focus', () => {
    publishWindow();
    deps.onFocused(window);
    // A page that had the keyboard may have been put away while the person was in another window.
    tabs.settleKeyboard();
  });
  base.on('focus', () => {
    // A command that wanted the UI's focus while the window was not focused (AM-6) has it now, after the
    // keyboard's own settle, unless a page was wished the keyboard, or took it, since.
    uiFocus.settle();
  });
  // The UI has the keyboard already: nothing is owed to it.
  ui.webContents.on('focus', () => uiFocus.drop());
  base.on('blur', publishWindow);
  base.on('maximize', () => {
    maximized = true;
  });
  base.on('unmaximize', () => {
    maximized = false;
  });
  for (const moved of ['resize', 'move', 'maximize', 'unmaximize'] as const) {
    // `on` is one signature per event name, and these four take the same listener.
    (base.on as (event: typeof moved, listener: () => void) => void)(moved, () =>
      deps.onChanged(window),
    );
  }
  base.on('close', () => deps.onClosing(window));
  base.on('enter-full-screen', () => {
    // macOS can send a window to full screen from outside the browser (the green button, the Window menu).
    // When a page is the reason, the page has said so before the window gets there. A page that has given the
    // screen back since is no reason either, but then the window is on its way out again, and this is put right
    // when it gets there.
    if (mac && !pageFullscreen) {
      ownFullscreen = true;
    }
    tabs.settleFullscreen(false);
    publishWindow();
    deps.onChanged(window);
  });
  base.on('leave-full-screen', () => {
    ownFullscreen = false;
    tabs.settleFullscreen(true);
    publishWindow();
    deps.onChanged(window);
    // However the window left full screen, a page that had the whole screen has it no longer. Not from within
    // this event: where the window leaves at once (Windows), the page that is the reason is still in the middle
    // of giving the screen back, and would be sent a key it has no use for.
    setImmediate(() => {
      if (!base.isDestroyed()) {
        tabs.leaveFullscreen();
      }
    });
  });

  // The UI is one document for the life of the window: it never navigates, and a reload starts it lowered.
  ui.webContents.on('will-navigate', (event) => event.preventDefault());
  ui.webContents.on('focus', () => tabs.keyboardInUi());
  ui.webContents.on('did-start-loading', () => {
    area.setRaised(false);
    modal = false;
  });
  ui.webContents.on('before-input-event', (event, input) => {
    // A page has the whole screen and the keyboard is here, in the window UI's view: it was in the window's own
    // parts when the page took the screen. Escape gives the screen back all the same, as the notice says. Stop
    // (Shift+Escape) comes before that, and runs whatever is open (`keyAction`).
    const action = keyAction(input, {
      reserved,
      blocked: modal || questions.size > 0,
      fullscreenInUi: pageFullscreen,
    });
    if (action.kind === 'leave-fullscreen') {
      event.preventDefault();
      tabs.leaveFullscreen();
    } else if (action.kind === 'run') {
      event.preventDefault();
      deps.runCommand(action.id, window, 'ui');
    }
  });
  ui.webContents.on('input-event', (_event, input) => {
    // Automation's input, marked by the UI's view door before it was sent, is no press of the person's: it takes no
    // notice away and hands the page no keyboard. The mark is taken for every event, so that none is left over.
    const agent = uiDoor.marks.take(input);
    // While the UI's view is the notice, a pointer press on it is a press like one in the page: after the first
    // half second it takes the notice away. It has also taken the keyboard out of the page, which gets it back
    // at once, so that the next key is the page's again. A key that comes here is no press of the page's
    // (`fullscreen-notice.ts`): it takes no notice away, and hands the page no keyboard.
    if (!agent && notice.showing && isPointerPress(input)) {
      pressed();
      uiFocus.drop();
      tabs.focusPage();
    }
  });
  ui.webContents.loadURL(SHELL_URL).catch((error: unknown) => {
    console.error('Oriel: the window UI did not load.', error);
    show();
  });

  // The system, or the appearance setting, went from light to dark or back: what shows around and before the
  // UI's own paint follows.
  const followTheme = (): void => {
    const { color, symbol: symbolColor } = chromeNow();
    base.setBackgroundColor(color);
    if (!mac) {
      base.setTitleBarOverlay({ color, symbolColor, height: STRIP_HEIGHT });
    }
  };
  nativeTheme.on('updated', followTheme);

  base.on('closed', () => {
    nativeTheme.off('updated', followTheme);
    clearTimeout(showAnyway);
    uiWait.stop();
    for (const dismiss of questions) {
      dismiss();
    }
    questions.clear();
    for (const stop of stopListening) {
      stop();
    }
    for (const tab of tabs.state().tabs) {
      services.prompts.cancelForTab(tab.id);
    }
    tabs.dispose();
    if (!ui.webContents.isDestroyed()) {
      ui.webContents.close();
    }
    deps.onClosed(window);
  });

  if (options.tabs?.length) {
    tabs.openRecords(options.tabs);
  } else {
    tabs.open(options.url ?? (services.settings.get().homepage || NEW_TAB_URL));
  }
  return window;
}
