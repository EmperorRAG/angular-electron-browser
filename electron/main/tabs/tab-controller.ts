import {
  type ContextMenuParams,
  type Input,
  type InputEvent,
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
import { PAGE_WORLD } from '../../page-script/page-shapes';
import type { Automation } from '../automation/automation';
import { PAGE_METHODS } from '../automation/doors';
import { AUTOMATION_WORLD, createTabDoor } from '../automation/tab-door';
import { createViewDoor, type InputMarks } from '../automation/view-door';
import { isFaviconSource } from '../favicons/favicon-rules';
import type { Favicons } from '../favicons/favicons';
import type { ExternalRequest, HistoryStore, TabOwner } from '../services';
import { type NavigationVerdict, navigationVerdict } from '../sessions/url-policy';
import type { Pictures } from '../translation/pictures/types';
import type { PageDoor, Translation } from '../translation/types';
import type { PageArea } from '../windows/page-area';
import {
  arrive,
  type Awaited,
  backTargets,
  forwardTargets,
  isVisit,
  withFailed,
  withoutFailed,
} from './arrivals';
import {
  type CertificateGate,
  createCertificateGate,
  isCertificateError,
  problemName,
} from './certificate-rules';
import {
  dialogPreferences,
  emptiedWindow,
  fullscreenVerdict,
  getsDoor,
  givingBack,
  heldAs,
  hiddenFind,
  leaveWithoutAsking,
  popupFrom,
  popupPlacement,
  pressOf,
} from './controlled-tab';
import { createKeyboard } from './keyboard';
import { clampMoveIndex, indexAfterPinChange, insertIndex } from './tab-order';

export interface TabControllerDeps {
  readonly session: Session;
  /** The window is a private one: its pages are told so to the translation service. */
  readonly private: boolean;
  readonly area: PageArea;
  readonly history: Pick<HistoryStore, 'record' | 'retitle'>;
  /** The certificate problems the person chose to pass, for this run of the browser (see `certificate-rules`). */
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
   * Page translation. It is told of each web page that has stopped loading, with a door into that page, and of
   * each page a tab has left; each tab's state comes from it.
   */
  readonly translation: Pick<Translation, 'stateOf' | 'pageReady' | 'pageGone' | 'onChange'>;
  /**
   * The text in pictures, read and translated. It reaches a page through the translation service, and is told
   * here of each page a tab has left; each tab's `pictures` come from it.
   */
  readonly pictures: Pick<Pictures, 'stateOf' | 'pageGone' | 'onChange'>;
  /**
   * A key went down or up in a page, and the page has not seen it yet. `true`: the browser has used the key
   * (a reserved shortcut) and the page must not get it.
   */
  readonly onKey: (input: Input) => boolean;
  /**
   * Chromium sent a page something the person did with the keyboard, a mouse, a finger or a pen. Escape that
   * takes the screen back from a page is not among it: Chromium keeps that key for itself. `agent`: it was
   * automation's input, sent through the tab's door, and is no sign of the person.
   */
  readonly onInput: (tabId: string, input: InputEvent, agent: boolean) => void;
  /**
   * A page asks the person before it is left (`beforeunload`), usually because it holds work that is not saved.
   * `closing`: its tab is being closed; otherwise the tab is going elsewhere or reloading. `true` lets the page
   * go. The page waits for the answer, so it has to be there when this returns.
   */
  readonly confirmLeave: (page: { readonly title: string; readonly closing: boolean }) => boolean;
  /**
   * The page on show took the whole screen (a video, a game), or gave it back. `url`: the address of the page
   * that took it, as its tab shows it.
   */
  readonly onPageFullscreen: (fullscreen: boolean, url: string | null) => void;
  /**
   * The window takes time to go into full screen and to come out of it, as macOS has it do. A page that gives
   * the screen back on the way is not told so by Electron, and has to be told afterwards (`settleFullscreen`).
   */
  readonly animatesFullscreen: boolean;
  /** The last tab was closed. */
  readonly onEmpty: () => void;
  /** The window is the one the person is working in. Only then is a view given the keyboard (see `keyboard`). */
  readonly windowFocused: () => boolean;
  /**
   * The page that had the keyboard was put away, and the window UI draws what the tab shows in its place: the
   * keyboard is the window UI's to take, and to put in what it draws for this tab.
   */
  readonly onKeyboardLeft: (tabId: string) => void;
  /** A tab's page has taken the keyboard: the window UI is told, and lets go of the focus it had. */
  readonly onKeyboardEntered: (tabId: string) => void;
  readonly now?: () => number;
  /** How automation names this window (`TabDoor.windowId`). */
  readonly windowId?: string;
  /**
   * The automation service. Each tab of a window that is not private hands it one door (`TabDoor`), and nothing
   * else ever gets one. Not given: no tab gets a door.
   */
  readonly automation?: Pick<
    Automation,
    'tabOpened' | 'tabGone' | 'pageFullscreen' | 'controlled' | 'control' | 'pageHidden'
  >;
  /**
   * A seeded run (unpackaged only): its pages are made with their dialogs turned off, and are left without
   * their leave question (AM-2).
   */
  readonly seeded?: boolean;
}

/** A tab's history, to give to another tab: a duplicate, a reopened tab, a restored session. */
export interface TabHistory {
  readonly entries: readonly NavigationEntry[];
  readonly index: number;
  /**
   * The addresses among them whose page failed to load and has not loaded since, oldest first. Getting to one
   * of them is a visit, also by a step or in a tab opened again. Kept while the browser runs, never on disk.
   */
  readonly failed?: readonly string[];
}

/** A tab as a saved session keeps it: its history, and how it stood in the strip. */
export interface TabRecord extends TabHistory {
  readonly pinned: boolean;
  readonly active: boolean;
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
  /**
   * Opens a tab for each record, after the tabs there are, in the order given: a session that comes back. Only
   * the active one loads now; the others load when they are first shown.
   */
  openRecords(records: readonly TabRecord[]): void;
  /**
   * Closes a tab. A web page is asked first and may have the person confirm (`confirmLeave`), so the tab can
   * still be there afterwards. Asked again while the page has not answered, the tab closes without its leave.
   */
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
  /**
   * Loads the page behind a certificate warning anyway. Nothing happens unless the tab shows a warning about
   * `failedUrl` that may be passed.
   */
  proceed(id: string, failedUrl: string): void;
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
  /** Which view has the keyboard by Oriel's own bookkeeping: a page, or the window UI (or nothing yet). */
  keyboardHolder(): 'ui' | 'page';
  /** The window UI's view has gained the keyboard: no page has it. */
  keyboardInUi(): void;
  /**
   * A command wants the window UI's keyboard while the window is behind others (AM-6): the bookkeeping names the
   * window UI, and a page held back for the window's focus is dropped. Focuses nothing.
   */
  keyboardWantsUi(): void;
  /** The window has become the one the person is working in: the keyboard goes where it belongs by now. */
  settleKeyboard(): void;
  /** Brings a page that has the whole screen back into the window. `false` when none had it. */
  leaveFullscreen(): boolean;
  /**
   * The window has arrived in full screen, or (`out`) has come back out of it: a page that gave the screen back
   * on the way can be told now.
   */
  settleFullscreen(out: boolean): void;
  activeId(): string | null;
  has(id: string): boolean;
  /** The tab a page belongs to, if it is one of this window's. */
  ownerOf(contents: WebContents): TabOwner | undefined;
  /** Each tab as a saved session keeps it, in strip order. */
  records(): readonly TabRecord[];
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
  /**
   * The address the whole tab is on its way to, whoever sent it there, as it stands after any redirect. Until
   * the page arrives or the load gives up. A server there may ask the person to sign in (`TabOwner.goingTo`).
   */
  goingTo: string | null;
  /** The person sent this tab somewhere from the address bar: its page takes keyboard focus once it shows. */
  wantsFocus: boolean;
  /** The navigation on its way was typed by the person. */
  typed: boolean;
  find: FindState | null;
  /** The id of the newest `findInPage` request; older results are dropped. */
  findRequest: number;
  /** The tab went to another page with its find bar open: the page is searched once it has loaded. */
  findAfterLoad: boolean;
  /** Addresses of the windows the page was stopped from opening, oldest first. */
  blockedPopups: readonly string[];
  /** When the person last pressed a key or a button in the page. */
  lastInputAt: number;
  /** When automation last pressed a key or a button in the page, through the tab's door: never the person. */
  agentInputAt: number;
  /** The marks of the tab's view door: which input now arriving is automation's. `null`: the tab has no door. */
  marks: InputMarks | null;
  /** Told each time the tab is put on show (its door clears the metrics override then). */
  readonly shownListeners: Set<() => void>;
  /** History to load when the tab is first shown: a restored tab costs nothing until then. */
  waiting: TabHistory | null;
  /**
   * Where a navigation the browser started may end, and arriving is no visit to record: a step back or forward
   * through the tab's history, a reload of the page on show, a tab that comes back with its history. The person
   * has been there, and history has it. `null`: whatever arrives next is a visit.
   */
  awaited: Awaited;
  /** The addresses whose page failed to load in this tab and has not loaded since (see `TabHistory.failed`). */
  failed: readonly string[];
  /** Its page has the whole screen (HTML full screen). */
  fullscreen: boolean;
  /**
   * When its page gave the whole screen back, for as long as the page may not have been told that it did (see
   * `settle`). `null`: it knows.
   */
  leftScreenAt: number | null;
  /**
   * When its page, under control, was given the whole screen back as it took it (`fullscreenVerdict`). For
   * `GIVE_BACK_MS` after that it is not shown as having the screen: no notice and no full page flash for a screen
   * it is leaving. `null`: it was not given back, or it has left.
   */
  givenBackAt: number | null;
  /** The tab was asked to close: what to keep of it for "Reopen closed tab" once its page has gone. */
  closing: ClosedTab | null;
  /** Which of its requests may go on past a certificate problem, and whether its warning may be passed. */
  readonly certificates: CertificateGate;
  /**
   * Counts the documents the tab has left. A door into a page (`PageDoor`) opens on the document it was made
   * for, and on no later one.
   */
  documents: number;
}

interface ClosedTab extends TabHistory {
  readonly position: number;
  readonly pinned: boolean;
}

/** `ERR_ABORTED`: the load was replaced or became a download. Not a failure to show. */
const ABORTED = -3;
const ZOOM_STEPS = [25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500];
const CLOSED_TABS_KEPT = 25;
const BLOCKED_POPUPS_KEPT = 10;
/** How long after a key or a click a page may open a window: Chromium's own allowance for user activation. */
const POPUP_GRACE_MS = 5000;
/**
 * A window is at rest again within this long of a page giving the whole screen back: macOS takes most of a second
 * to move a window into full screen, and as long again to bring it out.
 */
const FULLSCREEN_SETTLE_MS = 3000;
/**
 * How long a page under control that was given the whole screen back may take to leave it before it is shown as
 * having it, notice and all: the Escape that gives it back is answered at once, so a page still there after this
 * kept it some other way, and the person must see that.
 */
const GIVE_BACK_MS = 1000;

/**
 * What every tab's page runs with. A page opened by another page gets the same, whatever it asked for. A seeded
 * run adds `disableDialogs` (`dialogPreferences`).
 */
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
  /** The page on show has the whole screen. */
  let fullscreen = false;
  /** The tab whose page was put on show last: its door is told when another takes its place. */
  let shownPage: Tab | undefined;
  /** Every page's preferences, set at its creation and never changed. */
  const pagePreferences = {
    ...PAGE_PREFERENCES,
    ...dialogPreferences(deps.seeded ?? false),
  } as const satisfies WebPreferences;

  const find = (id: string): Tab | undefined => tabs.find((tab) => tab.id === id);
  const active = (): Tab | undefined => (activeId ? find(activeId) : undefined);

  /**
   * The page that had the keyboard was put away for something the window UI draws. The window UI is told once
   * the state that shows what took the page's place has gone out, so it knows what it is being handed.
   */
  let keyboardLeft = false;
  // The keyboard follows the page area: a view that is put away never keeps it.
  const keyboard = createKeyboard<Tab>({
    windowFocused: deps.windowFocused,
    focusPage: (tab) => tab.view.webContents.focus(),
    focusUi: () => {
      keyboardLeft = true;
    },
    afterThisMoment: (done) => {
      setImmediate(done);
    },
  });
  const pinnedCount = (): number => tabs.filter((tab) => tab.pinned).length;
  // A tab's translation, or its pictures', has moved on: the tabs go out again. Another window's tab is that
  // window's to publish.
  const ownTabChanged = (tabId: string): void => {
    if (find(tabId)) {
      changed();
    }
  };
  const stopTranslation = deps.translation.onChange(ownTabChanged);
  const stopPictures = deps.pictures.onChange(ownTabChanged);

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
      translation: deps.translation.stateOf(tab.id),
      pictures: deps.pictures.stateOf(tab.id),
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
      if (disposed) {
        return;
      }
      deps.publish(state());
      if (keyboardLeft) {
        keyboardLeft = false;
        handKeyboardOn();
      }
    });
  }

  /** Carries out what `keyboard` decided, by what the active tab shows now that the turn's changes are in. */
  function handKeyboardOn(): void {
    const tab = active();
    if (!tab) {
      return;
    }
    if (tab.content.kind === 'web') {
      // It shows a page after all: the turn went on after the keyboard was sent to the window UI.
      keyboard.focus(tab);
    } else if (deps.windowFocused()) {
      deps.onKeyboardLeft(tab.id);
    } else {
      // In a window behind others focusing a view brings the window forward (AM-6): it waits for `settle`.
      keyboardLeft = true;
    }
  }

  /** The native view shows only for a web page; the window UI draws every other kind of content. */
  function sync(): void {
    const tab = active();
    if (tab?.waiting) {
      const history = tab.waiting;
      tab.waiting = null;
      restore(tab, history);
    }
    const page = tab?.content.kind === 'web' ? tab : undefined;
    // Only the page on show may have the whole screen: one that is put away gives it back.
    for (const other of tabs) {
      if (other.fullscreen && other !== page) {
        exitFullscreen(other);
      }
    }
    deps.area.show(page?.view ?? null);
    if (page !== shownPage) {
      shownPage = page;
      page?.shownListeners.forEach((listener) => listener());
    }
    const full = page
      ? !givingBack({ givenBackAt: page.givenBackAt, now: now(), wait: GIVE_BACK_MS }) &&
        page.fullscreen
      : false;
    if (full !== fullscreen) {
      fullscreen = full;
      deps.onPageFullscreen(full, full && page ? page.url : null);
    }
    settle(false);
    if (page?.wantsFocus) {
      page.wantsFocus = false;
      keyboard.focus(page);
    }
    keyboard.shown(page ?? null);
    changed();
  }

  /**
   * Tells the page on show that it has the whole screen no longer, when it may not have heard. Chromium sends a
   * page that news together with its size, and while the window is on its way into full screen or out of it
   * Electron goes on saying that the page has the screen. Nothing is sent once the window has arrived, so a page
   * that gave the screen back on the way would keep laying itself out for a screen it does not have. Being given
   * its size again, when the window arrives and when the page is next on show, is what tells it.
   */
  function settle(atRest: boolean): void {
    const tab = active();
    if (tab?.content.kind !== 'web' || tab.leftScreenAt === null) {
      return;
    }
    deps.area.resync();
    if (atRest || now() - tab.leftScreenAt > FULLSCREEN_SETTLE_MS) {
      tab.leftScreenAt = null;
    }
  }

  /**
   * Has a page give the whole screen back. Escape is how a person does that, and Chromium takes the key before
   * the page can, so sending one is the way out that no page can refuse.
   */
  function exitFullscreen(tab: Tab): void {
    const contents = tab.view.webContents;
    if (!contents.isDestroyed()) {
      contents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
      contents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    }
  }

  function load(tab: Tab, url: string): void {
    tab.pendingUrl = url;
    // A failed load is reported by `did-fail-load`; the rejection carries nothing more.
    tab.view.webContents.loadURL(url).catch(() => undefined);
    changed();
  }

  function restore(tab: Tab, history: TabHistory): void {
    const entry = history.entries[history.index];
    tab.awaited = entry ? new Set([entry.url]) : null;
    tab.failed = history.failed ?? [];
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
      ? { entries, index: history.getActiveIndex(), failed: tab.failed }
      : { entries: [{ url: tab.url, title: tab.title }], index: 0, failed: tab.failed };
  }

  /** Has history take a visit to the page the tab has arrived at. */
  function record(tab: Tab, url: string, typed: boolean): void {
    if (isRecorded(url)) {
      deps.history.record({ url, title: tab.title, typed, at: now() });
    }
  }

  /**
   * The tab has left the strip. After the last one the window closes (`onEmpty`), or, when `emptiedWindow` keeps it,
   * stays with a new tab of the person's.
   */
  function forget(tab: Tab, emptied: 'close' | 'keep'): void {
    const ids = tabs.map((each) => each.id);
    tabs = tabs.filter((each) => each !== tab);
    activeId = activeAfterClose(ids, tab.id, activeId);
    deps.onPageLeft(tab.id);
    sync();
    if (!tabs.length && !disposed) {
      if (emptied === 'keep') {
        open();
      } else {
        deps.onEmpty();
      }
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

  /**
   * Whether the find band may search the tab's page and show what it found: not while an extension controls the
   * window and may not see the page (`Automation.pageHidden`). Its counts would otherwise tell that extension,
   * through the window's interface it may read, what a page of a site it is not allowed on, or a `file:` page,
   * holds: "1 of 1" or "No matches" for each guess. The band stays open and says it is searching.
   */
  function mayFind(tab: Tab): boolean {
    return deps.automation?.pageHidden(tab.id) !== true;
  }

  function runFind(tab: Tab, forward: boolean, isNew: boolean): void {
    if (!tab.find?.query || tab.content.kind !== 'web') {
      return;
    }
    // In a window an extension controls, a page it may not see is not searched: the find bar's count, which the
    // window's picture and outline show, would spell out the page's text one query at a time.
    const hidden = hiddenFind(tab.find, !mayFind(tab));
    if (hidden !== null) {
      tab.find = hidden;
      tab.findRequest = 0;
      changed();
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

  /**
   * The tab's web page has stopped loading: the translation service may look at it, through a door into this
   * document alone. It may be told so more than once for one document.
   */
  function pageReady(tab: Tab): void {
    const contents = tab.view.webContents;
    if (tab.content.kind !== 'web' || find(tab.id) !== tab || contents.isDestroyed()) {
      return;
    }
    const left = tab.documents;
    const door: PageDoor = {
      // An async function: a page that has gone rejects the call, and never throws at the caller.
      run: async (code) => {
        if (tab.documents !== left || contents.isDestroyed()) {
          throw new Error('The page has gone.');
        }
        return contents.executeJavaScriptInIsolatedWorld(PAGE_WORLD, [{ code }]);
      },
    };
    deps.translation.pageReady(
      { id: tab.id, url: tab.url, private: deps.private, webContentsId: contents.id },
      door,
    );
  }

  /**
   * The tab's document is no longer the one that was ready: it went to another, it crashed, or it closed. Told
   * first, before anything could have a service look at what comes next. Saying it twice does no harm.
   */
  function pageGone(tab: Tab): void {
    tab.documents += 1;
    deps.translation.pageGone(tab.id);
    deps.pictures.pageGone(tab.id);
  }

  function watch(tab: Tab): void {
    const contents = tab.view.webContents;

    contents.on('focus', () => {
      keyboard.pageFocused(tab);
      deps.onKeyboardEntered(tab.id);
    });
    contents.on('did-start-loading', () => {
      tab.loading = true;
      changed();
    });
    contents.on('did-start-navigation', (details) => {
      if (details.isMainFrame && !details.isSameDocument) {
        tab.goingTo = details.url;
      }
    });
    contents.on('did-redirect-navigation', (details) => {
      if (details.isMainFrame) {
        tab.goingTo = details.url;
      }
    });
    contents.on('did-stop-loading', () => {
      tab.loading = false;
      tab.pendingUrl = null;
      tab.goingTo = null;
      // Nothing is on its way any more: what arrives from here on was not started by a step or a reload.
      tab.awaited = null;
      // The find bar stays open across pages: the new one is searched for the same words. Whether the load
      // finished or was stopped, what there is of the page is what there is to search.
      if (tab.findAfterLoad) {
        tab.findAfterLoad = false;
        runFind(tab, true, true);
      }
      pageReady(tab);
      changed();
    });
    // A new document. An address that changes within the same one (`did-navigate-in-page`) keeps the page.
    contents.on('did-navigate', (_event, url) => {
      pageGone(tab);
      tab.url = url;
      tab.pendingUrl = null;
      tab.goingTo = null;
      tab.content = contentFor(url);
      tab.title = titleFor(tab.content, contents, url);
      tab.favicon = deps.favicons.ofPage(url);
      tab.blockedPopups = [];
      tab.certificates.clear();
      if (tab.find) {
        // The counts were the page before's, and so is any answer still on its way. This page is searched
        // once it has loaded (`did-stop-loading`).
        tab.findRequest = 0;
        tab.findAfterLoad = tab.find.query !== '';
        tab.find = {
          ...tab.find,
          activeMatch: 0,
          totalMatches: 0,
          searching: tab.findAfterLoad ? 'page' : false,
        };
      }
      void contents.insertCSS(NO_DRAG_REGIONS, { cssOrigin: 'user' }).catch(() => undefined);
      const arrival = arrive(tab.awaited, url, false);
      const failed = tab.failed.includes(url);
      tab.awaited = arrival.awaited;
      tab.failed = withoutFailed(tab.failed, url);
      if (isVisit(arrival, failed)) {
        record(tab, url, tab.typed);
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
      // another part of the same page is not, and neither is a step back to where the person was.
      const arrival = arrive(tab.awaited, url, true);
      tab.awaited = arrival.awaited;
      if (!arrival.returned && withoutFragment(url) !== withoutFragment(tab.url)) {
        record(tab, url, false);
      }
      tab.url = url;
      changed();
    });
    contents.on('did-fail-load', (_event, code, description, failedUrl, isMainFrame) => {
      if (isMainFrame && (code !== ABORTED || tab.awaited?.has(failedUrl))) {
        // The step or the reload came to nothing. What arrives next is something else.
        tab.awaited = null;
      }
      // A load that another one replaced fails after that one has set out: only its own address is cleared.
      if (isMainFrame && tab.goingTo === failedUrl) {
        tab.goingTo = null;
      }
      if (!isMainFrame || code === ABORTED) {
        return;
      }
      // The tab shows an error now, and Electron says nothing of the document that held it (no `did-navigate`).
      pageGone(tab);
      // The person has not seen this page yet. When a later try gets there, whatever kind it is, that is the visit.
      tab.failed = withFailed(tab.failed, failedUrl);
      tab.url = failedUrl;
      tab.pendingUrl = null;
      tab.wantsFocus = false;
      tab.typed = false;
      tab.title = failedUrl;
      if (isCertificateError(code)) {
        tab.content = {
          kind: 'certificate',
          error: problemName(description),
          host: hostOf(failedUrl),
          failedUrl,
          passable: tab.certificates.failed({ code, description, failedUrl }),
        };
      } else {
        tab.certificates.clear();
        tab.content = { kind: 'error', code, description, failedUrl };
      }
      sync();
    });
    // Electron takes a yes here for any problem at all, so the yes is given only for what the person chose to
    // pass. Left alone, the request is stopped and the load fails (`did-fail-load`).
    contents.on('certificate-error', (event, url, error, certificate, callback, isMainFrame) => {
      const request = {
        url,
        error,
        fingerprint: certificate.fingerprint,
        mainFrame: isMainFrame,
      };
      if (tab.certificates.met(request)) {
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
      // Chromium may report on its way to the answer: only its last report is the answer. And an answer to
      // words or a page the tab has left behind is no answer at all.
      if (tab.find && result.requestId === tab.findRequest && result.finalUpdate && mayFind(tab)) {
        tab.find = {
          ...tab.find,
          activeMatch: result.activeMatchOrdinal,
          totalMatches: result.matches,
          searching: false,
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
      // Automation's input was marked by the tab's door before it was sent, and arrives within that call: it is
      // no sign of the person, and moves automation's clock alone.
      const agent = tab.marks?.take(input) ?? false;
      // A key reaches this event as `rawKeyDown`. Escape does not count: it is how a person, or the browser for
      // them, takes the screen back from a page, and no sign that they want the page to open anything.
      const press = pressOf({ type: input.type, key: (input as Partial<Input>).key, agent });
      if (press === 'person') {
        tab.lastInputAt = now();
      } else if (press === 'agent') {
        tab.agentInputAt = now();
      }
      deps.onInput(tab.id, input, agent);
    });
    contents.on('enter-html-full-screen', () => {
      tab.fullscreen = true;
      tab.leftScreenAt = null;
      tab.givenBackAt = null;
      // A page under control may not take the person's screen: the permissions service refuses its request
      // (`refusedUnderControl`), so this is for a page whose request was granted just before its tab came under
      // control. It is given the screen back at once, is not shown as having it while it
      // leaves it (no notice, no full page), and is shown so if it is still there after `GIVE_BACK_MS`.
      if (fullscreenVerdict(deps.automation?.pageFullscreen(tab.id) ?? false) === 'give-back') {
        tab.givenBackAt = now();
        exitFullscreen(tab);
        setTimeout(() => {
          if (disposed || !tabs.includes(tab) || tab.givenBackAt === null) {
            return;
          }
          tab.givenBackAt = null;
          sync();
        }, GIVE_BACK_MS);
      }
      sync();
    });
    contents.on('leave-html-full-screen', () => {
      tab.fullscreen = false;
      tab.givenBackAt = null;
      tab.leftScreenAt = deps.animatesFullscreen ? now() : null;
      sync();
    });
    // A page with work that is not saved may ask before it is left (`beforeunload`). Electron wants the answer
    // before this listener returns, which is why the question is a native dialog that the main process waits in.
    contents.on('will-prevent-unload', (event) => {
      // A seeded run asks nobody, and a tab the extension opened is left without asking. A tab the person
      // handed over, and every other, asks the person.
      const how =
        deps.automation && deps.windowId !== undefined
          ? heldAs(deps.automation.control(deps.windowId), tab.id)
          : null;
      if (leaveWithoutAsking({ seeded: deps.seeded ?? false, how })) {
        event.preventDefault();
        return;
      }
      const closing = tab.closing !== null;
      // The person sees the page they are asked about.
      activate(tab.id);
      if (deps.confirmLeave({ title: tab.title, closing })) {
        event.preventDefault();
        return;
      }
      // The page stays: what was on its way is off.
      tab.closing = null;
      tab.pendingUrl = null;
      tab.awaited = null;
      tab.typed = false;
      tab.wantsFocus = false;
      changed();
    });
    contents.on('render-process-gone', (_event, details) => {
      pageGone(tab);
      if (details.reason !== 'clean-exit') {
        tab.loading = false;
        tab.content = { kind: 'crashed', reason: details.reason };
        // Nothing is left of the page to have the screen, or to be told that it lost it.
        tab.fullscreen = false;
        tab.leftScreenAt = null;
        sync();
      }
    });
    // The tab was closed, its page closed itself (`window.close()`), or the contents went away under us.
    contents.on('destroyed', () => {
      // A page that closed itself (`window.close()`, which a caller's script can run too) while an extension
      // held its tab or controlled its window: asked before its door goes, which ends the tab's hold.
      const emptied = emptiedWindow({
        closing: tab.closing !== null,
        underControl: deps.automation?.controlled(tab.id) ?? false,
      });
      pageGone(tab);
      doorGone(tab);
      if (!tabs.includes(tab)) {
        return;
      }
      if (tab.closing) {
        closed = [...closed, tab.closing].slice(-CLOSED_TABS_KEPT);
      }
      tab.fullscreen = false;
      deps.area.detach(tab.view);
      forget(tab, emptied);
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
    // A new window is a new tab, next to the one that asked. One that nobody asked for is held back. One that
    // automation's press opened comes in behind the tab on show, and is the extension's.
    contents.setWindowOpenHandler(({ url, disposition }) => {
      if (pageVerdict(tab, url, true) !== 'allow') {
        return { action: 'deny' };
      }
      const verdict = popupFrom({
        now: now(),
        lastInputAt: tab.lastInputAt,
        agentInputAt: tab.agentInputAt,
        grace: POPUP_GRACE_MS,
      });
      if (verdict === 'blocked') {
        tab.blockedPopups = [...tab.blockedPopups, url].slice(-BLOCKED_POPUPS_KEPT);
        deps.onPopupBlocked(tab.id);
        changed();
        return { action: 'deny' };
      }
      const placement = popupPlacement(verdict, { tabId: tab.id, disposition });
      const options: OpenOptions = {
        background: placement.background,
        afterId: tab.id,
        focus: placement.focus,
      };
      return {
        action: 'allow',
        // A tab does not close because the tab that opened it did.
        outlivesOpener: true,
        overrideBrowserWindowOptions: { webPreferences: pagePreferences },
        // Chromium has already made the page for the new window when it calls this. The tab takes that page
        // over instead of loading the address afresh, which keeps `window.opener` and the name of the window:
        // sign-in windows that report back to the page that opened them depend on both. A link that asks for
        // no opener comes without a page, and its tab loads the address itself.
        createWindow: (made) => {
          const guest = (made as { readonly webContents?: WebContents }).webContents;
          const opened = guest
            ? adopt(guest, options, url, placement.opener)
            : find(openTab(url, options, placement.opener));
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
        : { webPreferences: { session: deps.session, ...pagePreferences } },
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
      goingTo: null,
      wantsFocus: false,
      typed: false,
      find: null,
      findRequest: 0,
      findAfterLoad: false,
      blockedPopups: [],
      lastInputAt: 0,
      agentInputAt: 0,
      marks: null,
      shownListeners: new Set(),
      waiting: null,
      awaited: null,
      failed: [],
      fullscreen: false,
      leftScreenAt: null,
      givenBackAt: null,
      closing: null,
      certificates: createCertificateGate(deps.certificateExceptions),
      documents: 0,
    };
    watch(tab);
    return tab;
  }

  /** Where a new tab goes: pinned tabs keep to the start of the strip, and nothing else may sit among them. */
  function placeFor(options: OpenOptions): number {
    if (options.index === undefined) {
      return insertIndex(tabs, options);
    }
    // A place that was asked for (a reopened tab goes back where it was) is kept on its own side of the line.
    const pinned = pinnedCount();
    return options.pinned
      ? Math.min(options.index, pinned)
      : Math.min(Math.max(options.index, pinned), tabs.length);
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

  /**
   * A tab for the page Chromium made when a page opened a window. The page loads on its own, and may have set
   * out for `url` before anything here could hear of it.
   */
  function adopt(
    contents: WebContents,
    options: OpenOptions,
    url: string,
    opener: string | null,
  ): Tab {
    const tab = create(contents.getURL() || 'about:blank', false, contents);
    tab.loading = contents.isLoading();
    tab.goingTo = tab.loading ? url : null;
    place(tab, options);
    handDoor(tab, opener);
    sync();
    return tab;
  }

  /** Makes a tab and puts it in the strip. What changed is not shown until `sync`. */
  function add(url: string, options: OpenOptions, opener: string | null = null): Tab {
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
    handDoor(tab, opener);
    return tab;
  }

  /** `opener`: the tab whose automation's press opened this one, or `null`. */
  function openTab(url: string, options: OpenOptions, opener: string | null): string {
    const tab = add(url, options, opener);
    sync();
    return tab.id;
  }

  function open(url: string = NEW_TAB_URL, options: OpenOptions = {}): string {
    return openTab(url, options, null);
  }

  /**
   * Hands the automation service the tab's door, the one way automation reaches a tab: in a window that is not
   * private, and to that service alone. The door is kept nowhere else; the tab keeps only its marks.
   */
  function handDoor(tab: Tab, opener: string | null): void {
    const automation = deps.automation;
    if (!getsDoor({ private: deps.private, automation: automation !== undefined }) || !automation) {
      return;
    }
    const contents = tab.view.webContents;
    const view = createViewDoor({ view: tab.view, methods: PAGE_METHODS, now });
    tab.marks = view.marks;
    const door = createTabDoor({
      view,
      tabId: tab.id,
      windowId: deps.windowId ?? '',
      documents: () => tab.documents,
      gone: () => contents.isDestroyed() || find(tab.id) !== tab,
      shows: () => tab.content.kind,
      url: () => tab.url,
      title: () => tab.title,
      onShow: () => tab.id === activeId && tab.content.kind === 'web',
      fit: () => deps.area.fit(tab.view),
      navigate: (url) => go(tab, url),
      back: () => controller.back(tab.id),
      forward: () => controller.forward(tab.id),
      reload: () => controller.reload(tab.id),
      activate: () => {
        activate(tab.id);
      },
      close: () => closeTab(tab, false),
      leaveFullscreen: () => exitFullscreen(tab),
      runIsolated: async (world, code) => {
        // Automation's own world alone: never `PAGE_WORLD`, the translation's, nor the page's own.
        if (world !== AUTOMATION_WORLD) {
          throw new Error('Not the world of automation.');
        }
        if (contents.isDestroyed()) {
          throw new Error('The page has gone.');
        }
        return contents.executeJavaScriptInIsolatedWorld(AUTOMATION_WORLD, [{ code }]);
      },
      whenShown: (listener) => {
        tab.shownListeners.add(listener);
        return () => {
          tab.shownListeners.delete(listener);
        };
      },
    });
    automation.tabOpened(door, opener);
  }

  /** The tab has gone: so has its door. Saying it twice does no harm. */
  function doorGone(tab: Tab): void {
    if (tab.marks) {
      tab.marks.clear();
      tab.marks = null;
      tab.shownListeners.clear();
      deps.automation?.tabGone(tab.id);
    }
  }

  /**
   * Automation's navigation of a tab, judged by the address policy as the browser's own is. It does not hand the
   * page the keyboard: automation never moves the person's focus.
   */
  function go(tab: Tab, url: string): void {
    if (find(tab.id) !== tab) {
      return;
    }
    if (navigationVerdict({ url, initiator: 'browser', mainFrame: true }) === 'allow') {
      tab.typed = false;
      tab.waiting = null;
      load(tab, url);
      sync();
    }
  }

  /**
   * Closes a tab. `mayAsk`: a web page is asked first and may have the person confirm (`confirmLeave`), so the
   * tab can still be there afterwards; without it the page is closed without its leave question.
   */
  function closeTab(tab: Tab, mayAsk: boolean): void {
    if (find(tab.id) !== tab) {
      return;
    }
    // Only a web page that has loaded can have something to say. A page that was asked and has not answered
    // (it hangs) is not asked twice.
    const ask = mayAsk && tab.content.kind === 'web' && !tab.waiting && !tab.closing;
    tab.closing ??= { ...historyOf(tab), position: tabs.indexOf(tab), pinned: tab.pinned };
    if (tab.fullscreen) {
      // The page gives the whole screen back first, as it would for any other reason: that is what has
      // Electron bring the window out of full screen, wherever the window is on its way to.
      exitFullscreen(tab);
    }
    // The tab leaves the strip when its page has gone (`destroyed`): at once, unless the page asks the person.
    tab.view.webContents.close({ waitForBeforeUnload: ask });
  }

  function openRecords(records: readonly TabRecord[]): void {
    let shown: Tab | undefined;
    for (const { pinned, active: wasActive, ...history } of records) {
      const tab = add(NEW_TAB_URL, { history, pinned, background: true, index: tabs.length });
      if (wasActive) {
        shown ??= tab;
      }
    }
    if (shown) {
      activeId = shown.id;
    }
    // Once, when all are in the strip: only the tab on show loads its page.
    sync();
  }

  function activate(id: string): boolean {
    if (!find(id)) {
      return false;
    }
    activeId = id;
    sync();
    return true;
  }

  const controller: TabController = {
    open,
    openRecords,
    state,
    activate,
    activeId: () => activeId,
    has: (id) => find(id) !== undefined,
    close(id) {
      const tab = find(id);
      if (tab) {
        closeTab(tab, true);
      }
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
      // A tab stays on its own side of the line between pinned and unpinned tabs.
      tabs = moveItem(tabs, id, clampMoveIndex(tabs, id, toIndex));
      changed();
    },
    pin(id, pinned) {
      const tab = find(id);
      if (!tab || tab.pinned === pinned) {
        return;
      }
      // Pinning puts it last among the pinned tabs; unpinning puts it first among the others.
      const to = indexAfterPinChange(tabs, id, pinned);
      tab.pinned = pinned;
      tabs = moveItem(tabs, id, to);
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
      const { position, pinned, ...history } = last;
      open(undefined, { history, index: position, pinned });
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
      const tab = find(id);
      const history = tab?.view.webContents.navigationHistory;
      if (tab && history?.canGoBack()) {
        tab.awaited = backTargets(history.getAllEntries(), history.getActiveIndex());
        history.goBack();
      }
    },
    forward(id) {
      const tab = find(id);
      const history = tab?.view.webContents.navigationHistory;
      if (tab && history?.canGoForward()) {
        tab.awaited = forwardTargets(history.getAllEntries(), history.getActiveIndex());
        history.goForward();
      }
    },
    reload(id, options = {}) {
      const tab = find(id);
      if (!tab) {
        return;
      }
      // The page on show has been visited, also one that crashed since. A page that never loaded has not: when
      // trying again gets there, that is the visit.
      tab.awaited = ['web', 'crashed'].includes(tab.content.kind) ? new Set([tab.url]) : null;
      const contents = tab.view.webContents;
      if (options.ignoreCache) {
        contents.reloadIgnoringCache();
      } else {
        contents.reload();
      }
    },
    stop(id) {
      find(id)?.view.webContents.stop();
    },
    proceed(id, failedUrl) {
      const tab = find(id);
      if (tab?.content.kind === 'certificate' && tab.certificates.pass(failedUrl)) {
        load(tab, failedUrl);
      }
    },
    openFind(id) {
      const tab = find(id);
      if (tab && tab.content.kind === 'web' && !tab.find) {
        tab.find = { query: '', activeMatch: 0, totalMatches: 0, searching: false };
        changed();
      }
    },
    queryFind(id, query) {
      const tab = find(id);
      if (!tab || tab.content.kind !== 'web') {
        return;
      }
      // Not known until the page has been searched: "no matches" must not be said before it is true.
      tab.find = { query, activeMatch: 0, totalMatches: 0, searching: query ? 'query' : false };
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
        tab.findAfterLoad = false;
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
      keyboard.focus(tab);
      return true;
    },
    keyboardHolder: () => (keyboard.held() === null ? 'ui' : 'page'),
    keyboardInUi: () => keyboard.uiFocused(),
    keyboardWantsUi: () => keyboard.wantUi(),
    settleKeyboard() {
      keyboard.settle();
      if (keyboardLeft) {
        changed();
      }
    },
    leaveFullscreen() {
      const full = tabs.filter((tab) => tab.fullscreen);
      full.forEach(exitFullscreen);
      return full.length > 0;
    },
    settleFullscreen: (out) => settle(out),
    ownerOf(contents) {
      const tab = tabs.find((each) => each.view.webContents === contents);
      return tab ? { tabId: tab.id, url: tab.url, goingTo: tab.goingTo } : undefined;
    },
    records: () =>
      tabs.map((tab) => ({ ...historyOf(tab), pinned: tab.pinned, active: tab.id === activeId })),
    dispose() {
      disposed = true;
      stopTranslation();
      stopPictures();
      const all = tabs;
      tabs = [];
      activeId = null;
      // The window and its views are already gone; only the pages are left to close.
      for (const tab of all) {
        pageGone(tab);
        doorGone(tab);
        if (!tab.view.webContents.isDestroyed()) {
          tab.view.webContents.close();
        }
      }
    },
  };
  return controller;
}
