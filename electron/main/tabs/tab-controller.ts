import { type Session, type WebContents, WebContentsView } from 'electron';
import {
  activeAfterClose,
  INTERNAL_PAGE_TITLES,
  moveItem,
  NEW_TAB_URL,
  type OriTabMove,
  parseInternalUrl,
  securityOf,
  type TabContent,
  type TabState,
  type TabsState,
} from '@oriel/contract';
import { navigationVerdict } from '../sessions/url-policy';
import type { PageArea } from '../windows/page-area';

export interface TabControllerDeps {
  readonly session: Session;
  readonly area: PageArea;
  /** Called with the new state after every change, at most once per turn of the event loop. */
  readonly publish: (state: TabsState) => void;
  /** The last tab was closed. */
  readonly onEmpty: () => void;
}

export interface TabController {
  /** Opens a tab and returns its id. An address that may not load opens the new tab page instead. */
  open(url?: string, options?: { readonly background?: boolean }): string;
  close(id: string): void;
  /** `false` when there is no such tab. */
  activate(id: string): boolean;
  move(move: OriTabMove): void;
  navigate(id: string, url: string): void;
  back(id: string): void;
  forward(id: string): void;
  reload(id: string): void;
  stop(id: string): void;
  /** Moves keyboard focus into the active tab's page, when a web page is showing. */
  focusPage(): boolean;
  state(): TabsState;
  /** Closes every tab's web contents. The window is going away. */
  dispose(): void;
}

interface Tab {
  readonly id: string;
  readonly view: WebContentsView;
  title: string;
  url: string;
  loading: boolean;
  audible: boolean;
  content: TabContent;
  pendingUrl: string | null;
  /** The person sent this tab somewhere from the address bar: its page takes keyboard focus once it shows. */
  wantsFocus: boolean;
}

/** `ERR_ABORTED`: the load was replaced or became a download. Not a failure to show. */
const ABORTED = -3;

// Pages may not declare parts of themselves a window drag region: Electron honours `app-region` in every page.
const NO_DRAG_REGIONS =
  'html, html * { app-region: no-drag !important; -webkit-app-region: no-drag !important; }';

let created = 0;

function contentFor(url: string): TabContent {
  const address = parseInternalUrl(url);
  return address ? { kind: 'internal', page: address.page, path: address.path } : { kind: 'web' };
}

function titleFor(content: TabContent, contents: WebContents, url: string): string {
  return content.kind === 'internal'
    ? INTERNAL_PAGE_TITLES[content.page]
    : contents.getTitle() || url;
}

/** One window's tabs: their native views, what each one shows, and which is active. */
export function createTabController(deps: TabControllerDeps): TabController {
  let tabs: readonly Tab[] = [];
  let activeId: string | null = null;
  let pending = false;
  let disposed = false;

  const find = (id: string): Tab | undefined => tabs.find((tab) => tab.id === id);
  const active = (): Tab | undefined => (activeId ? find(activeId) : undefined);

  function snapshot(tab: Tab): TabState {
    const contents = tab.view.webContents;
    const history = contents.navigationHistory;
    return {
      id: tab.id,
      title: tab.title,
      url: tab.url,
      favicon: null,
      loading: tab.loading,
      audible: tab.audible,
      muted: contents.isAudioMuted(),
      pinned: false,
      crashed: tab.content.kind === 'crashed',
      content: tab.content,
      pendingUrl: tab.pendingUrl,
      canGoBack: history.canGoBack(),
      canGoForward: history.canGoForward(),
      security: securityOf(tab.url),
      zoomPercent: Math.round(contents.getZoomFactor() * 100),
      find: null,
    };
  }

  function state(): TabsState {
    return { tabs: tabs.map(snapshot), activeId, canReopenClosed: false };
  }

  /** Publishes once the current turn's changes are all in. */
  function changed(): void {
    if (pending || disposed) {
      return;
    }
    pending = true;
    queueMicrotask(() => {
      pending = false;
      if (!disposed) {
        deps.publish(state());
      }
    });
  }

  /** The native view shows only for a web page; the window UI draws every other kind of content. */
  function sync(): void {
    const tab = active();
    const page = tab?.content.kind === 'web' ? tab : undefined;
    deps.area.show(page?.view ?? null);
    if (page?.wantsFocus) {
      page.wantsFocus = false;
      page.view.webContents.focus();
    }
    changed();
  }

  function load(tab: Tab, url: string): void {
    tab.pendingUrl = url;
    // A failed load is reported by `did-fail-load`; the rejection carries nothing more.
    tab.view.webContents.loadURL(url).catch(() => undefined);
    changed();
  }

  function forget(tab: Tab): void {
    const ids = tabs.map((each) => each.id);
    tabs = tabs.filter((each) => each !== tab);
    activeId = activeAfterClose(ids, tab.id, activeId);
    sync();
    if (!tabs.length && !disposed) {
      deps.onEmpty();
    }
  }

  function watch(tab: Tab): void {
    const contents = tab.view.webContents;

    contents.on('did-start-loading', () => {
      tab.loading = true;
      changed();
    });
    contents.on('did-stop-loading', () => {
      tab.loading = false;
      tab.pendingUrl = null;
      changed();
    });
    contents.on('did-navigate', (_event, url) => {
      tab.url = url;
      tab.pendingUrl = null;
      tab.content = contentFor(url);
      tab.title = titleFor(tab.content, contents, url);
      void contents.insertCSS(NO_DRAG_REGIONS, { cssOrigin: 'user' }).catch(() => undefined);
      sync();
    });
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (isMainFrame) {
        tab.url = url;
        changed();
      }
    });
    contents.on('did-fail-load', (_event, code, description, failedUrl, isMainFrame) => {
      if (isMainFrame && code !== ABORTED) {
        tab.url = failedUrl;
        tab.pendingUrl = null;
        tab.wantsFocus = false;
        tab.title = failedUrl;
        tab.content = { kind: 'error', code, description, failedUrl };
        sync();
      }
    });
    contents.on('page-title-updated', (_event, title) => {
      if (tab.content.kind === 'web') {
        tab.title = title;
        changed();
      }
    });
    contents.on('audio-state-changed', (event) => {
      tab.audible = event.audible;
      changed();
    });
    contents.on('render-process-gone', (_event, details) => {
      if (details.reason !== 'clean-exit') {
        tab.loading = false;
        tab.content = { kind: 'crashed', reason: details.reason };
        sync();
      }
    });
    // A page closed itself (`window.close()`), or the contents went away under us.
    contents.on('destroyed', () => {
      if (tabs.includes(tab)) {
        forget(tab);
      }
    });

    // What a page may navigate itself or its frames to. Loads the browser starts never pass through here.
    contents.on('will-frame-navigate', (event) => {
      if (
        navigationVerdict({ url: event.url, initiator: 'page', mainFrame: event.isMainFrame }) ===
        'block'
      ) {
        event.preventDefault();
      }
    });
    contents.on('will-redirect', (event) => {
      if (
        navigationVerdict({ url: event.url, initiator: 'page', mainFrame: event.isMainFrame }) ===
        'block'
      ) {
        event.preventDefault();
      }
    });
    // A new window is a new tab.
    contents.setWindowOpenHandler(({ url, disposition }) => {
      if (navigationVerdict({ url, initiator: 'page', mainFrame: true }) === 'allow') {
        setImmediate(() => {
          if (!disposed) {
            open(url, { background: disposition === 'background-tab' });
          }
        });
      }
      return { action: 'deny' };
    });
  }

  function create(url: string): Tab {
    const view = new WebContentsView({
      webPreferences: {
        session: deps.session,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webviewTag: false,
        safeDialogs: true,
        // Focus moves when the person or the shell moves it, never because a page loaded.
        focusOnNavigation: false,
        autoplayPolicy: 'document-user-activation-required',
      },
    });
    view.setBackgroundColor('#ffffff');
    deps.area.attach(view);
    const content = contentFor(url);
    const tab: Tab = {
      id: `tab-${++created}`,
      view,
      title: titleFor(content, view.webContents, url),
      url,
      loading: false,
      audible: false,
      content,
      pendingUrl: null,
      wantsFocus: false,
    };
    watch(tab);
    return tab;
  }

  function open(
    url: string = NEW_TAB_URL,
    options: { readonly background?: boolean } = {},
  ): string {
    const target =
      navigationVerdict({ url, initiator: 'browser', mainFrame: true }) === 'allow'
        ? url
        : NEW_TAB_URL;
    const tab = create(target);
    tabs = [...tabs, tab];
    if (!options.background || !active()) {
      activeId = tab.id;
    }
    load(tab, target);
    sync();
    return tab.id;
  }

  function destroy(tab: Tab): void {
    deps.area.detach(tab.view);
    if (!tab.view.webContents.isDestroyed()) {
      tab.view.webContents.close();
    }
  }

  return {
    open,
    state,
    close(id) {
      const tab = find(id);
      if (tab) {
        forget(tab);
        destroy(tab);
      }
    },
    activate(id) {
      if (!find(id)) {
        return false;
      }
      activeId = id;
      sync();
      return true;
    },
    move({ id, toIndex }) {
      tabs = moveItem(tabs, id, toIndex);
      changed();
    },
    navigate(id, url) {
      const tab = find(id);
      if (tab && navigationVerdict({ url, initiator: 'browser', mainFrame: true }) === 'allow') {
        tab.wantsFocus = tab.id === activeId;
        load(tab, url);
        sync();
      }
    },
    back(id) {
      const history = find(id)?.view.webContents.navigationHistory;
      if (history?.canGoBack()) {
        history.goBack();
      }
    },
    forward(id) {
      const history = find(id)?.view.webContents.navigationHistory;
      if (history?.canGoForward()) {
        history.goForward();
      }
    },
    reload(id) {
      find(id)?.view.webContents.reload();
    },
    stop(id) {
      find(id)?.view.webContents.stop();
    },
    focusPage() {
      const tab = active();
      if (tab?.content.kind !== 'web') {
        return false;
      }
      tab.view.webContents.focus();
      return true;
    },
    dispose() {
      disposed = true;
      const all = tabs;
      tabs = [];
      activeId = null;
      // The window and its views are already gone; only the pages are left to close.
      for (const tab of all) {
        if (!tab.view.webContents.isDestroyed()) {
          tab.view.webContents.close();
        }
      }
    },
  };
}
