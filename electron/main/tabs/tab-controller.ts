import {
  type ContextMenuParams,
  type Input,
  type NavigationEntry,
  type Session,
  type WebContents,
  WebContentsView,
  type WebPreferences,
} from 'electron';
import {
  activeAfterClose,
  type FindState,
  INTERNAL_PAGE_TITLES,
  moveItem,
  NEW_TAB_URL,
  type NewTabRequest,
  type OriTabMove,
  parseInternalUrl,
  schemeOf,
  securityOf,
  type TabContent,
  type TabState,
  type TabsState,
} from '@oriel/contract';
import { isFaviconSource } from '../favicons/favicon-rules';
import type { Favicons } from '../favicons/favicons';
import type { ExternalRequest, HistoryStore, TabOwner } from '../services';
import { type NavigationVerdict, navigationVerdict } from '../sessions/url-policy';
import type { PageArea } from '../windows/page-area';

export interface TabControllerDeps {
  readonly session: Session;
  readonly area: PageArea;
  readonly history: Pick<HistoryStore, 'record' | 'retitle'>;
  /** Hosts whose certificate problem the person chose to pass, for this run of the browser. */
  readonly certificateExceptions: Set<string>;
  /** Called with the new state after every change, at most once per turn of the event loop. */
  readonly publish: (state: TabsState) => void;
  /** A tab closed or went to another page: whatever its page was asking the person is over. */
  readonly onPageLeft: (tabId: string) => void;
  /** A page was stopped from opening a window. */
  readonly onPopupBlocked: (tabId: string) => void;
  /** A page went for an address that belongs to another app. It did not load; the person is asked what to do. */
  readonly onExternal: (request: ExternalRequest) => void;
  /** The person asked for the menu of something in a page: a right-click, the menu key, a long press. */
  readonly onContextMenu: (
    tabId: string,
    contents: WebContents,
    params: ContextMenuParams,
    /** Where the page's top left corner is in the window: `params.x` and `params.y` count from there. */
    origin: { readonly x: number; readonly y: number },
  ) => void;
  /** Fetches the icons pages name as theirs, and knows the one last seen on a site. */
  readonly favicons: Pick<Favicons, 'fetch' | 'ofPage'>;
  /**
   * A key went down or up in a page, and the page has not seen it yet. `true`: the browser has used the key
   * (a reserved shortcut) and the page must not get it.
   */
  readonly onKey: (input: Input) => boolean;
  /** The last tab was closed. */
  readonly onEmpty: () => void;
  readonly now?: () => number;
}

/** A tab's history, to give to another tab: a duplicate, a reopened tab, a restored session. */
export interface TabHistory {
  readonly entries: readonly NavigationEntry[];
  readonly index: number;
}

export interface OpenOptions extends Omit<NewTabRequest, 'url'> {
  readonly pinned?: boolean;
  /** Start with this history instead of one address. */
  readonly history?: TabHistory;
  /** Where in the strip. Without it: after `afterId`, or last. */
  readonly index?: number;
  /** Its page takes keyboard focus as soon as it shows: the person opened it from a page they were in. */
  readonly focus?: boolean;
}

export type ZoomChange = 'in' | 'out' | 'reset';

export interface TabController {
  /** Opens a tab and returns its id. An address that may not load opens the new tab page instead. */
  open(url?: string, options?: OpenOptions): string;
  close(id: string): void;
  /** `false` when there is no such tab. */
  activate(id: string): boolean;
  /** Goes `by` tabs along the strip, wrapping at the ends. */
  activateRelative(by: number): void;
  /** Goes to the tab at `index`, or to the last one when there are fewer. */
  activateIndex(index: number): void;
  move(move: OriTabMove): void;
  pin(id: string, pinned: boolean): void;
  mute(id: string, muted: boolean): void;
  /** Opens a copy of a tab, history included, next to it. Returns the copy's id. */
  duplicate(id: string): string | null;
  /** Reopens the tab closed last, where it was. */
  reopen(): boolean;
  /** `typed`: the person entered the address, as opposed to following a link or a bookmark. */
  navigate(id: string, url: string, options?: { readonly typed?: boolean }): void;
  back(id: string): void;
  forward(id: string): void;
  reload(id: string, options?: { readonly ignoreCache?: boolean }): void;
  stop(id: string): void;
  /** Loads the page behind a certificate warning anyway. */
  proceed(id: string): void;
  openFind(id: string): void;
  queryFind(id: string, query: string): void;
  stepFind(id: string, forward: boolean): void;
  closeFind(id: string): void;
  zoom(id: string, change: ZoomChange): void;
  print(id: string): void;
  toggleDevTools(id: string): void;
  /** Opens the newest window the tab's page was stopped from opening. */
  openBlockedPopup(id: string): void;
  /** Moves keyboard focus into the active tab's page, when a web page is showing. */
  focusPage(): boolean;
  activeId(): string | null;
  has(id: string): boolean;
  /** The tab a page belongs to, if it is one of this window's. */
  ownerOf(contents: WebContents): TabOwner | undefined;
  /** Each tab's history, in strip order: what a restored session needs. */
  histories(): readonly (TabHistory & { readonly pinned: boolean; readonly active: boolean })[];
  state(): TabsState;
  /** Closes every tab's web contents. The window is going away. */
  dispose(): void;
}

interface Tab {
  readonly id: string;
  readonly view: WebContentsView;
  title: string;
  url: string;
  /** Where the window UI shows the page's icon from, once the main process has fetched it. */
  favicon: string | null;
  loading: boolean;
  audible: boolean;
  pinned: boolean;
  content: TabContent;
  pendingUrl: string | null;
  /** The person sent this tab somewhere from the address bar: its page takes keyboard focus once it shows. */
  wantsFocus: boolean;
  /** The navigation on its way was typed by the person. */
  typed: boolean;
  find: FindState | null;
  /** The id of the newest `findInPage` request; older results are dropped. */
  findRequest: number;
  /** Addresses of the windows the page was stopped from opening, oldest first. */
  blockedPopups: readonly string[];
  /** When the person last pressed a key or a button in the page. */
  lastInputAt: number;
  /** History to load when the tab is first shown: a restored tab costs nothing until then. */
  waiting: TabHistory | null;
}

interface ClosedTab extends TabHistory {
  readonly position: number;
  readonly pinned: boolean;
}

/** `ERR_ABORTED`: the load was replaced or became a download. Not a failure to show. */
const ABORTED = -3;
/** Chromium's certificate errors: `ERR_CERT_COMMON_NAME_INVALID` (-200) to `ERR_CERT_END` (-219). */
const isCertificateError = (code: number): boolean => code <= -200 && code > -220;
const ZOOM_STEPS = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500];
const CLOSED_TABS_KEPT = 25;
const BLOCKED_POPUPS_KEPT = 10;
/** How long after a key or a click a page may open a window: Chromium's own allowance for user activation. */
const POPUP_GRACE_MS = 5000;

/** What every tab's page runs with. A page opened by another page gets the same, whatever it asked for. */
const PAGE_PREFERENCES = {
  sandbox: true,
  contextIsolation: true,
  nodeIntegration: false,
  webviewTag: false,
  safeDialogs: true,
  // Focus moves when the person or the shell moves it, never because a page loaded.
  focusOnNavigation: false,
  autoplayPolicy: 'document-user-activation-required',
} as const satisfies WebPreferences;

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

function hostOf(url: string): string {
  return URL.canParse(url) ? new URL(url).host : '';
}

/** `https://example.com` for a page on the web; `''` for anything without an origin of its own. */
function originOf(url: string): string {
  const origin = URL.canParse(url) ? new URL(url).origin : 'null';
  return origin === 'null' ? '' : origin;
}

function withoutFragment(url: string): string {
  const hash = url.indexOf('#');
  return hash < 0 ? url : url.slice(0, hash);
}

/** Only pages on the web or on disk go into history; Oriel's own pages and error pages do not. */
function isRecorded(url: string): boolean {
  return ['http', 'https', 'file'].includes(schemeOf(url));
}

/** One window's tabs: their native views, what each one shows, and which is active. */
export function createTabController(deps: TabControllerDeps): TabController {
  const now = deps.now ?? Date.now;
  let tabs: readonly Tab[] = [];
  let closed: readonly ClosedTab[] = [];
  let activeId: string | null = null;
  let pending = false;
  let disposed = false;

  const find = (id: string): Tab | undefined => tabs.find((tab) => tab.id === id);
  const active = (): Tab | undefined => (activeId ? find(activeId) : undefined);
  const pinnedCount = (): number => tabs.filter((tab) => tab.pinned).length;

  function snapshot(tab: Tab): TabState {
    const contents = tab.view.webContents;
    const history = contents.navigationHistory;
    return {
      id: tab.id,
      title: tab.title,
      url: tab.url,
      favicon: tab.content.kind === 'web' ? tab.favicon : null,
      loading: tab.loading,
      audible: tab.audible,
      muted: contents.isAudioMuted(),
      pinned: tab.pinned,
      crashed: tab.content.kind === 'crashed',
      content: tab.content,
      pendingUrl: tab.pendingUrl,
      canGoBack: history.canGoBack(),
      canGoForward: history.canGoForward(),
      security: securityOf(tab.url),
      zoomPercent: Math.round(contents.getZoomFactor() * 100),
      find: tab.find,
      blockedPopups: tab.blockedPopups.length,
    };
  }

  function state(): TabsState {
    return { tabs: tabs.map(snapshot), activeId, canReopenClosed: closed.length > 0 };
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
    if (tab?.waiting) {
      const { entries, index } = tab.waiting;
      tab.waiting = null;
      restore(tab, { entries, index });
    }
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

  function restore(tab: Tab, history: TabHistory): void {
    tab.view.webContents.navigationHistory
      .restore({ entries: [...history.entries], index: history.index })
      .catch(() => undefined);
  }

  function historyOf(tab: Tab): TabHistory {
    if (tab.waiting) {
      return tab.waiting;
    }
    const history = tab.view.webContents.navigationHistory;
    const entries = history.getAllEntries();
    return entries.length
      ? { entries, index: history.getActiveIndex() }
      : { entries: [{ url: tab.url, title: tab.title }], index: 0 };
  }

  function forget(tab: Tab): void {
    const ids = tabs.map((each) => each.id);
    tabs = tabs.filter((each) => each !== tab);
    activeId = activeAfterClose(ids, tab.id, activeId);
    deps.onPageLeft(tab.id);
    sync();
    if (!tabs.length && !disposed) {
      deps.onEmpty();
    }
  }

  function setZoom(tab: Tab, change: ZoomChange): void {
    const contents = tab.view.webContents;
    const current = Math.round(contents.getZoomFactor() * 100);
    const next =
      change === 'reset'
        ? 100
        : change === 'in'
          ? (ZOOM_STEPS.find((step) => step > current) ?? current)
          : (ZOOM_STEPS.findLast((step) => step < current) ?? current);
    contents.setZoomFactor(next / 100);
    changed();
  }

  function runFind(tab: Tab, forward: boolean, isNew: boolean): void {
    if (!tab.find?.query || tab.content.kind !== 'web') {
      return;
    }
    tab.findRequest = tab.view.webContents.findInPage(tab.find.query, {
      forward,
      findNext: isNew,
    });
  }

  /**
   * Judges an address a page wants to go to. One that belongs to another app is passed on for the person to
   * decide, but only if they have just acted in the page: a page left alone cannot keep asking.
   */
  function pageVerdict(tab: Tab, url: string, mainFrame: boolean): NavigationVerdict {
    const verdict = navigationVerdict({ url, initiator: 'page', mainFrame });
    if (verdict === 'external' && now() - tab.lastInputAt <= POPUP_GRACE_MS) {
      deps.onExternal({ tabId: tab.id, origin: originOf(tab.url), url });
    }
    return verdict;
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
      tab.favicon = deps.favicons.ofPage(url);
      tab.blockedPopups = [];
      if (tab.find) {
        tab.find = { ...tab.find, activeMatch: 0, totalMatches: 0 };
      }
      void contents.insertCSS(NO_DRAG_REGIONS, { cssOrigin: 'user' }).catch(() => undefined);
      if (isRecorded(url)) {
        deps.history.record({ url, title: tab.title, typed: tab.typed, at: now() });
      }
      tab.typed = false;
      deps.onPageLeft(tab.id);
      sync();
    });
    contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (!isMainFrame) {
        return;
      }
      // A new address within the same document (a single-page app's own navigation) is a visit; a jump to
      // another part of the same page is not.
      if (isRecorded(url) && withoutFragment(url) !== withoutFragment(tab.url)) {
        deps.history.record({ url, title: tab.title, typed: false, at: now() });
      }
      tab.url = url;
      changed();
    });
    contents.on('did-finish-load', () => {
      // The find bar stays open across pages: search the new one for the same words.
      runFind(tab, true, true);
    });
    contents.on('did-fail-load', (_event, code, description, failedUrl, isMainFrame) => {
      if (!isMainFrame || code === ABORTED) {
        return;
      }
      tab.url = failedUrl;
      tab.pendingUrl = null;
      tab.wantsFocus = false;
      tab.typed = false;
      tab.title = failedUrl;
      tab.content = isCertificateError(code)
        ? { kind: 'certificate', error: description, host: hostOf(failedUrl), failedUrl }
        : { kind: 'error', code, description, failedUrl };
      sync();
    });
    contents.on('certificate-error', (event, url, _error, _certificate, callback) => {
      if (deps.certificateExceptions.has(hostOf(url))) {
        event.preventDefault();
        callback(true);
      }
    });
    contents.on('page-title-updated', (_event, title) => {
      if (tab.content.kind === 'web') {
        tab.title = title;
        deps.history.retitle(tab.url, title);
        changed();
      }
    });
    contents.on('page-favicon-updated', (_event, icons) => {
      const page = tab.url;
      const icon = icons.find(isFaviconSource);
      if (!icon || tab.content.kind !== 'web') {
        return;
      }
      void deps.favicons.fetch(page, icon).then((address) => {
        // The tab may have gone elsewhere, or have been closed, while the icon was on its way.
        if (address && find(tab.id) === tab && tab.url === page && tab.favicon !== address) {
          tab.favicon = address;
          changed();
        }
      });
    });
    contents.on('audio-state-changed', (event) => {
      tab.audible = event.audible;
      changed();
    });
    contents.on('found-in-page', (_event, result) => {
      if (tab.find && result.requestId === tab.findRequest) {
        tab.find = {
          ...tab.find,
          activeMatch: result.activeMatchOrdinal,
          totalMatches: result.matches,
        };
        changed();
      }
    });
    // Ctrl or Command with the wheel. Electron reports the wish; changing the zoom is ours to do.
    contents.on('zoom-changed', (_event, direction) => setZoom(tab, direction));
    // Reserved shortcuts are the browser's before they are the page's: no page can keep someone from opening a
    // tab, closing one, or leaving the page with F6.
    contents.on('before-input-event', (event, input) => {
      if (deps.onKey(input)) {
        event.preventDefault();
      }
    });
    contents.on('input-event', (_event, input) => {
      if (input.type === 'mouseDown' || input.type === 'keyDown' || input.type === 'touchEnd') {
        tab.lastInputAt = now();
      }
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

    contents.on('context-menu', (_event, params) => {
      const { x, y } = tab.view.getBounds();
      deps.onContextMenu(tab.id, contents, params, { x, y });
    });

    // What a page may navigate itself or its frames to. Loads the browser starts never pass through here.
    const judge = (event: {
      readonly url: string;
      readonly isMainFrame: boolean;
      preventDefault(): void;
    }): void => {
      const verdict = pageVerdict(tab, event.url, event.isMainFrame);
      if (verdict !== 'allow') {
        event.preventDefault();
      }
    };
    contents.on('will-frame-navigate', judge);
    contents.on('will-redirect', judge);
    // A new window is a new tab, next to the one that asked. One the person did not ask for is held back.
    contents.setWindowOpenHandler(({ url, disposition }) => {
      if (pageVerdict(tab, url, true) !== 'allow') {
        return { action: 'deny' };
      }
      if (now() - tab.lastInputAt > POPUP_GRACE_MS) {
        tab.blockedPopups = [...tab.blockedPopups, url].slice(-BLOCKED_POPUPS_KEPT);
        deps.onPopupBlocked(tab.id);
        changed();
        return { action: 'deny' };
      }
      const background = disposition === 'background-tab';
      const options: OpenOptions = { background, afterId: tab.id, focus: !background };
      return {
        action: 'allow',
        // A tab does not close because the tab that opened it did.
        outlivesOpener: true,
        overrideBrowserWindowOptions: { webPreferences: PAGE_PREFERENCES },
        // Chromium has already made the page for the new window when it calls this. The tab takes that page
        // over instead of loading the address afresh, which keeps `window.opener` and the name of the window:
        // sign-in windows that report back to the page that opened them depend on both. A link that asks for
        // no opener comes without a page, and its tab loads the address itself.
        createWindow: (made) => {
          const guest = (made as { readonly webContents?: WebContents }).webContents;
          const opened = guest ? adopt(guest, options) : find(open(url, options));
          return (opened ?? tab).view.webContents;
        },
      };
    });
  }

  /** Makes a tab around a new page, or around `adopted`: the page Chromium made for a window a page opened. */
  function create(url: string, pinned: boolean, adopted?: WebContents): Tab {
    const view = new WebContentsView(
      adopted
        ? { webContents: adopted }
        : { webPreferences: { session: deps.session, ...PAGE_PREFERENCES } },
    );
    view.setBackgroundColor('#ffffff');
    deps.area.attach(view);
    const content = contentFor(url);
    const tab: Tab = {
      id: `tab-${++created}`,
      view,
      title: titleFor(content, view.webContents, url),
      url,
      // A site seen before has its icon at once, before the page has loaded or said which icon is its own.
      favicon: deps.favicons.ofPage(url),
      loading: false,
      audible: false,
      pinned,
      content,
      pendingUrl: null,
      wantsFocus: false,
      typed: false,
      find: null,
      findRequest: 0,
      blockedPopups: [],
      lastInputAt: 0,
      waiting: null,
    };
    watch(tab);
    return tab;
  }

  /** Where a new tab goes: pinned tabs keep to the start of the strip, and nothing else may sit among them. */
  function placeFor(options: OpenOptions): number {
    const pinned = pinnedCount();
    if (options.pinned) {
      return Math.min(options.index ?? pinned, pinned);
    }
    if (options.index !== undefined) {
      return Math.min(Math.max(options.index, pinned), tabs.length);
    }
    const opener = options.afterId ? tabs.findIndex((tab) => tab.id === options.afterId) : -1;
    return opener < 0 ? tabs.length : Math.max(opener + 1, pinned);
  }

  /** Puts a new tab in the strip, and on show unless it was opened in the background. */
  function place(tab: Tab, options: OpenOptions): void {
    const at = placeFor(options);
    tabs = [...tabs.slice(0, at), tab, ...tabs.slice(at)];
    if (!options.background || !active()) {
      activeId = tab.id;
      tab.wantsFocus = options.focus ?? false;
    }
  }

  /** A tab for the page Chromium made when a page opened a window. The page loads on its own. */
  function adopt(contents: WebContents, options: OpenOptions): Tab {
    const tab = create(contents.getURL() || 'about:blank', false, contents);
    tab.loading = contents.isLoading();
    place(tab, options);
    sync();
    return tab;
  }

  function open(url: string = NEW_TAB_URL, options: OpenOptions = {}): string {
    const entry = options.history?.entries[options.history.index];
    const wanted = entry?.url ?? url;
    const target =
      navigationVerdict({ url: wanted, initiator: 'browser', mainFrame: true }) === 'allow'
        ? wanted
        : NEW_TAB_URL;
    const tab = create(target, options.pinned ?? false);
    place(tab, options);
    if (options.history && target === wanted) {
      tab.title = entry?.title || tab.title;
      // A tab opened in the background with a history (a restored session) loads when it is first shown.
      tab.waiting = options.history;
    } else {
      load(tab, target);
    }
    sync();
    return tab.id;
  }

  function destroy(tab: Tab): void {
    deps.area.detach(tab.view);
    if (!tab.view.webContents.isDestroyed()) {
      tab.view.webContents.close();
    }
  }

  function activate(id: string): boolean {
    if (!find(id)) {
      return false;
    }
    activeId = id;
    sync();
    return true;
  }

  return {
    open,
    state,
    activate,
    activeId: () => activeId,
    has: (id) => find(id) !== undefined,
    close(id) {
      const tab = find(id);
      if (!tab) {
        return;
      }
      closed = [
        ...closed,
        { ...historyOf(tab), position: tabs.indexOf(tab), pinned: tab.pinned },
      ].slice(-CLOSED_TABS_KEPT);
      forget(tab);
      destroy(tab);
    },
    activateRelative(by) {
      const index = tabs.findIndex((tab) => tab.id === activeId);
      const next = tabs[(index + by + tabs.length) % tabs.length];
      if (index >= 0 && next) {
        activate(next.id);
      }
    },
    activateIndex(index) {
      const tab = tabs[Math.min(index, tabs.length - 1)];
      if (tab) {
        activate(tab.id);
      }
    },
    move({ id, toIndex }) {
      const tab = find(id);
      if (!tab) {
        return;
      }
      // A tab stays on its own side of the line between pinned and unpinned tabs.
      const pinned = pinnedCount();
      const to = tab.pinned ? Math.min(toIndex, pinned - 1) : Math.max(toIndex, pinned);
      tabs = moveItem(tabs, id, to);
      changed();
    },
    pin(id, pinned) {
      const tab = find(id);
      if (!tab || tab.pinned === pinned) {
        return;
      }
      const rest = tabs.filter((each) => each !== tab);
      tab.pinned = pinned;
      // Pinning puts it last among the pinned tabs; unpinning puts it first among the others.
      const at = rest.filter((each) => each.pinned).length;
      tabs = [...rest.slice(0, at), tab, ...rest.slice(at)];
      changed();
    },
    mute(id, muted) {
      const tab = find(id);
      if (tab) {
        tab.view.webContents.setAudioMuted(muted);
        changed();
      }
    },
    duplicate(id) {
      const tab = find(id);
      if (!tab) {
        return null;
      }
      return open(tab.url, { history: historyOf(tab), afterId: tab.id });
    },
    reopen() {
      const last = closed.at(-1);
      if (!last) {
        return false;
      }
      closed = closed.slice(0, -1);
      open(undefined, {
        history: { entries: last.entries, index: last.index },
        index: last.position,
        pinned: last.pinned,
      });
      return true;
    },
    navigate(id, url, options = {}) {
      const tab = find(id);
      if (tab && navigationVerdict({ url, initiator: 'browser', mainFrame: true }) === 'allow') {
        tab.wantsFocus = tab.id === activeId;
        tab.typed = options.typed ?? false;
        tab.waiting = null;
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
    reload(id, options = {}) {
      const contents = find(id)?.view.webContents;
      if (options.ignoreCache) {
        contents?.reloadIgnoringCache();
      } else {
        contents?.reload();
      }
    },
    stop(id) {
      find(id)?.view.webContents.stop();
    },
    proceed(id) {
      const tab = find(id);
      if (tab?.content.kind === 'certificate') {
        deps.certificateExceptions.add(tab.content.host);
        load(tab, tab.content.failedUrl);
      }
    },
    openFind(id) {
      const tab = find(id);
      if (tab && tab.content.kind === 'web' && !tab.find) {
        tab.find = { query: '', activeMatch: 0, totalMatches: 0 };
        changed();
      }
    },
    queryFind(id, query) {
      const tab = find(id);
      if (!tab || tab.content.kind !== 'web') {
        return;
      }
      tab.find = { query, activeMatch: 0, totalMatches: 0 };
      if (query) {
        runFind(tab, true, true);
      } else {
        // `findInPage` refuses empty text: clearing the field clears the highlights.
        tab.findRequest = 0;
        tab.view.webContents.stopFindInPage('clearSelection');
      }
      changed();
    },
    stepFind(id, forward) {
      const tab = find(id);
      if (tab) {
        runFind(tab, forward, false);
      }
    },
    closeFind(id) {
      const tab = find(id);
      if (tab?.find) {
        tab.find = null;
        tab.findRequest = 0;
        tab.view.webContents.stopFindInPage('keepSelection');
        changed();
      }
    },
    zoom(id, change) {
      const tab = find(id);
      if (tab) {
        setZoom(tab, change);
      }
    },
    print(id) {
      const tab = find(id);
      if (tab?.content.kind === 'web') {
        tab.view.webContents.print();
      }
    },
    toggleDevTools(id) {
      const tab = find(id);
      if (tab?.content.kind === 'web') {
        tab.view.webContents.toggleDevTools();
      }
    },
    openBlockedPopup(id) {
      const tab = find(id);
      const url = tab?.blockedPopups.at(-1);
      if (tab && url) {
        tab.blockedPopups = tab.blockedPopups.slice(0, -1);
        open(url, { afterId: tab.id });
      }
    },
    focusPage() {
      const tab = active();
      if (tab?.content.kind !== 'web') {
        return false;
      }
      tab.view.webContents.focus();
      return true;
    },
    ownerOf(contents) {
      const tab = tabs.find((each) => each.view.webContents === contents);
      return tab ? { tabId: tab.id, url: tab.url } : undefined;
    },
    histories: () =>
      tabs.map((tab) => ({ ...historyOf(tab), pinned: tab.pinned, active: tab.id === activeId })),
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
