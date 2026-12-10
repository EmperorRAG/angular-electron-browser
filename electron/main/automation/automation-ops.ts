/**
 * The automation operations of plan A.7, each with its limits and its error codes, and main's handlers for the
 * extension host's `automation.*` calls. The service (`automation.ts`) runs the steps every call goes through
 * (the permission, the target, the boxes, the site check before and after, the time limit, Stop) and hands each
 * operation a `World`: the targets it was handed, and the few things only the service may do. Every value an
 * operation answers is plain JSON; every text from a page is capped. Pure: no `electron` here.
 */
import { commandSpec, isCommandId, type OrielPlatform } from '@oriel/contract';
import {
  AUTOMATION,
  AUTOMATION_LIMITS,
  type At,
  type CaptureArgs,
  type CommandArgs,
  type DialogArgs,
  type EvaluateArgs,
  type KeysArgs,
  type LogArgs,
  type MenuArgs,
  type NavigateArgs,
  type OpenArgs,
  type PageTextArgs,
  type PointerArgs,
  type ResizeArgs,
  type RevealArgs,
  type ScrollArgs,
  type SetValueArgs,
  type TabArgs,
  type Target,
  type TargetsArgs,
  type TextArgs,
  type TreeArgs,
} from '../../extension-host/api-automation';
import type { ApiError, Answer } from '../../extension-host/ext-protocol';
import { type JsonValue, measureJson } from '../../extension-host/json-value';
import type { Timers } from '../ipc/throttle';
import type { NamespaceHandlers } from '../extensions/types';
import type { Rect } from '../windows/layout';
import type { Automation } from './automation';
import { cropPicture, composeWindow, type ImageKit } from './capture';
import { chordInputs, createChordCommands, readChords } from './chords';
import type {
  AreaAccount,
  OfferedMenu,
  PageMethod,
  Picture,
  ProtocolDoor,
  TabDoor,
  UiMethod,
  ViewDoor,
  ViewInput,
  WindowDoor,
} from './doors';
import { setFormValue } from './form-value';
import { viewAt } from './hit';
import { type Held, inside, pointerInputs, sendAll, wheelInputs } from './input';
import {
  type AxNode,
  buildOutline,
  type OutlineFrame,
  type OutlineSource,
  quoted,
  readAxTree,
} from './outline';
import { pageTextScript, readPageText } from './page-text';
import { fitSize } from './picture';
import { nodeAt, pointOf, type RefEntry, type RefTable, reveal } from './refs';
import { shownSite, siteOf } from './site-grants';

// ---------------------------------------------------------------------------------------------------------------
// Codes and answers

/** A.7's error codes, carried as `Answer.detail`. */
export type Code =
  | 'not-allowed'
  | 'not-yours'
  | 'site-asked'
  | 'site-refused'
  | 'stopped'
  | 'gone'
  | 'crashed'
  | 'stale-ref'
  | 'busy'
  | 'asking'
  | 'devtools'
  | 'dialog'
  | 'out-of-reach'
  | 'timeout'
  | 'invalid';

/** The `ApiError` each code answers with. */
export const CODE_ERRORS: { readonly [C in Code]: ApiError } = {
  'not-allowed': 'permission',
  'not-yours': 'permission',
  'site-asked': 'permission',
  'site-refused': 'permission',
  stopped: 'stopped',
  timeout: 'timeout',
  invalid: 'arguments',
  busy: 'busy',
  asking: 'busy',
  gone: 'failed',
  crashed: 'failed',
  'stale-ref': 'failed',
  devtools: 'failed',
  dialog: 'failed',
  'out-of-reach': 'failed',
};

export type OpResult =
  | { readonly ok: true; readonly value: JsonValue }
  | { readonly ok: false; readonly code: Code; readonly error?: ApiError };

export function done(value: JsonValue): OpResult {
  return { ok: true, value };
}

/** A failure with its code; `error` only where the brief names another `ApiError` than the code's own. */
export function failure(code: Code, error?: ApiError): OpResult {
  return error === undefined ? { ok: false, code } : { ok: false, code, error };
}

export function answerOf(result: OpResult): Answer {
  return result.ok
    ? { ok: true, value: result.value }
    : { ok: false, error: result.error ?? CODE_ERRORS[result.code], detail: result.code };
}

export type OpName = keyof typeof AUTOMATION;

export function isOpName(op: string): op is OpName {
  return Object.hasOwn(AUTOMATION, op);
}

/** The operations that read a page: the site is checked again after them, and a failure answers no data. */
export const READING_OPS: ReadonlySet<OpName> = new Set<OpName>([
  'capture',
  'tree',
  'pageText',
  'console',
  'requests',
  'dialog',
  'menu',
  'setValue',
  'evaluate',
]);

/** The operations whose table row names "the one shown": the tab's site is checked before them. */
export const SHOWN_SITE_OPS: ReadonlySet<OpName> = new Set<OpName>([
  'capture',
  'pointer',
  'keys',
  'text',
  'scroll',
  'reveal',
  'tree',
  'pageText',
  'setValue',
  'evaluate',
  'console',
  'requests',
  'dialog',
  'menu',
]);

/** The operations that may run while a page's dialog is open. */
export const DIALOG_FREE_OPS: ReadonlySet<OpName> = new Set<OpName>([
  'targets',
  'dialog',
  'release',
  'close',
]);

// ---------------------------------------------------------------------------------------------------------------
// What the service keeps of each target

export type Refusal = 'file-chooser' | 'download' | 'fullscreen' | 'dialog';
export interface Refused {
  readonly what: Refusal;
  readonly at: number;
}
export const REFUSED_MAX = 20;

export interface LogEntry {
  readonly level: string;
  readonly text: string;
  readonly at: number;
}
export interface RequestEntry {
  readonly url: string;
  readonly method: string;
  status: number | null;
  readonly kind: string;
}
/**
 * What a page said, with the site the tab showed when it said it (`null`: none, or one its holder may not use).
 * Only what a site allowed for the reader said is ever answered: a page of another site the tab went to
 * meanwhile keeps its words.
 */
export type FromPage<T> = T & { readonly origin: string | null };
export type DialogKind = 'alert' | 'confirm' | 'prompt' | 'beforeunload';
export interface PageDialog {
  readonly type: DialogKind;
  readonly message: string;
}

/** The menu a page offered after automation's right-click, good until its next input, document or `menuMs`. */
export interface Offer {
  readonly menu: OfferedMenu;
  /** The extension whose right-click it answers: no other may read or choose it. */
  readonly ext: string | null;
  readonly at: number;
  readonly document: number;
  readonly input: number;
}

/** One tab of a normal window, as the service keeps it. Mutable: only the service and its operations write it. */
export interface TabEntry {
  readonly door: TabDoor;
  holder: string | null;
  how: 'opened' | 'handed' | null;
  running: number;
  lastEnd: number | null;
  refused: Refused[];
  console: FromPage<LogEntry>[];
  requests: FromPage<RequestEntry>[];
  readonly requestIds: Map<string, RequestEntry>;
  network: boolean;
  dialogOpen: FromPage<PageDialog> | null;
  dialogLast: FromPage<PageDialog> | null;
  /** The person's developer tools hold the page: calls answer `devtools` until an attach succeeds. */
  devtools: boolean;
  /** The extensions that attached the page's protocol (its holder, or the controller of its window). */
  readonly attachedFor: Set<string>;
  mainFrame: string | null;
  loads: number;
  /**
   * The tab's first load is taken to have stopped (a quiet `QUIET_MS` of its document, or a load event): its
   * protocol is never attached before (the door has no loading flag; the report names the gap).
   */
  settled: boolean;
  /** The attach a holder's arrival started, waiting for the first settle: aborted when the holder goes. */
  pendingAttach: AbortController | null;
  inputDepth: number;
  lastInputAt: number;
  inputs: number;
  takesMenuUntil: number;
  /** The extension whose right-click the tab's next menu answers. */
  takesMenuFor: string | null;
  offer: Offer | null;
  readonly offerWaiters: Set<() => void>;
  readonly refs: RefTable;
  readonly names: Map<number, string>;
  readonly held: Held;
  /**
   * The document a caller's script last ran in (`evaluate`), and whose script it was. What that script left
   * running stays the extension's while the document lasts, whoever holds the tab: the document stays under
   * control (no kept permission, no download, no whole screen) until the tab has left it.
   */
  scripted: { readonly document: number; readonly ext: string } | null;
}

/** One normal window, as the service keeps it. */
export interface WindowEntry {
  readonly door: WindowDoor;
  controller: string | null;
  last: number;
  /** Calls on the window's interface running now: its idle end waits for none. */
  running: number;
  /** The extensions that attached the window's own interface. */
  readonly attachedFor: Set<string>;
  uiDocuments: number;
  console: LogEntry[];
  readonly held: Held;
  readonly refs: RefTable;
  readonly names: Map<number, string>;
  /** The view automation's last press in this window reached, and the active tab then (AM-6). */
  lastPress: { readonly view: 'ui' | 'page'; readonly activeTab: string | null } | null;
  /** When automation last sent input to the window's own interface, on the service's clock. */
  uiInputAt: number;
}

/** One call as an operation sees it. */
export interface CallContext {
  readonly ext: string;
  readonly signal: AbortSignal;
  /** On the service's monotonic clock. */
  readonly deadline: number;
  /** Pages whose content the answer holds through a window target: checked again after the operation. */
  readonly reads: { tabId: string; origin: string }[];
  /**
   * The page each tab showed at its site check before, by tab id: its site and its document. Input, a form's
   * value and a caller's script reach a tab's page only while it still shows that document of a site allowed for
   * the extension (`stillSeen`): what they do cannot be taken back, as a read can be withheld.
   */
  readonly seen: Map<string, { readonly origin: string; readonly document: number }>;
}

/** What the service gives its operations. */
export interface World {
  readonly image: ImageKit;
  readonly platform: OrielPlatform;
  readonly timers: Timers;
  /** Milliseconds since the epoch. */
  readonly now: () => number;
  readonly openTab: (windowId: string | null, url: string, background: boolean) => string | null;
  /** Opens the person's own new tab, which shows no web page; absent, `open` without an address is refused. */
  readonly openEmpty?: (windowId: string | null, background: boolean) => string | null;
  readonly lastWindow: () => string | null;
  holdsInterface(ext: string): boolean;
  tab(tabId: string): TabEntry | undefined;
  window(windowId: string): WindowEntry | undefined;
  windows(): Iterable<WindowEntry>;
  ownTabs(ext: string): Iterable<TabEntry>;
  /** No other tab is in the tab's window: closing it would close the window. */
  lastInWindow(tab: TabEntry): boolean;
  isStopped(ext: string): boolean;
  /** The verdict on a site, asking the person in `windowId` once when nothing says yet. */
  site(ext: string, origin: string, windowId: string | null): 'allow' | Code;
  /** What `targets` says of a site, without asking. */
  siteState(ext: string, origin: string): 'allow' | 'block' | 'ask';
  /** The site check of a tab as it is now: a web page of a site allowed for `ext`, asking once when nothing says. */
  tabSite(ext: string, tab: TabEntry): 'allow' | Code;
  /** Attaches the tab's page for `ext` and turns its events on; a code when it cannot. */
  attach(tab: TabEntry, ctx: CallContext): Promise<Code | null>;
  /** Attaches the window's own interface for `ext`. */
  attachUi(win: WindowEntry, ctx: CallContext): Promise<Code | null>;
  /** The tab becomes `ext`'s, `opened`, now or when its door arrives. */
  claimOpened(tabId: string, ext: string): void;
  /** An opened tab becomes the person's, a handed one goes back. */
  release(tab: TabEntry): Promise<void>;
  /** At most twice a second for each target. */
  mayCapture(key: string): boolean;
  /** Waits `ms`, or less when the signal is aborted. */
  sleep(ms: number, signal: AbortSignal): Promise<void>;
}

// ---------------------------------------------------------------------------------------------------------------
// Small helpers

const PROTOCOL_MS = 5_000;
/** The settle's quiet: a document that has not changed for this long has settled. */
export const QUIET_MS = 500;
const POLL_MS = 50;
/** How long a window's account may be unsettled at a point before a press answers `busy`. */
const SETTLE_POINT_MS = 500;
/**
 * How long the window's interface is given to draw what automation's input opened in it before a picture of the
 * window is taken: a menu, a popup or a dialog of the window UI grows in (Material's menu in 120 ms), and a picture
 * taken in the middle shows it half drawn and away from where it settles.
 */
export const OPENING_MS = 300;
/**
 * While the window is raised and automation's last input to its interface is this recent, a picture of the window
 * goes out only once the interface's picture rests: an overlay still moving on a machine that paints slowly is past
 * any fixed time (CI's macOS runner: the menu still growing in 300 ms after the press). After this long from the
 * input the last picture goes out as it is.
 */
export const REST_MS = 1_500;
/**
 * How far apart two pictures of the interface must be, and the same, for it to rest: long enough that two looks at
 * one frame of a slow machine's moving overlay are not taken for rest.
 */
export const REST_GAP_MS = 150;
/**
 * How long a picture of a tab waits, keeping its window's interface drawing, for the page area the interface has
 * not measured yet: a window that opened behind the others may have drawn nothing, and its tabs have no size.
 */
export const MEASURE_MS = 2_000;
/** How long `menu` waits for the page's menu after its right-click. */
const MENU_WAIT_MS = 2_000;
/** A right-click marks its tab as taking its menu for this long, at most. */
export const TAKES_MENU_MS = 2_000;
const TITLE_MAX = 300;
const LABEL_MAX = 200;
const JPEG_QUALITY = 80;
/** What an `evaluate` result may be, read through `measureJson`, before it is cut to `result` characters. */
const RESULT_LIMITS = { units: 4_000_000, depth: 64, entries: 200_000 } as const;

function remaining(ctx: CallContext, timers: Timers): number {
  return Math.max(1, Math.min(PROTOCOL_MS, ctx.deadline - timers.now()));
}

function cap(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) : text;
}

function record(value: unknown): Readonly<Record<string, unknown>> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

export function pushCapped<T>(list: T[], entry: T, max: number): void {
  list.push(entry);
  if (list.length > max) {
    list.splice(0, list.length - max);
  }
}

/** Base64 of bytes main made itself. */
function base64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
}

/** The code a protocol failure answers: the tab went, crashed, or the person's developer tools took it. */
function failed(tab: TabEntry | null): OpResult {
  if (tab?.devtools) {
    return failure('devtools');
  }
  if (tab?.door.shows() === 'crashed') {
    return failure('crashed');
  }
  return failure('gone');
}

/**
 * A protocol door for one call: every send is refused once the call has answered (its deadline, Stop, its
 * caller, a tab that went), so nothing of it reaches a page or the window after its answer, also through the
 * modules it hands the door to (U5's `pointOf`, `reveal`, `setFormValue`). The rest is the door's own.
 */
export function callProtocol<M extends PageMethod>(
  protocol: ProtocolDoor<M>,
  signal: AbortSignal,
): ProtocolDoor<M> {
  return {
    attach: () => protocol.attach(),
    detach: () => protocol.detach(),
    get attached() {
      return protocol.attached;
    },
    send: (method, params, ms) =>
      signal.aborted
        ? Promise.reject(new Error('The call has ended.'))
        : protocol.send(method, params, ms),
    onEvent: (listener) => protocol.onEvent(listener),
    onDetached: (listener) => protocol.onDetached(listener),
  };
}

/**
 * A limiter keyed by target: at most `perSecond` within any 1,000 ms. The one limiter of the captures, kept here
 * because this service assembles its captures itself.
 */
export function createRateLimit(now: () => number, perSecond: number): (key: string) => boolean {
  const times = new Map<string, number[]>();
  return (key) => {
    const at = now();
    const recent = (times.get(key) ?? []).filter((time) => at - time < 1_000);
    if (recent.length >= perSecond) {
      times.set(key, recent);
      return false;
    }
    recent.push(at);
    times.set(key, recent);
    return true;
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Events: every one a stranger's, read through these guards, capped

const DIALOG_KINDS: readonly DialogKind[] = ['alert', 'confirm', 'prompt', 'beforeunload'];
const CONSOLE_ARGS_READ = 32;

/** `Page.javascriptDialogOpening`'s type and message, or null. */
export function readDialogEvent(params: unknown): PageDialog | null {
  const read = record(params);
  const type = read?.['type'];
  const message = text(read?.['message']);
  if (!DIALOG_KINDS.includes(type as DialogKind) || message === null) {
    return null;
  }
  return { type: type as DialogKind, message: cap(message, AUTOMATION_LIMITS.logEntry) };
}

/** A console entry from `Runtime.consoleAPICalled`, `Runtime.exceptionThrown` or `Log.entryAdded`, or null. */
export function readConsoleEvent(method: string, params: unknown, at: number): LogEntry | null {
  const read = record(params);
  if (read === null) {
    return null;
  }
  if (method === 'Runtime.consoleAPICalled') {
    const level = text(read['type']);
    const args = read['args'];
    if (level === null || !Array.isArray(args)) {
      return null;
    }
    const parts: string[] = [];
    for (const arg of args.slice(0, CONSOLE_ARGS_READ)) {
      const item = record(arg);
      const value = item?.['value'];
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        parts.push(String(value));
      } else if (value === null && item !== null && Object.hasOwn(item, 'value')) {
        parts.push('null');
      } else {
        const description = text(item?.['description']);
        if (description !== null) {
          parts.push(description);
        }
      }
    }
    return { level: cap(level, 32), text: cap(parts.join(' '), AUTOMATION_LIMITS.logEntry), at };
  }
  if (method === 'Runtime.exceptionThrown') {
    const details = record(read['exceptionDetails']);
    const description =
      text(record(details?.['exception'])?.['description']) ?? text(details?.['text']);
    return description === null
      ? null
      : { level: 'error', text: cap(description, AUTOMATION_LIMITS.logEntry), at };
  }
  if (method === 'Log.entryAdded') {
    const entry = record(read['entry']);
    const level = text(entry?.['level']);
    const message = text(entry?.['text']);
    return level === null || message === null
      ? null
      : { level: cap(level, 32), text: cap(message, AUTOMATION_LIMITS.logEntry), at };
  }
  return null;
}

/**
 * Reads `Network.requestWillBeSent`, `Network.responseReceived` and `Network.loadingFailed` alone: an address, a
 * method, a status and a kind, never a header, a cookie or a body. Every other event, the `…ExtraInfo` ones among
 * them, is left unread. A request is kept only while the tab shows a site its holder may use (`origin`), and with
 * that site.
 */
export function noteRequestEvent(
  tab: TabEntry,
  method: string,
  params: unknown,
  origin: string | null,
): void {
  const read = record(params);
  const id = text(read?.['requestId']);
  if (read === null || id === null || id.length > 128) {
    return;
  }
  if (method === 'Network.requestWillBeSent') {
    if (origin === null) {
      return;
    }
    const request = record(read['request']);
    const url = text(request?.['url']);
    const verb = text(request?.['method']);
    if (url === null || verb === null) {
      return;
    }
    const entry: FromPage<RequestEntry> = {
      url: cap(url, AUTOMATION_LIMITS.url),
      method: cap(verb, 16),
      status: null,
      kind: cap(text(read['type']) ?? 'Other', 32),
      origin,
    };
    pushCapped(tab.requests, entry, AUTOMATION_LIMITS.logEntries);
    tab.requestIds.set(id, entry);
    if (tab.requestIds.size > AUTOMATION_LIMITS.logEntries) {
      const first = tab.requestIds.keys().next();
      if (!first.done) {
        tab.requestIds.delete(first.value);
      }
    }
    return;
  }
  if (method === 'Network.responseReceived') {
    const status = record(read['response'])?.['status'];
    const entry = tab.requestIds.get(id);
    if (entry && Number.isInteger(status) && (status as number) >= 0 && (status as number) <= 999) {
      entry.status = status as number;
    }
    return;
  }
  if (method === 'Network.loadingFailed') {
    tab.requestIds.delete(id);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Settling

/**
 * Waits for the page to settle after a navigation: with the protocol attached, a load event of the main frame;
 * or a change of `document()` followed by a quiet `QUIET_MS`; up to a little before the deadline. False when it
 * did not settle in time. A new tab (`fresh`) counts its arrival as a change: the door has no loading flag, so
 * its first settle is a quiet `QUIET_MS` of its document.
 */
export async function settle(
  w: World,
  tab: TabEntry,
  ctx: CallContext,
  from: { readonly document: number; readonly loads: number; readonly fresh?: boolean },
): Promise<boolean> {
  const until = ctx.deadline - 250;
  let document = from.document;
  let changedAt: number | null = from.fresh === true ? w.timers.now() : null;
  while (!ctx.signal.aborted && w.timers.now() < until) {
    if (tab.loads > from.loads) {
      return true;
    }
    const now = tab.door.document();
    if (now !== document) {
      document = now;
      changedAt = w.timers.now();
    } else if (changedAt !== null && w.timers.now() - changedAt >= QUIET_MS) {
      return true;
    }
    await w.sleep(POLL_MS, ctx.signal);
  }
  return false;
}

/**
 * The first settle of a tab whose holder just came (A.7: its protocol is never attached before its first load has
 * stopped). The door has no loading flag: its arrival counts as a change, and a quiet `QUIET_MS` of its document
 * (or a load event) settles it. True once it has, and then for good.
 */
export async function firstSettle(w: World, tab: TabEntry, ctx: CallContext): Promise<boolean> {
  if (
    !tab.settled &&
    (await settle(w, tab, ctx, { document: tab.door.document(), loads: tab.loads, fresh: true }))
  ) {
    // Once settled, for good: a wait of another call that ended first never takes it back.
    tab.settled = true;
  }
  return tab.settled;
}

/** The site check after a navigation: `crashed` for a page that crashed, else the tab's own check. */
function siteAfter(w: World, ctx: CallContext, tab: TabEntry): Code | null {
  if (w.tab(tab.door.tabId) !== tab) {
    return 'gone';
  }
  if (tab.door.shows() === 'crashed') {
    return 'crashed';
  }
  const verdict = w.tabSite(ctx.ext, tab);
  return verdict === 'allow' ? null : verdict;
}

// ---------------------------------------------------------------------------------------------------------------
// Where a point lands

type Spot = {
  readonly view: 'ui' | 'page';
  readonly door: ViewDoor<PageMethod> | ViewDoor<UiMethod>;
  readonly protocol: ProtocolDoor<UiMethod>;
  readonly tab: TabEntry | null;
  readonly point: { readonly x: number; readonly y: number };
};
type Landing = Spot | { readonly covered: string; readonly view: 'ui' | 'page' } | Code;

/** A tab not on show is first given the page area's size (AM-3). */
async function fitIfHidden(tab: TabEntry, ctx: CallContext): Promise<void> {
  if (!ctx.signal.aborted && !tab.door.onShow()) {
    await tab.door.fit();
  }
}

/**
 * A tab without a size, in a window whose interface has not said where the page area is: that interface measures
 * the page area only once it draws, and one that opened behind the others may draw nothing (`page-area.ts` shows
 * no page and fits none until then). It is kept drawing until the tab has its size, `MEASURE_MS` at most.
 */
async function measured(w: World, ctx: CallContext, tab: TabEntry): Promise<void> {
  const keep = w.window(tab.door.windowId)?.door.ui.keepDrawing;
  if (!keep) {
    return;
  }
  const release = keep();
  try {
    const until = w.timers.now() + MEASURE_MS;
    while (tab.door.size() === null && w.timers.now() < until && !ctx.signal.aborted) {
      await w.sleep(POLL_MS, ctx.signal);
      await fitIfHidden(tab, ctx);
    }
  } finally {
    release();
  }
}

/** The page on show in a window, which input may reach only when its site is allowed, attached before it does. */
async function activePage(w: World, win: WindowEntry, ctx: CallContext): Promise<TabEntry | Code> {
  const tabId = win.door.activeTab();
  const tab = tabId === null ? undefined : w.tab(tabId);
  if (!tab) {
    return 'out-of-reach';
  }
  const origin = tab.door.shows() === 'web' ? siteOf(tab.door.url()) : null;
  if (origin === null) {
    return 'not-allowed';
  }
  const verdict = w.site(ctx.ext, origin, win.door.windowId);
  if (verdict !== 'allow') {
    return verdict;
  }
  if (tab.dialogOpen) {
    return 'dialog';
  }
  // The first sight of the page in this call is the one input must still find (a second landing keeps it).
  if (!ctx.seen.has(tab.door.tabId)) {
    ctx.seen.set(tab.door.tabId, { origin, document: tab.door.document() });
  }
  const attached = await w.attach(tab, ctx);
  if (attached !== null) {
    return attached;
  }
  ctx.reads.push({ tabId: tab.door.tabId, origin });
  return tab;
}

/**
 * Whether what the call sends may still reach the tab's page, asked synchronously right before it is sent: the
 * page shows the document it showed at the call's site check, of the same site, and that site is still allowed for
 * the extension (asking nobody). A page that went elsewhere during the call's awaits gets nothing of it. The lag
 * between the renderer's commit and main hearing of it is not closed by this.
 */
export function stillSeen(w: World, ctx: CallContext, tab: TabEntry): Code | null {
  const origin = shownSite(tab.door.shows(), tab.door.url());
  if (origin === null) {
    return 'not-allowed';
  }
  const seen = ctx.seen.get(tab.door.tabId);
  if (seen === undefined || seen.origin !== origin || w.siteState(ctx.ext, origin) !== 'allow') {
    return 'site-refused';
  }
  return tab.door.document() === seen.document ? null : 'stale-ref';
}

async function waitForView(
  w: World,
  win: WindowEntry,
  point: { x: number; y: number },
  ctx: CallContext,
): Promise<{ readonly view: 'ui' | 'page' | null; readonly account: AreaAccount } | 'busy'> {
  const until = w.timers.now() + SETTLE_POINT_MS;
  for (;;) {
    const account = win.door.account();
    const view = viewAt(account, point);
    if (view !== 'wait') {
      return { view, account };
    }
    if (w.timers.now() >= until || ctx.signal.aborted) {
      return 'busy';
    }
    await w.sleep(POLL_MS, ctx.signal);
  }
}

function nameOf(names: Map<number, string>): (backendNodeId: number) => string | null {
  return (backendNodeId) => names.get(backendNodeId) ?? null;
}

function refEntry(table: RefTable, ref: string): RefEntry | Code {
  const entry = table.get(ref);
  if (entry === null) {
    return 'invalid';
  }
  return entry === 'stale' ? 'stale-ref' : entry;
}

/** From a target and a point or a reference to the view it lands in and the point in that view's DIP. */
async function land(w: World, ctx: CallContext, target: Target, at: At): Promise<Landing> {
  const ms = remaining(ctx, w.timers);
  if ('tab' in target) {
    const tab = w.tab(target.tab);
    if (!tab) {
      return 'gone';
    }
    await fitIfHidden(tab, ctx);
    const protocol = callProtocol(tab.door.protocol, ctx.signal);
    if ('ref' in at) {
      const entry = refEntry(tab.refs, at.ref);
      if (typeof entry === 'string') {
        return entry;
      }
      const reached = await pointOf(protocol, entry, tab.door.zoom(), ms, nameOf(tab.names));
      if (reached === 'gone') {
        return 'stale-ref';
      }
      if (reached === 'out-of-reach') {
        return 'out-of-reach';
      }
      return 'covered' in reached
        ? { covered: reached.covered, view: 'page' }
        : { view: 'page', door: tab.door, protocol, tab, point: reached };
    }
    const size = tab.door.size();
    if (size === null) {
      return 'gone';
    }
    return inside(at, size)
      ? { view: 'page', door: tab.door, protocol, tab, point: at }
      : 'out-of-reach';
  }
  const win = w.window(target.window);
  if (!win) {
    return 'gone';
  }
  if ('ref' in at) {
    const entry = refEntry(win.refs, at.ref);
    if (typeof entry === 'string') {
      return entry;
    }
    const account = win.door.account();
    let spot: Spot;
    if (entry.view === 'ui') {
      const reached = await pointOf(
        callProtocol(win.door.ui.protocol, ctx.signal),
        entry,
        win.door.ui.zoom(),
        ms,
        nameOf(win.names),
      );
      if (typeof reached === 'string') {
        return reached === 'gone' ? 'stale-ref' : 'out-of-reach';
      }
      if ('covered' in reached) {
        return { covered: reached.covered, view: 'ui' };
      }
      spot = {
        view: 'ui',
        door: win.door.ui,
        protocol: callProtocol(win.door.ui.protocol, ctx.signal),
        tab: null,
        point: reached,
      };
    } else {
      const tab = await activePage(w, win, ctx);
      if (typeof tab === 'string') {
        return tab;
      }
      await fitIfHidden(tab, ctx);
      const reached = await pointOf(
        callProtocol(tab.door.protocol, ctx.signal),
        entry,
        tab.door.zoom(),
        ms,
        nameOf(win.names),
      );
      if (typeof reached === 'string') {
        return reached === 'gone' ? 'stale-ref' : 'out-of-reach';
      }
      if ('covered' in reached) {
        return { covered: reached.covered, view: 'page' };
      }
      spot = {
        view: 'page',
        door: tab.door,
        protocol: callProtocol(tab.door.protocol, ctx.signal),
        tab,
        point: reached,
      };
    }
    // The view's place in the window added: the press must land in the same view there.
    const origin = spot.view === 'ui' ? account.ui : account.page;
    if (origin === null) {
      return 'out-of-reach';
    }
    const onTop = viewAt(account, { x: spot.point.x + origin.x, y: spot.point.y + origin.y });
    if (onTop !== spot.view) {
      return { covered: spot.view === 'ui' ? 'page' : 'Oriel', view: spot.view };
    }
    return spot;
  }
  const found = await waitForView(w, win, at, ctx);
  if (found === 'busy') {
    return 'busy';
  }
  const { view, account } = found;
  if (view === null) {
    return 'out-of-reach';
  }
  if (view === 'ui') {
    const point = { x: at.x - account.ui.x, y: at.y - account.ui.y };
    const attached = await w.attachUi(win, ctx);
    if (attached !== null) {
      return attached;
    }
    return {
      view: 'ui',
      door: win.door.ui,
      protocol: callProtocol(win.door.ui.protocol, ctx.signal),
      tab: null,
      point,
    };
  }
  if (account.page === null) {
    return 'out-of-reach';
  }
  const tab = await activePage(w, win, ctx);
  if (typeof tab === 'string') {
    return tab;
  }
  const point = { x: at.x - account.page.x, y: at.y - account.page.y };
  const size = tab.door.size();
  if (size === null || !inside(point, size)) {
    return 'out-of-reach';
  }
  return {
    view: 'page',
    door: tab.door,
    protocol: callProtocol(tab.door.protocol, ctx.signal),
    tab,
    point,
  };
}

/**
 * The input function of a spot, marked as automation's: refused (`stop.code`) while a box of the system's is open
 * on its window, and for a page, before each event, unless the page is still the one seen at the site check
 * (`stillSeen`).
 */
function inputOf(
  w: World,
  ctx: CallContext,
  spot: Spot,
  windowId: string,
  stop: { code: Code | null },
): (event: ViewInput) => boolean {
  return (event) => {
    if (stop.code !== null) {
      return false;
    }
    const win = w.window(windowId);
    if (win?.door.asking()) {
      stop.code = 'asking';
      return false;
    }
    const tab = spot.tab;
    if (tab === null) {
      if (win) {
        win.uiInputAt = w.timers.now();
      }
      return spot.door.input(event);
    }
    const moved = stillSeen(w, ctx, tab);
    if (moved !== null) {
      stop.code = moved;
      return false;
    }
    tab.inputDepth += 1;
    tab.inputs += 1;
    tab.lastInputAt = w.timers.now();
    try {
      return tab.door.input(event);
    } finally {
      tab.inputDepth -= 1;
    }
  };
}

function windowOf(w: World, target: Target): string {
  return 'tab' in target ? (w.tab(target.tab)?.door.windowId ?? '') : target.window;
}

function heldOf(w: World, spot: Spot, target: Target): Held | null {
  if (spot.tab) {
    return spot.tab.held;
  }
  return 'window' in target ? (w.window(target.window)?.held ?? null) : null;
}

function notePress(w: World, target: Target, view: 'ui' | 'page'): void {
  if ('window' in target) {
    const win = w.window(target.window);
    if (win) {
      win.lastPress = { view, activeTab: win.door.activeTab() };
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The operations

type Operation<A> = (w: World, ctx: CallContext, args: A) => Promise<OpResult>;

/**
 * What `targets` says of a tab's address. A page's address is its content as much as its title (what was searched
 * for, a mail's subject, a token in a query), so only a site the extension may use is answered whole. Any other is
 * named by its origin alone, enough to say which site to ask for, and an address that is no `http:` or `https:`
 * one (a file on this computer, one of Oriel's pages) by nothing.
 */
export function addressFor(url: string, site: 'allow' | 'block' | 'ask'): string {
  if (site === 'allow') {
    return cap(url, AUTOMATION_LIMITS.url);
  }
  return cap(siteOf(url) ?? '', AUTOMATION_LIMITS.url);
}

const targets: Operation<TargetsArgs> = async (w, ctx) => {
  const tabs: JsonValue[] = [];
  for (const tab of w.ownTabs(ctx.ext)) {
    const door = tab.door;
    const origin = door.shows() === 'web' ? siteOf(door.url()) : null;
    const site = origin === null ? 'block' : w.siteState(ctx.ext, origin);
    const size = door.size();
    // A site the extension may not use is told by its origin alone, and a page that is no web page not at all:
    // its address is a read of the page as much as its title is (a sign-in code, a reset link, a file's path).
    tabs.push({
      tab: door.tabId,
      window: door.windowId,
      url: origin === null ? '' : addressFor(door.url(), site),
      title: site === 'allow' ? cap(door.title(), TITLE_MAX) : '',
      how: tab.how ?? 'opened',
      onShow: door.onShow(),
      shows: door.shows(),
      size: size === null ? null : { width: size.width, height: size.height },
      site,
      refused: tab.refused.map((entry) => ({ what: entry.what, at: entry.at })),
    });
    tab.refused = [];
  }
  const windows: JsonValue[] = [];
  const holdsInterface = w.holdsInterface(ctx.ext);
  for (const win of w.windows()) {
    const size = win.door.contentSize();
    windows.push({
      window: win.door.windowId,
      size: { width: size.width, height: size.height },
      interface: holdsInterface,
      controlled: win.controller === ctx.ext,
    });
  }
  return Promise.resolve(done({ tabs, windows, stopped: w.isStopped(ctx.ext) }));
};

const open: Operation<OpenArgs> = async (w, ctx, args) => {
  if (args.url === undefined) {
    return openEmpty(w, ctx, args);
  }
  const origin = siteOf(args.url);
  if (origin === null) {
    return failure('not-allowed');
  }
  if (args.window !== undefined && !w.window(args.window)) {
    return failure('gone');
  }
  const asked = w.site(ctx.ext, origin, args.window ?? w.lastWindow());
  if (asked !== 'allow') {
    return failure(asked);
  }
  const tabId = w.openTab(args.window ?? null, args.url, args.background ?? false);
  if (tabId === null) {
    return failure('gone');
  }
  const tab = await claimArrived(w, ctx, tabId);
  if (!tab) {
    return failure('gone');
  }
  // Never attached before the tab's first load has stopped (U3's `attach()` leaves that to its caller): a tab
  // that has not settled is answered unattached, and its next call waits for the settle again.
  const settled = await firstSettle(w, tab, ctx);
  if (settled) {
    const attached = await w.attach(tab, ctx);
    if (attached !== null) {
      return refuseOpened(w, tab, attached);
    }
  }
  // The site check after: a redirect may have taken the tab to a site the extension may not use.
  const after = siteAfter(w, ctx, tab);
  if (after !== null) {
    return refuseOpened(w, tab, after);
  }
  return done({
    tab: tabId,
    url: cap(tab.door.url(), AUTOMATION_LIMITS.url),
    title: cap(tab.door.title(), TITLE_MAX),
    settled,
  });
};

/**
 * A tab this call opened and claimed, but answers with a refusal: the extension is never told its id, so it goes
 * to the person (released, left open) rather than stay the extension's where nothing can reach or close it.
 */
async function refuseOpened(w: World, tab: TabEntry, code: Code): Promise<OpResult> {
  if (w.tab(tab.door.tabId) === tab && tab.holder !== null) {
    await w.release(tab);
  }
  return failure(code);
}

/** The opened tab becomes the caller's, and is waited for until its door has come (within the call's limit). */
async function claimArrived(
  w: World,
  ctx: CallContext,
  tabId: string,
): Promise<TabEntry | undefined> {
  w.claimOpened(tabId, ctx.ext);
  let tab = w.tab(tabId);
  while (!tab && !ctx.signal.aborted && w.timers.now() < ctx.deadline - 250) {
    await w.sleep(POLL_MS, ctx.signal);
    tab = w.tab(tabId);
  }
  return tab;
}

/**
 * `open` without an address: the person's own new tab, which shows no web page. There is no destination, so no
 * site check before; the tab is claimed and settled as any opened tab, but never attached, and every read of it
 * answers `not-allowed` until the extension takes it to a web page, which the site check governs as always. Its
 * own title is answered only while it still shows the new-tab page: one the person took elsewhere meanwhile is
 * checked as any opened tab is after its settle.
 */
async function openEmpty(w: World, ctx: CallContext, args: OpenArgs): Promise<OpResult> {
  if (!w.openEmpty) {
    return failure('not-allowed');
  }
  if (args.window !== undefined && !w.window(args.window)) {
    return failure('gone');
  }
  const tabId = w.openEmpty(args.window ?? null, args.background ?? false);
  if (tabId === null) {
    return failure('gone');
  }
  const tab = await claimArrived(w, ctx, tabId);
  if (!tab) {
    return failure('gone');
  }
  const settled = await firstSettle(w, tab, ctx);
  if (w.tab(tabId) !== tab) {
    return failure('gone');
  }
  const shows = tab.door.shows();
  if (shows === 'internal') {
    return done({ tab: tabId, url: '', title: cap(tab.door.title(), TITLE_MAX), settled });
  }
  // The person may have taken the tab elsewhere while the call waited: the site check after, as for any open.
  // An error or a certificate page names the address that failed, so its title is not the extension's either.
  const after = shows === 'web' || shows === 'crashed' ? siteAfter(w, ctx, tab) : 'not-allowed';
  if (after !== null) {
    return refuseOpened(w, tab, after);
  }
  return done({
    tab: tabId,
    url: cap(tab.door.url(), AUTOMATION_LIMITS.url),
    title: cap(tab.door.title(), TITLE_MAX),
    settled,
  });
}

const close: Operation<TabArgs> = async (w, ctx, args) => {
  const tab = w.tab(args.tab);
  if (!tab) {
    return failure('gone');
  }
  if (tab.how !== 'opened') {
    return failure('not-yours');
  }
  await w.release(tab);
  if (ctx.signal.aborted) {
    return failure('stopped');
  }
  // The window's last tab is left open, and the person's now: closing it would close the window, which no
  // extension does without the person's yes (the command `window.close` is vouched).
  if (w.lastInWindow(tab)) {
    return done({ closed: false });
  }
  tab.door.close();
  return done({ closed: true });
};

const release: Operation<TabArgs> = async (w, ctx, args) => {
  const tab = w.tab(args.tab);
  if (!tab) {
    return failure('gone');
  }
  await w.release(tab);
  return done({ released: true });
};

const navigate: Operation<NavigateArgs> = async (w, ctx, args) => {
  const tab = w.tab(args.tab);
  if (!tab) {
    return failure('gone');
  }
  if (args.url !== undefined) {
    const origin = siteOf(args.url);
    if (origin === null) {
      return failure('not-allowed');
    }
    const asked = w.site(ctx.ext, origin, tab.door.windowId);
    if (asked !== 'allow') {
      return failure(asked);
    }
  }
  const from = { document: tab.door.document(), loads: tab.loads };
  if (args.url !== undefined) {
    tab.door.navigate(args.url);
  } else if (args.step === 'back') {
    tab.door.back();
  } else if (args.step === 'forward') {
    tab.door.forward();
  } else {
    tab.door.reload();
  }
  tab.dialogOpen = null;
  const settled = await settle(w, tab, ctx, from);
  if (settled) {
    tab.settled = true;
  }
  if (!tab.door.protocol.attached && tab.settled) {
    // A crashed page's protocol went with its renderer: attach again to the new one.
    await w.attach(tab, ctx);
  }
  // The site check after: a redirect, or a step back or forward, may have taken the tab to a site the extension
  // may not use (the destination of a step is not known before it moves).
  const after = siteAfter(w, ctx, tab);
  if (after !== null) {
    return failure(after);
  }
  return done({
    url: cap(tab.door.url(), AUTOMATION_LIMITS.url),
    title: cap(tab.door.title(), TITLE_MAX),
    settled,
  });
};

/** A picture at its DIP size: the door's is in device pixels (AM-4). */
function toDip(w: World, picture: Picture): Picture {
  if (picture.scale === 1 || picture.scale <= 0) {
    return picture;
  }
  const size = {
    width: Math.max(1, Math.round(picture.width / picture.scale)),
    height: Math.max(1, Math.round(picture.height / picture.scale)),
  };
  return w.image.resize(picture, size);
}

function sameAccount(a: AreaAccount, b: AreaAccount): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Two pictures of the same size, scale and pixels. */
function samePicture(a: Picture, b: Picture): boolean {
  if (a.width !== b.width || a.height !== b.height || a.scale !== b.scale) {
    return false;
  }
  if (a.bitmap.length !== b.bitmap.length) {
    return false;
  }
  for (let i = 0; i < a.bitmap.length; i += 1) {
    if (a.bitmap[i] !== b.bitmap[i]) {
      return false;
    }
  }
  return true;
}

/**
 * The window interface's picture once it rests: taken again `REST_GAP_MS` apart until two are the same, and no
 * later than `REST_MS` after automation's last input to it, when the last one goes out. `null`: the call was
 * stopped, or the interface gave no picture.
 */
async function restingUi(
  w: World,
  ctx: CallContext,
  win: WindowEntry,
  first: Picture,
): Promise<Picture | null> {
  let last = first;
  while (w.timers.now() + REST_GAP_MS <= win.uiInputAt + REST_MS) {
    await w.sleep(REST_GAP_MS, ctx.signal);
    if (ctx.signal.aborted) {
      return null;
    }
    const next = await win.door.ui.capture();
    if (next === null || ctx.signal.aborted) {
      return null;
    }
    if (samePicture(last, next)) {
      return next;
    }
    last = next;
  }
  return last;
}

/** The window as a person sees it (AM-4), the page grey when it may not be shown. */
async function windowPicture(
  w: World,
  ctx: CallContext,
  win: WindowEntry,
): Promise<{ picture: Picture; notes: string[] } | Code> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    // An overlay of the window UI that automation's input has just opened is still growing in: wait until it
    // has been drawn whole, so that the picture shows it where it settles. The wait does not hang on the raise:
    // the UI says it is raised only once its renderer has handled the press, and a slow one says so after this
    // call has come. A raise seen while waiting gives the overlay its whole time from then.
    let raised = win.door.account().raised;
    let grown = win.uiInputAt + OPENING_MS;
    while (w.timers.now() < grown) {
      await w.sleep(Math.min(POLL_MS, grown - w.timers.now()), ctx.signal);
      if (ctx.signal.aborted) {
        return 'busy';
      }
      if (!raised && win.door.account().raised) {
        raised = true;
        grown = Math.max(grown, w.timers.now() + OPENING_MS);
      }
    }
    const until = w.timers.now() + SETTLE_POINT_MS;
    let account = win.door.account();
    while (account.top === 'cover' || account.owed) {
      if (w.timers.now() >= until || ctx.signal.aborted) {
        return 'busy';
      }
      await w.sleep(POLL_MS, ctx.signal);
      account = win.door.account();
    }
    const notes: string[] = [];
    let page: TabEntry | null = null;
    let grey = false;
    if (account.page !== null) {
      const tabId = win.door.activeTab();
      const tab = tabId === null ? undefined : w.tab(tabId);
      const origin = tab && tab.door.shows() === 'web' ? siteOf(tab.door.url()) : null;
      const verdict = origin === null ? 'not-allowed' : w.siteState(ctx.ext, origin);
      if (tab && origin !== null && verdict === 'allow') {
        page = tab;
        ctx.reads.push({ tabId: tab.door.tabId, origin });
      } else {
        grey = true;
        notes.push(
          origin === null
            ? 'The page is grey: it is not a web page the extension may use.'
            : `The page is grey: the extension may not use ${origin} yet.`,
        );
      }
    }
    if (page !== null) {
      await fitIfHidden(page, ctx);
    }
    const [taken, pagePicture] = await Promise.all([
      win.door.ui.capture(),
      page === null ? Promise.resolve(null) : page.door.capture(),
    ]);
    if (taken === null || (page !== null && pagePicture === null)) {
      return 'busy';
    }
    // An overlay that automation's recent input opened may still be moving: the interface's picture goes out
    // once it rests. Never for a window that is not raised, or long after the input.
    const ui =
      account.raised && w.timers.now() < win.uiInputAt + REST_MS
        ? await restingUi(w, ctx, win, taken)
        : taken;
    if (ui === null) {
      return 'busy';
    }
    if (!sameAccount(account, win.door.account())) {
      continue;
    }
    const composed = composeWindow(
      account,
      toDip(w, ui),
      pagePicture === null ? null : toDip(w, pagePicture),
      grey,
    );
    if (composed === null) {
      return 'busy';
    }
    return { picture: composed, notes };
  }
  return 'busy';
}

const capture: Operation<CaptureArgs> = async (w, ctx, args) => {
  const key = 'tab' in args.target ? `tab:${args.target.tab}` : `window:${args.target.window}`;
  if (!w.mayCapture(key)) {
    return failure('busy');
  }
  let picture: Picture;
  let notes: string[] = [];
  let viewport: { width: number; height: number };
  if ('tab' in args.target) {
    const tab = w.tab(args.target.tab);
    if (!tab) {
      return failure('gone');
    }
    await fitIfHidden(tab, ctx);
    if (tab.door.size() === null) {
      await measured(w, ctx, tab);
    }
    let shot = await tab.door.capture();
    if (shot === null && !ctx.signal.aborted) {
      await tab.door.fit();
      shot = await tab.door.capture();
    }
    if (shot === null) {
      // A tab without a size is not a closed one: its window's page area may not be measured yet. `gone` is for a
      // tab that is no longer there.
      return failure(w.tab(args.target.tab) === undefined ? 'gone' : 'busy');
    }
    picture = toDip(w, shot);
    const size = tab.door.size();
    viewport =
      size === null
        ? { width: picture.width, height: picture.height }
        : { width: size.width, height: size.height };
  } else {
    const win = w.window(args.target.window);
    if (!win) {
      return failure('gone');
    }
    const made = await windowPicture(w, ctx, win);
    if (typeof made === 'string') {
      return failure(made);
    }
    picture = made.picture;
    notes = made.notes;
    const size = win.door.account().size;
    viewport = { width: size.width, height: size.height };
  }
  let width = picture.width;
  if (args.region) {
    const region: Rect = args.region;
    // A region lies wholly inside the picture (its DIP), or the scale it answers would not be the picture's.
    const inside =
      region.x >= 0 &&
      region.y >= 0 &&
      region.x + region.width <= picture.width / picture.scale &&
      region.y + region.height <= picture.height / picture.scale;
    const cropped = inside ? cropPicture(picture, region) : null;
    if (cropped === null) {
      return failure('out-of-reach');
    }
    picture = cropped;
    width = region.width;
  }
  const fitted = fitSize({ width: picture.width, height: picture.height }, args.fit);
  if (fitted.width !== picture.width || fitted.height !== picture.height) {
    picture = w.image.resize(picture, fitted);
  }
  const bytes =
    args.format === 'png'
      ? w.image.png(picture)
      : w.image.jpeg(picture, args.quality ?? JPEG_QUALITY);
  return done({
    mime: args.format === 'png' ? 'image/png' : 'image/jpeg',
    data: base64(bytes),
    width: picture.width,
    height: picture.height,
    viewport,
    scale: width > 0 ? picture.width / width : 1,
    notes,
  });
};

/** A press refused on a `<select>` or a colour input: their popups are the system's. `setValue` sets them. */
async function pressable(w: World, ctx: CallContext, spot: Spot): Promise<boolean> {
  if (spot.view !== 'page') {
    return true;
  }
  const node = await nodeAt(spot.protocol, spot.point, spot.door.zoom(), remaining(ctx, w.timers));
  return !(
    node &&
    (node.localName === 'select' || (node.localName === 'input' && node.type === 'color'))
  );
}

const pointer: Operation<PointerArgs> = async (w, ctx, args) => {
  const landing = await land(w, ctx, args.target, args.at);
  if (typeof landing === 'string') {
    return failure(landing);
  }
  if ('covered' in landing) {
    return done({ reached: landing.view, covered: cap(landing.covered, LABEL_MAX) });
  }
  let from: Spot | undefined;
  if (args.from !== undefined) {
    const start = await land(w, ctx, args.target, args.from);
    if (typeof start === 'string') {
      return failure(start);
    }
    if ('covered' in start) {
      return done({ reached: start.view, covered: cap(start.covered, LABEL_MAX) });
    }
    if (start.view !== landing.view) {
      return failure('out-of-reach');
    }
    from = start;
  }
  const button = args.button ?? 'left';
  if (args.action !== 'move' && !(await pressable(w, ctx, from ?? landing))) {
    return failure('out-of-reach');
  }
  const events = pointerInputs(args.action, landing.point, {
    ...(from === undefined ? {} : { from: from.point }),
    button,
    clicks: args.clicks ?? 1,
    modifiers: args.modifiers ?? [],
  });
  if (landing.tab && args.action === 'click' && button === 'right') {
    landing.tab.takesMenuUntil = w.timers.now() + TAKES_MENU_MS;
    landing.tab.takesMenuFor = ctx.ext;
  }
  const stop: { code: Code | null } = { code: null };
  const held = heldOf(w, landing, args.target);
  const sent = sendAll(
    inputOf(w, ctx, landing, windowOf(w, args.target), stop),
    events,
    held ?? noHeld(),
    ctx.signal,
  );
  if (args.action !== 'move') {
    notePress(w, args.target, landing.view);
  }
  if (stop.code !== null) {
    return failure(stop.code);
  }
  if (sent === 'gone') {
    return failure('gone');
  }
  return done({ reached: landing.view });
};

function noHeld(): Held {
  return { note: () => undefined, release: () => [] };
}

/** The view a window target's keys and text go to (AM-6). */
function keyView(win: WindowEntry): 'ui' | 'page' {
  const press = win.lastPress;
  return press !== null && press.activeTab === win.door.activeTab()
    ? press.view
    : win.door.keyboard();
}

/** The spot keys and text reach: the tab's page, or the view of a window that takes them. */
async function keySpot(w: World, ctx: CallContext, target: Target): Promise<Spot | Code> {
  const origin = { x: 0, y: 0 };
  if ('tab' in target) {
    const tab = w.tab(target.tab);
    if (!tab) {
      return 'gone';
    }
    await fitIfHidden(tab, ctx);
    return {
      view: 'page',
      door: tab.door,
      protocol: callProtocol(tab.door.protocol, ctx.signal),
      tab,
      point: origin,
    };
  }
  const win = w.window(target.window);
  if (!win) {
    return 'gone';
  }
  if (keyView(win) === 'ui') {
    const attached = await w.attachUi(win, ctx);
    return (
      attached ?? {
        view: 'ui',
        door: win.door.ui,
        protocol: callProtocol(win.door.ui.protocol, ctx.signal),
        tab: null,
        point: origin,
      }
    );
  }
  const tab = await activePage(w, win, ctx);
  if (typeof tab === 'string') {
    return tab;
  }
  await fitIfHidden(tab, ctx);
  return {
    view: 'page',
    door: tab.door,
    protocol: callProtocol(tab.door.protocol, ctx.signal),
    tab,
    point: origin,
  };
}

const keys: Operation<KeysArgs> = async (w, ctx, args) => {
  const read = readChords(args.chords, w.platform);
  if (!read.ok) {
    return failure(read.why === 'clipboard' ? 'not-allowed' : 'invalid');
  }
  const commandOf = createChordCommands(w.platform);
  if ('tab' in args.target && read.chords.some((chord) => commandOf(chord) !== undefined)) {
    // A background tab's `before-input-event` would run the command on the person's active tab (S3).
    return failure('not-allowed');
  }
  const spot = await keySpot(w, ctx, args.target);
  if (typeof spot === 'string') {
    return failure(spot);
  }
  const win = 'window' in args.target ? w.window(args.target.window) : undefined;
  const commands: JsonValue[] = [];
  const stop: { code: Code | null } = { code: null };
  const input = inputOf(w, ctx, spot, windowOf(w, args.target), stop);
  const held = heldOf(w, spot, args.target) ?? noHeld();
  let sent = 0;
  for (const chord of read.chords) {
    if (ctx.signal.aborted) {
      // The call has answered: nothing more of it is sent or run.
      return failure('stopped');
    }
    const id = commandOf(chord);
    const label = args.chords[sent] ?? '';
    if (win && id !== undefined && commandSpec(id).reserved !== true && spot.view === 'ui') {
      // Synthetic keys never fire the application menu's accelerators (S1): the command runner runs it.
      // Ran only when the runner carried it out: a vouched command waits for the person's yes, and is not said to
      // have run.
      const ran = !win.door.isModal() && !win.door.asking() && win.door.runCommand(id) === 'ran';
      commands.push({ chord: label, id, ran });
      sent += 1;
      continue;
    }
    const result = sendAll(input, chordInputs(chord, w.platform), held, ctx.signal);
    if (stop.code !== null) {
      return failure(stop.code);
    }
    if (result !== 'sent') {
      return failure(result === 'gone' ? 'gone' : 'stopped');
    }
    if (id !== undefined) {
      commands.push({ chord: label, id, ran: commandSpec(id).reserved === true });
    }
    sent += 1;
  }
  return done({ sent, commands });
};

const typeText: Operation<TextArgs> = async (w, ctx, args) => {
  const spot = await keySpot(w, ctx, args.target);
  if (typeof spot === 'string') {
    return failure(spot);
  }
  if (w.window(windowOf(w, args.target))?.door.asking()) {
    return failure('asking');
  }
  const moved = spot.tab === null ? null : stillSeen(w, ctx, spot.tab);
  if (moved !== null) {
    return failure(moved);
  }
  try {
    await spot.protocol.send('Input.insertText', { text: args.text }, remaining(ctx, w.timers));
  } catch {
    return failed(spot.tab);
  }
  return done({ sent: args.text.length });
};

const scroll: Operation<ScrollArgs> = async (w, ctx, args) => {
  const landing = await land(w, ctx, args.target, args.at);
  if (typeof landing === 'string') {
    return failure(landing);
  }
  if ('covered' in landing) {
    return done({ reached: landing.view, covered: cap(landing.covered, LABEL_MAX) });
  }
  const stop: { code: Code | null } = { code: null };
  const held = heldOf(w, landing, args.target) ?? noHeld();
  const sent = sendAll(
    inputOf(w, ctx, landing, windowOf(w, args.target), stop),
    wheelInputs(landing.point, args.dx, args.dy, []),
    held,
    ctx.signal,
  );
  if (stop.code !== null) {
    return failure(stop.code);
  }
  return sent === 'gone' ? failure('gone') : done({ reached: landing.view });
};

/** The protocol a reference's node lives behind, and the tab when it is a page's. */
async function refProtocol(
  w: World,
  ctx: CallContext,
  target: Target,
  ref: string,
): Promise<{ entry: RefEntry; protocol: ProtocolDoor<UiMethod>; tab: TabEntry | null } | Code> {
  if ('tab' in target) {
    const tab = w.tab(target.tab);
    if (!tab) {
      return 'gone';
    }
    const entry = refEntry(tab.refs, ref);
    if (typeof entry === 'string') {
      return entry;
    }
    await fitIfHidden(tab, ctx);
    return { entry, protocol: callProtocol(tab.door.protocol, ctx.signal), tab };
  }
  const win = w.window(target.window);
  if (!win) {
    return 'gone';
  }
  const entry = refEntry(win.refs, ref);
  if (typeof entry === 'string') {
    return entry;
  }
  if (entry.view === 'ui') {
    const attached = await w.attachUi(win, ctx);
    return (
      attached ?? { entry, protocol: callProtocol(win.door.ui.protocol, ctx.signal), tab: null }
    );
  }
  const tab = await activePage(w, win, ctx);
  if (typeof tab === 'string') {
    return tab;
  }
  await fitIfHidden(tab, ctx);
  return { entry, protocol: callProtocol(tab.door.protocol, ctx.signal), tab };
}

const revealOp: Operation<RevealArgs> = async (w, ctx, args) => {
  const found = await refProtocol(w, ctx, args.target, args.ref);
  if (typeof found === 'string') {
    return failure(found);
  }
  const result = await reveal(found.protocol, found.entry, remaining(ctx, w.timers));
  return result === 'gone' ? failure('stale-ref') : done({ revealed: true });
};

const FRAMES_MAX = 32;

/** The child frames of `Page.getFrameTree`'s answer, breadth first, `FRAMES_MAX` at most. */
export function childFrames(value: unknown): {
  readonly main: string | null;
  readonly children: readonly string[];
} {
  const root = record(record(value)?.['frameTree']);
  const main = text(record(root?.['frame'])?.['id']);
  const children: string[] = [];
  const queue: unknown[] = Array.isArray(root?.['childFrames'])
    ? [...(root['childFrames'] as unknown[])]
    : [];
  while (queue.length > 0 && children.length < FRAMES_MAX) {
    const node = record(queue.shift());
    const id = text(record(node?.['frame'])?.['id']);
    if (id !== null && id.length <= 128) {
      children.push(id);
    }
    const more = node?.['childFrames'];
    if (Array.isArray(more)) {
      queue.push(...(more as unknown[]));
    }
  }
  return { main: main !== null && main.length <= 128 ? main : null, children };
}

/** A page's nodes, read frame by frame (AM-11): the main frame's, and each child frame's under its owner. */
interface PageNodes {
  readonly nodes: readonly AxNode[];
  readonly frames: readonly OutlineFrame[];
}

/** The `backendNodeId` of `DOM.getFrameOwner`'s answer, or `null`. */
function frameOwner(value: unknown): number | null {
  const id = record(value)?.['backendNodeId'];
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * A page's nodes, frame by frame (AM-11): `too-large` past `treeNodes` in all. A child frame whose owner cannot be
 * read is left out, so the `Iframe` that holds it prints out of reach.
 */
async function pageNodes(
  w: World,
  ctx: CallContext,
  tab: TabEntry,
): Promise<PageNodes | 'too-large' | Code> {
  const ms = (): number => remaining(ctx, w.timers);
  const protocol = callProtocol(tab.door.protocol, ctx.signal);
  try {
    const children = childFrames(await protocol.send('Page.getFrameTree', {}, ms()));
    const main = readAxTree(
      await protocol.send('Accessibility.getFullAXTree', {}, ms()),
      AUTOMATION_LIMITS.treeNodes,
    );
    if (main === null) {
      return 'gone';
    }
    if (main === 'too-large') {
      return 'too-large';
    }
    let count = main.length;
    const frames: OutlineFrame[] = [];
    for (const frameId of children.children) {
      const owner = frameOwner(
        await protocol.send('DOM.getFrameOwner', { frameId }, ms()).catch(() => null),
      );
      if (owner === null) {
        continue;
      }
      const read = readAxTree(
        await protocol.send('Accessibility.getFullAXTree', { frameId }, ms()),
        AUTOMATION_LIMITS.treeNodes - count,
      );
      if (read === 'too-large') {
        return 'too-large';
      }
      if (read === null) {
        continue;
      }
      count += read.length;
      frames.push({
        owner,
        nodes: read.map((node) => (node.frameId === null ? { ...node, frameId } : node)),
      });
    }
    return { nodes: main, frames };
  } catch {
    const result = failed(tab);
    return result.ok ? 'gone' : result.code;
  }
}

/** Every node of a page's read, its frames' too. */
function allNodes(read: PageNodes): readonly AxNode[] {
  return [...read.nodes, ...read.frames.flatMap((frame) => frame.nodes)];
}

function noteNames(names: Map<number, string>, nodes: readonly AxNode[]): void {
  names.clear();
  for (const node of nodes) {
    if (node.backendNodeId !== null) {
      names.set(node.backendNodeId, `${node.role} ${quoted(node.name, 120)}`);
    }
  }
}

function pageHeader(tab: TabEntry): string {
  return `page ${quoted(tab.door.title(), TITLE_MAX)} ${quoted(tab.door.url(), AUTOMATION_LIMITS.url)}`;
}

const tree: Operation<TreeArgs> = async (w, ctx, args) => {
  const options = { filter: args.filter, depth: args.depth, maxChars: args.maxChars };
  if ('tab' in args.target) {
    const tab = w.tab(args.target.tab);
    if (!tab) {
      return failure('gone');
    }
    let from: RefEntry | undefined;
    if (args.from !== undefined) {
      const entry = refEntry(tab.refs, args.from);
      if (typeof entry === 'string') {
        return failure(entry);
      }
      from = entry;
    }
    await fitIfHidden(tab, ctx);
    const nodes = await pageNodes(w, ctx, tab);
    if (nodes === 'too-large') {
      return failure('invalid', 'failed');
    }
    if (typeof nodes === 'string') {
      return failure(nodes);
    }
    noteNames(tab.names, allNodes(nodes));
    const made = buildOutline(
      { page: { view: 'page', nodes: nodes.nodes, frames: nodes.frames, header: pageHeader(tab) } },
      tab.refs,
      from === undefined ? options : { ...options, from },
    );
    return done({ outline: made.outline, refs: made.refs, truncated: made.truncated });
  }
  const win = w.window(args.target.window);
  if (!win) {
    return failure('gone');
  }
  let from: RefEntry | undefined;
  if (args.from !== undefined) {
    const entry = refEntry(win.refs, args.from);
    if (typeof entry === 'string') {
      return failure(entry);
    }
    from = entry;
  }
  const attached = await w.attachUi(win, ctx);
  if (attached !== null) {
    return failure(attached);
  }
  let uiNodes: readonly AxNode[] | 'too-large' | null;
  try {
    uiNodes = readAxTree(
      await callProtocol(win.door.ui.protocol, ctx.signal).send(
        'Accessibility.getFullAXTree',
        {},
        remaining(ctx, w.timers),
      ),
      AUTOMATION_LIMITS.treeNodes,
    );
  } catch {
    return failure('gone');
  }
  if (uiNodes === 'too-large') {
    return failure('invalid', 'failed');
  }
  if (uiNodes === null) {
    return failure('gone');
  }
  const ui: OutlineSource = { view: 'ui', nodes: uiNodes, header: `window ${win.door.windowId}` };
  let page: OutlineSource | undefined;
  // The page joins under "Page content" only when the active tab shows a web page whose site is allowed.
  const tabId = win.door.activeTab();
  const tab = tabId === null ? undefined : w.tab(tabId);
  const origin = tab && tab.door.shows() === 'web' ? siteOf(tab.door.url()) : null;
  if (tab && origin !== null && w.siteState(ctx.ext, origin) === 'allow' && !tab.dialogOpen) {
    if ((await w.attach(tab, ctx)) === null) {
      await fitIfHidden(tab, ctx);
      const nodes = await pageNodes(w, ctx, tab);
      if (nodes === 'too-large') {
        return failure('invalid', 'failed');
      }
      if (typeof nodes !== 'string') {
        page = { view: 'page', nodes: nodes.nodes, frames: nodes.frames, header: pageHeader(tab) };
        ctx.reads.push({ tabId: tab.door.tabId, origin });
      }
    }
  }
  noteNames(
    win.names,
    page === undefined
      ? uiNodes
      : [...uiNodes, ...page.nodes, ...(page.frames ?? []).flatMap((frame) => frame.nodes)],
  );
  const made = buildOutline(
    page === undefined ? { ui } : { ui, page },
    win.refs,
    from === undefined ? options : { ...options, from },
  );
  return done({ outline: made.outline, refs: made.refs, truncated: made.truncated });
};

const pageText: Operation<PageTextArgs> = async (w, ctx, args) => {
  const tab = w.tab(args.tab);
  if (!tab) {
    return failure('gone');
  }
  let value: unknown;
  try {
    value = await tab.door.isolated(pageTextScript(args.maxChars));
  } catch {
    return failed(tab);
  }
  const read = readPageText(value, args.maxChars);
  if (read === null) {
    return failure('gone');
  }
  return done({
    title: cap(read.title, TITLE_MAX),
    url: cap(read.url, AUTOMATION_LIMITS.url),
    text: cap(read.text, args.maxChars),
    truncated: read.truncated,
  });
};

const setValue: Operation<SetValueArgs> = async (w, ctx, args) => {
  const found = await refProtocol(w, ctx, args.target, args.ref);
  if (typeof found === 'string') {
    return failure(found);
  }
  const moved = found.tab === null ? null : stillSeen(w, ctx, found.tab);
  if (moved !== null) {
    return failure(moved);
  }
  const result = await setFormValue(
    found.protocol,
    found.entry,
    args.value,
    remaining(ctx, w.timers),
  );
  if (result === 'gone') {
    return failure('stale-ref');
  }
  if (!result.ok) {
    if (result.why === 'file') {
      return failure('not-allowed');
    }
    return failure(result.why === 'disabled' ? 'out-of-reach' : 'invalid');
  }
  return done({
    value:
      typeof result.value === 'string' ? cap(result.value, AUTOMATION_LIMITS.text) : result.value,
  });
};

/**
 * `Runtime.evaluate`'s parameters, every one main's: the page's own world (no `contextId`, `uniqueContextId`,
 * `includeCommandLineAPI` or `replMode`), so the code never runs in `PAGE_WORLD`.
 */
export function evaluateParams(code: string, timeoutMs: number): Readonly<Record<string, unknown>> {
  return {
    expression: code,
    awaitPromise: true,
    returnByValue: true,
    timeout: timeoutMs,
    silent: true,
    userGesture: false,
  };
}

/** `Runtime.evaluate`'s answer: its value's JSON cut to `result` characters, or the exception's text. */
export function readEvaluate(answer: unknown): JsonValue | null {
  const read = record(answer);
  if (read === null) {
    return null;
  }
  const details = record(read['exceptionDetails']);
  if (details !== null) {
    const description =
      text(record(details['exception'])?.['description']) ?? text(details['text']) ?? 'Exception';
    return { exception: cap(description, AUTOMATION_LIMITS.logEntry) };
  }
  const result = record(read['result']);
  if (result === null) {
    return null;
  }
  const value = Object.hasOwn(result, 'value') ? result['value'] : null;
  if (measureJson(value, RESULT_LIMITS) === null) {
    return { exception: 'The value is not plain JSON within the limits.' };
  }
  const json = JSON.stringify(value) ?? 'null';
  const truncated = json.length > AUTOMATION_LIMITS.result;
  return { result: truncated ? json.slice(0, AUTOMATION_LIMITS.result) : json, truncated };
}

const evaluate: Operation<EvaluateArgs> = async (w, ctx, args) => {
  const tab = w.tab(args.tab);
  if (!tab) {
    return failure('gone');
  }
  const moved = stillSeen(w, ctx, tab);
  if (moved !== null) {
    return failure(moved);
  }
  let answer: unknown;
  try {
    answer = await callProtocol(tab.door.protocol, ctx.signal).send(
      'Runtime.evaluate',
      evaluateParams(args.code, args.timeoutMs),
      Math.max(1, ctx.deadline - w.timers.now()),
    );
  } catch {
    return failed(tab);
  }
  const value = readEvaluate(answer);
  return value === null ? failure('gone') : done(value);
};

/** What a page of `origin` said may be answered to `ext` only while that site is allowed for it. */
function mayHear(w: World, ext: string, origin: string | null): boolean {
  return origin !== null && w.siteState(ext, origin) === 'allow';
}

function logOf(
  w: World,
  ctx: CallContext,
  args: LogArgs,
): { list: readonly LogEntry[]; clear: () => void } | null {
  const target: Target = 'target' in args ? args.target : { tab: args.tab };
  if ('tab' in target) {
    const tab = w.tab(target.tab);
    return tab
      ? {
          list: tab.console.filter((entry) => mayHear(w, ctx.ext, entry.origin)),
          clear: () => (tab.console = []),
        }
      : null;
  }
  // The window's own interface: Oriel's, no site's.
  const win = w.window(target.window);
  return win ? { list: win.console, clear: () => (win.console = []) } : null;
}

const consoleOp: Operation<LogArgs> = async (w, ctx, args) => {
  const log = logOf(w, ctx, args);
  if (log === null) {
    return failure('gone');
  }
  if ('target' in args && 'window' in args.target) {
    const win = w.window(args.target.window);
    if (win) {
      const attached = await w.attachUi(win, ctx);
      if (attached !== null) {
        return failure(attached);
      }
    }
  }
  const entries = log.list.map((entry) => ({ level: entry.level, text: entry.text, at: entry.at }));
  if (args.clear) {
    log.clear();
  }
  return done({ entries });
};

const requests: Operation<LogArgs> = async (w, ctx, args) => {
  const target: Target = 'target' in args ? args.target : { tab: args.tab };
  if (!('tab' in target)) {
    return failure('invalid');
  }
  const tab = w.tab(target.tab);
  if (!tab) {
    return failure('gone');
  }
  // The tab's requests are recorded from its first `requests` on: `began` says that this call began it, so that
  // the extension can say why none are listed yet.
  const began = !tab.network;
  if (began) {
    try {
      await callProtocol(tab.door.protocol, ctx.signal).send(
        'Network.enable',
        {},
        remaining(ctx, w.timers),
      );
    } catch {
      return failed(tab);
    }
    tab.network = true;
  }
  const entries = tab.requests
    .filter((entry) => mayHear(w, ctx.ext, entry.origin))
    .map((entry) => ({
      url: entry.url,
      method: entry.method,
      status: entry.status,
      kind: entry.kind,
    }));
  if (args.clear) {
    tab.requests = [];
    tab.requestIds.clear();
  }
  return done({ entries, began });
};

const dialog: Operation<DialogArgs> = async (w, ctx, args) => {
  const tab = w.tab(args.tab);
  if (!tab) {
    return failure('gone');
  }
  // A dialog of a page whose site the extension may not use is never told (its refused list still says one came).
  const now = tab.dialogOpen !== null && mayHear(w, ctx.ext, tab.dialogOpen.origin);
  const last = tab.dialogLast !== null && mayHear(w, ctx.ext, tab.dialogLast.origin);
  const shown = now ? tab.dialogOpen : last ? tab.dialogLast : null;
  const open = now;
  tab.dialogLast = null;
  return Promise.resolve(
    done(shown === null ? null : { type: shown.type, message: shown.message, open }),
  );
};

/** The page's offer while it is good: until its next input, its next document, or `menuMs`. */
export function liveOffer(w: World, tab: TabEntry): Offer | null {
  const offer = tab.offer;
  if (
    offer === null ||
    offer.input !== tab.inputs ||
    offer.document !== tab.door.document() ||
    w.timers.now() - offer.at >= AUTOMATION_LIMITS.menuMs
  ) {
    tab.offer = null;
    return null;
  }
  return offer;
}

function itemsOf(offer: Offer | null): JsonValue[] {
  return (offer?.menu.items ?? []).map((item) => ({
    index: item.index,
    id: cap(item.id, 64),
    label: cap(item.label, LABEL_MAX),
    enabled: item.enabled,
  }));
}

const menu: Operation<MenuArgs> = async (w, ctx, args) => {
  const tabOf = (): TabEntry | undefined => {
    if ('tab' in args.target) {
      return w.tab(args.target.tab);
    }
    const win = w.window(args.target.window);
    const active = win?.door.activeTab() ?? null;
    return active === null ? undefined : w.tab(active);
  };
  if (args.at === undefined) {
    const tab = tabOf();
    if (tab && 'window' in args.target) {
      // The active tab's menu, through the window: its site must be allowed for the window's controller too.
      const origin = shownSite(tab.door.shows(), tab.door.url());
      if (origin === null) {
        return failure('not-allowed');
      }
      const verdict = w.site(ctx.ext, origin, args.target.window);
      if (verdict !== 'allow') {
        return failure(verdict);
      }
      ctx.reads.push({ tabId: tab.door.tabId, origin });
    }
    const live = tab ? liveOffer(w, tab) : null;
    // Only the extension whose right-click the page answered reads or chooses its menu.
    const offer = live !== null && live.ext === ctx.ext ? live : null;
    if (args.choose === undefined) {
      return done({ items: itemsOf(offer) });
    }
    if (offer === null) {
      return failure('gone');
    }
    const chosen = offer.menu.choose(args.choose);
    if (tab) {
      tab.offer = null;
    }
    return chosen ? done({ chosen: true }) : failure('invalid');
  }
  const landing = await land(w, ctx, args.target, args.at);
  if (typeof landing === 'string') {
    return failure(landing);
  }
  if ('covered' in landing) {
    return done({ items: [], covered: cap(landing.covered, LABEL_MAX) });
  }
  const events = pointerInputs('click', landing.point, {
    button: 'right',
    clicks: 1,
    modifiers: [],
  });
  const stop: { code: Code | null } = { code: null };
  const tab = landing.tab;
  if (tab) {
    tab.offer = null;
    tab.takesMenuUntil = w.timers.now() + TAKES_MENU_MS;
    tab.takesMenuFor = ctx.ext;
  }
  const sent = sendAll(
    inputOf(w, ctx, landing, windowOf(w, args.target), stop),
    events,
    heldOf(w, landing, args.target) ?? noHeld(),
    ctx.signal,
  );
  notePress(w, args.target, landing.view);
  if (stop.code !== null) {
    return failure(stop.code);
  }
  if (sent === 'gone') {
    return failure('gone');
  }
  if (tab === null) {
    return done({ items: [], drawn: 'ui' });
  }
  const until = w.timers.now() + MENU_WAIT_MS;
  while (tab.offer === null && !ctx.signal.aborted && w.timers.now() < until) {
    await new Promise<void>((resolve) => {
      tab.offerWaiters.add(resolve);
      void w.sleep(POLL_MS, ctx.signal).then(resolve);
    });
  }
  return done({ items: itemsOf(tab.offer?.ext === ctx.ext ? tab.offer : null) });
};

const command: Operation<CommandArgs> = async (w, ctx, args) => {
  const win = w.window(args.window);
  if (!win) {
    return failure('gone');
  }
  if (!isCommandId(args.id)) {
    return failure('invalid');
  }
  if (win.door.isModal()) {
    // The window UI's overlay is open: a command runs no more than its chord would (`keys`).
    return failure('asking');
  }
  // The command runner checks `reachOfCommand` as for any press, and says what became of the command: a vouched one
  // runs only on the person's yes, which is never waited for, and one refused did not run.
  const outcome = win.door.runCommand(args.id);
  if (outcome === 'asked') {
    return Promise.resolve(failure('asking'));
  }
  return Promise.resolve(outcome === 'ran' ? done({ ran: true }) : failure('not-allowed'));
};

const resize: Operation<ResizeArgs> = async (w, ctx, args) => {
  const win = w.window(args.window);
  if (!win) {
    return failure('gone');
  }
  const size = win.door.resize({ width: args.width, height: args.height });
  return Promise.resolve(done({ width: size.width, height: size.height }));
};

/** Every operation of `AUTOMATION`, by name: one missing does not compile. */
export const OPERATIONS: { readonly [O in OpName]: Operation<never> } = {
  targets,
  open,
  close,
  release,
  navigate,
  capture,
  pointer,
  keys,
  text: typeText,
  scroll,
  reveal: revealOp,
  tree,
  pageText,
  setValue,
  evaluate,
  console: consoleOp,
  requests,
  dialog,
  menu,
  command,
  resize,
};

/** The target an operation's arguments name, if any. */
export function targetOf(op: OpName, args: unknown): Target | null {
  const read = record(args);
  if (read === null) {
    return null;
  }
  if (op === 'command' || op === 'resize') {
    return { window: String(read['window']) };
  }
  const target = record(read['target']);
  if (target !== null) {
    return typeof target['tab'] === 'string'
      ? { tab: target['tab'] }
      : { window: String(target['window']) };
  }
  return typeof read['tab'] === 'string' ? { tab: read['tab'] } : null;
}

/** Main's handlers for the extension host's `automation.*` calls: each runs `automation.call`. */
export function automationHandlers(automation: Automation): NamespaceHandlers<'automation'> {
  const run =
    (op: OpName) =>
    (
      args: unknown,
      caller: { readonly id: string; readonly signal: AbortSignal },
    ): Promise<Answer> =>
      automation.call(caller.id, op, args, caller.signal);
  return {
    targets: run('targets'),
    open: run('open'),
    close: run('close'),
    release: run('release'),
    navigate: run('navigate'),
    capture: run('capture'),
    pointer: run('pointer'),
    keys: run('keys'),
    text: run('text'),
    scroll: run('scroll'),
    reveal: run('reveal'),
    tree: run('tree'),
    pageText: run('pageText'),
    setValue: run('setValue'),
    evaluate: run('evaluate'),
    console: run('console'),
    requests: run('requests'),
    dialog: run('dialog'),
    menu: run('menu'),
    command: run('command'),
    resize: run('resize'),
  };
}
