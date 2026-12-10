/**
 * The automation service (plan A.7): what an extension that holds `automation` may do in its tabs, and with
 * `interface` in a window's own interface, through the doors the tab controller and the window hand it.
 *
 * Targets come to it; it never looks for them. A private window's tabs and interface are never handed over, so
 * it never lists, sees or touches one. Every call goes through the same steps in order (`call`), and Stop always
 * works, in A.7's order with AM-3's metrics override (`stop`). Pure: no `electron` here.
 */
import { type ControlState, type ExtensionPermission, type OrielPlatform } from '@oriel/contract';
import { AUTOMATION, AUTOMATION_LIMITS, type Target } from '../../extension-host/api-automation';
import type { Answer } from '../../extension-host/ext-protocol';
import type { ExtensionsService } from '../extensions/types';
import type { Timers } from '../ipc/throttle';
import {
  answerOf,
  callProtocol,
  type CallContext,
  type Code,
  createRateLimit,
  DIALOG_FREE_OPS,
  failure,
  firstSettle,
  type FromPage,
  isOpName,
  noteRequestEvent,
  type OpName,
  type OpResult,
  OPERATIONS,
  pushCapped,
  readConsoleEvent,
  readDialogEvent,
  READING_OPS,
  type Refusal,
  REFUSED_MAX,
  SHOWN_SITE_OPS,
  type TabEntry,
  targetOf,
  type WindowEntry,
  type World,
} from './automation-ops';
import type { ImageKit } from './capture';
import { controlOf, ACTING_MS, type TabRecord, type WindowRecord } from './control-state';
import type { OfferedMenu, TabDoor, WindowDoor } from './doors';
import { createHeld, type Held } from './input';
import { createRefTable } from './refs';
import {
  readSiteAnswer,
  type RunAnswer,
  shownSite,
  siteOf,
  siteQuestionFor,
  siteStateOf,
  siteVerdict,
} from './site-grants';

export { AUTOMATION_LIMITS, type At, type Target } from '../../extension-host/api-automation';

export interface Automation {
  tabOpened(door: TabDoor, opener: string | null): void;
  tabGone(tabId: string): void;
  windowOpened(door: WindowDoor): void;
  windowGone(windowId: string): void;
  /** True: under control, and given the screen back. */
  pageFullscreen(tabId: string): boolean;
  /** A download the page began was refused because the tab is under control: it goes on the tab's refused list. */
  downloadRefused(tabId: string): void;
  /** True: the input now arriving is automation's. */
  agentInput(tabId: string): boolean;
  /**
   * An extension holds the tab, or controls the window that shows it, or its script ran in the document the tab
   * shows now (which stays under control after the tab is released, until the tab leaves that document).
   */
  controlled(tabId: string): boolean;
  /**
   * An extension controls the window that shows the tab and may not see its page (no web page of a site allowed
   * for it, a `file:` page included): the window's own interface then tells nothing of the page, and its find
   * band neither searches it nor counts (final security review, F1).
   */
  pageHidden(tabId: string): boolean;
  /**
   * The name of the extension whose script ran in the document the tab shows now, whether or not it still holds
   * the tab; `null` otherwise.
   */
  scriptedBy(tabId: string): string | null;
  /**
   * Whether a press in the window's own interface may load `url` (the address bar, a bookmark, Home): any address
   * while no extension controls the window; else one of Oriel's own pages, or a site its controller may use. A
   * site nothing says of yet is asked about once, in the window, and refused meanwhile.
   */
  mayOpen(windowId: string, url: string): boolean;
  takesMenu(tabId: string): boolean;
  offerMenu(tabId: string, menu: OfferedMenu): void;
  call(extensionId: string, op: string, args: unknown, signal: AbortSignal): Promise<Answer>;
  stop(extensionId?: string): void;
  allowAgain(extensionId: string): void;
  handOver(tabId: string, extensionId: string): void;
  takeBack(tabId: string): void;
  ended(extensionId: string): void;
  /**
   * What the person answered about sites for this run, for that extension, goes, and its open site questions are
   * dismissed: the code under its id changed or went (part C's replace and Remove), or its sites were forgotten.
   * An answer was given about other code, or about sites the person has since taken back.
   */
  forget(extensionId: string): void;
  control(windowId: string): ControlState;
  subscribe(listener: (windowId: string) => void): () => void;
  close(): void;
}

/** What the service is made from (the seam: `electron/main/app/services.ts`). */
export interface AutomationDeps {
  /** `get` lists every extension, so that a Stop of every one also stops one that holds nothing yet. */
  readonly extensions: Pick<
    ExtensionsService,
    'name' | 'holds' | 'site' | 'keepSite' | 'deliver' | 'hold' | 'get'
  >;
  /** Opens a tab in a normal window (the given one, or the one the person used last) and answers its id. */
  readonly openTab: (windowId: string | null, url: string, background: boolean) => string | null;
  /**
   * Opens the person's own new tab (the one the new-tab command opens, never a caller's address) in a normal
   * window, as `openTab` does, and answers its id. Absent: `open` without an address answers `not-allowed`.
   */
  readonly openEmpty?: (windowId: string | null, background: boolean) => string | null;
  /** The normal window the person used last, for a question about `open` without a window. */
  readonly lastWindow: () => string | null;
  /** Main's own picture tools behind a plain shape (U4's `ImageKit`). */
  readonly image: ImageKit;
  readonly platform: OrielPlatform;
  /**
   * A development Oriel the bridge started (`ORIEL_AUTOMATION_SEED`). The site check does not read it: the
   * extensions service answers `allow` for the seeded extension's sites (`every-site`), and nothing else does.
   */
  readonly seeded: boolean;
  /** The service's monotonic clock and its timers. */
  readonly timers: Timers;
  /** Milliseconds since the epoch, for the refused list. */
  readonly now: () => number;
}

/** A page's opener is automation's when its last input reached the opener within this long. */
const OPENER_MS = 1_000;
/** Each protocol call of an attach. */
const ATTACH_MS = 1_000;
/** Each best-effort call of a release (focus emulation, the metrics override). */
const LET_GO_MS = 100;
/** How long a holder's arrival waits for the tab's first settle before it attaches (`open`'s own limit). */
const ARRIVAL_MS = AUTOMATION.open.ms;

interface CallRecord {
  readonly ext: string;
  readonly tabId: string | null;
  readonly windowId: string | null;
  abort(code: Code): void;
}

/** The operations that need the tab's protocol attached before they run. */
const WITHOUT_PROTOCOL: ReadonlySet<OpName> = new Set<OpName>([
  'targets',
  'open',
  'close',
  'release',
  'navigate',
  'command',
  'resize',
]);

/** The service (the seam: `electron/main/app/services.ts` makes it once). */
export function createAutomation(deps: AutomationDeps): Automation {
  const { extensions, timers } = deps;
  const tabs = new Map<string, TabEntry>();
  const windows = new Map<string, WindowEntry>();
  const unlisten = new Map<string, (() => void)[]>();
  const stopped: string[] = [];
  /** Every extension that has called in this run: a Stop of every one stops them too. */
  const callers = new Set<string>();
  const calls = new Map<string, Set<CallRecord>>();
  const runAnswers = new Map<string, Map<string, RunAnswer>>();
  const asking = new Map<string, Map<string, AbortController>>();
  const holding = new Map<string, () => void>();
  const pendingOpen = new Map<string, string>();
  const actingTimers = new Map<string, unknown>();
  const idleTimers = new Map<string, unknown>();
  const listeners = new Set<(windowId: string) => void>();
  const published = new Map<string, string>();
  const enabled = new WeakSet<TabEntry>();
  const detaching = new WeakSet<object>();
  const tabSerials = new Map<string, number>();
  const mayCapture = createRateLimit(timers.now, AUTOMATION_LIMITS.capturesPerSecond);
  let closed = false;
  /** Stops under way: what changes meanwhile is published once, at the end of each (Stop's step 8). */
  let finishing = 0;

  // -------------------------------------------------------------------------------------------------------------
  // Records and publishing

  function tabRecords(): TabRecord[] {
    const records: TabRecord[] = [];
    for (const tab of tabs.values()) {
      if (tab.holder !== null && tab.how !== null) {
        records.push({
          tabId: tab.door.tabId,
          windowId: tab.door.windowId,
          holder: tab.holder,
          how: tab.how,
          running: tab.running,
          lastEnd: tab.lastEnd,
        });
      }
    }
    return records;
  }

  function windowRecords(): WindowRecord[] {
    const records: WindowRecord[] = [];
    for (const win of windows.values()) {
      if (win.controller !== null) {
        records.push({ windowId: win.door.windowId, holder: win.controller, last: win.last });
      }
    }
    return records;
  }

  function control(windowId: string): ControlState {
    return controlOf(
      { tabs: tabRecords(), windows: windowRecords(), stopped },
      windowId,
      (id) => extensions.name(id),
      timers.now(),
    );
  }

  function publish(): void {
    if (finishing > 0) {
      return;
    }
    const ids = new Set<string>([...windows.keys(), ...published.keys()]);
    for (const tab of tabs.values()) {
      ids.add(tab.door.windowId);
    }
    for (const id of ids) {
      const state = control(id);
      const text = JSON.stringify(state);
      const known = windows.has(id) || [...tabs.values()].some((tab) => tab.door.windowId === id);
      if (!known) {
        published.delete(id);
        continue;
      }
      if (published.get(id) !== text) {
        published.set(id, text);
        for (const listener of [...listeners]) {
          listener(id);
        }
      }
    }
  }

  function holdsSomething(ext: string): boolean {
    for (const tab of tabs.values()) {
      if (tab.holder === ext) {
        return true;
      }
    }
    for (const win of windows.values()) {
      if (win.controller === ext) {
        return true;
      }
    }
    return false;
  }

  /** `extensions.hold` is kept while the extension holds a tab or a window, or has a call open. */
  function syncHold(ext: string): void {
    const wants = holdsSomething(ext) || (calls.get(ext)?.size ?? 0) > 0;
    const release = holding.get(ext);
    if (wants && release === undefined) {
      holding.set(ext, extensions.hold(ext));
    } else if (!wants && release !== undefined) {
      holding.delete(ext);
      release();
    }
  }

  /** `automation.changed`, only to an extension that holds something or was just stopped. */
  function changed(ext: string, justStopped = false): void {
    if (justStopped || holdsSomething(ext)) {
      void extensions.deliver(ext, 'automation.changed', {}).catch(() => undefined);
    }
  }

  function refuse(tab: TabEntry, what: Refusal): void {
    pushCapped(tab.refused, { what, at: deps.now() }, REFUSED_MAX);
  }

  // -------------------------------------------------------------------------------------------------------------
  // Sites

  function site(ext: string, origin: string, windowId: string | null): 'allow' | Code {
    const verdict = siteVerdict(
      extensions.site(ext, origin),
      runAnswers.get(ext)?.get(origin),
      asking.get(ext)?.has(origin) === true,
    );
    if (verdict !== 'ask') {
      return verdict;
    }
    return ask(ext, origin, windowId);
  }

  function siteState(ext: string, origin: string): 'allow' | 'block' | 'ask' {
    return siteStateOf(
      siteVerdict(
        extensions.site(ext, origin),
        runAnswers.get(ext)?.get(origin),
        asking.get(ext)?.has(origin) === true,
      ),
    );
  }

  /** Asks the person once, in the window, and answers `site-asked` at once: never waits for the person. */
  function ask(ext: string, origin: string, windowId: string | null): Code {
    const win = windowId === null ? undefined : windows.get(windowId);
    if (!win) {
      // No window to ask in: nothing can be allowed now.
      return 'site-refused';
    }
    const questions = asking.get(ext) ?? new Map<string, AbortController>();
    asking.set(ext, questions);
    const controller = new AbortController();
    questions.set(origin, controller);
    const settled = (answer: { readonly yes: boolean; readonly checked: boolean } | null): void => {
      if (questions.get(origin) !== controller) {
        return;
      }
      questions.delete(origin);
      const read = readSiteAnswer(answer);
      if (read === null) {
        return;
      }
      if ('keep' in read) {
        extensions.keepSite(ext, origin, read.keep);
      } else {
        const answers = runAnswers.get(ext) ?? new Map<string, RunAnswer>();
        answers.set(origin, read.run);
        runAnswers.set(ext, answers);
      }
      changed(ext);
    };
    win.door
      .ask(siteQuestionFor(extensions.name(ext), origin), controller.signal)
      .then(settled, () => settled(null));
    return 'site-asked';
  }

  /** The site check of a tab: what it shows must be a web page of a site allowed for the extension. */
  function tabSite(ext: string, tab: TabEntry): 'allow' | Code {
    const origin = shownSite(tab.door.shows(), tab.door.url());
    return origin === null ? 'not-allowed' : site(ext, origin, tab.door.windowId);
  }

  // -------------------------------------------------------------------------------------------------------------
  // Attaching, and the events that come back

  async function attach(tab: TabEntry, ctx: CallContext): Promise<Code | null> {
    if (ctx.signal.aborted) {
      // The call has answered (Stop may have detached the page meanwhile): never attach again for it.
      return 'stopped';
    }
    const protocol = callProtocol(tab.door.protocol, ctx.signal);
    if (!protocol.attached) {
      enabled.delete(tab);
      const result = protocol.attach();
      if (result === 'busy') {
        tab.devtools = true;
        return 'devtools';
      }
      if (result === 'gone') {
        return tab.door.shows() === 'crashed' ? 'crashed' : 'gone';
      }
      tab.devtools = false;
    }
    tab.attachedFor.add(ctx.ext);
    if (enabled.has(tab)) {
      return null;
    }
    try {
      await protocol.send('Page.enable', {}, ATTACH_MS);
      await protocol.send('Page.setInterceptFileChooserDialog', { enabled: true }, ATTACH_MS);
      await protocol.send('Runtime.enable', {}, ATTACH_MS);
      await protocol.send('Log.enable', {}, ATTACH_MS);
      await protocol.send('Emulation.setFocusEmulationEnabled', { enabled: true }, ATTACH_MS);
      const tree = await protocol.send('Page.getFrameTree', {}, ATTACH_MS);
      tab.mainFrame = mainFrameOf(tree);
    } catch {
      if (ctx.signal.aborted) {
        return 'stopped';
      }
      if (tab.devtools) {
        return 'devtools';
      }
      return tab.door.shows() === 'crashed' ? 'crashed' : 'gone';
    }
    enabled.add(tab);
    return null;
  }

  async function attachUi(win: WindowEntry, ctx: CallContext): Promise<Code | null> {
    if (ctx.signal.aborted) {
      return 'stopped';
    }
    const protocol = callProtocol(win.door.ui.protocol, ctx.signal);
    if (!protocol.attached) {
      const result = protocol.attach();
      if (result === 'busy') {
        return 'devtools';
      }
      if (result === 'gone') {
        return 'gone';
      }
      try {
        await protocol.send('Runtime.enable', {}, ATTACH_MS);
        await protocol.send('Log.enable', {}, ATTACH_MS);
        await protocol.send('Emulation.setFocusEmulationEnabled', { enabled: true }, ATTACH_MS);
      } catch {
        return 'gone';
      }
    }
    win.attachedFor.add(ctx.ext);
    return null;
  }

  /**
   * The site the tab shows now when its holder may use it, else `null`. What a page says is kept with it, and
   * answered only while that site is allowed for the reader: a page of a site that is not, which the tab went to
   * by a press, a redirect or its own script, keeps its words, its requests and its dialogs.
   */
  function hearing(tab: TabEntry): string | null {
    const origin = shownSite(tab.door.shows(), tab.door.url());
    return origin !== null && tab.holder !== null && siteState(tab.holder, origin) === 'allow'
      ? origin
      : null;
  }

  function onTabEvent(tab: TabEntry, method: string, params: unknown): void {
    switch (method) {
      case 'Page.javascriptDialogOpening': {
        const read = readDialogEvent(params);
        if (read) {
          // Always kept as open (calls answer `dialog` meanwhile); its words only for a site allowed.
          const dialog: FromPage<typeof read> = { ...read, origin: hearing(tab) };
          tab.dialogOpen = dialog;
          tab.dialogLast = dialog;
          if (controlled(tab.door.tabId)) {
            refuse(tab, 'dialog');
          }
        }
        return;
      }
      case 'Page.javascriptDialogClosed':
        tab.dialogOpen = null;
        return;
      case 'Page.fileChooserOpened':
        if (controlled(tab.door.tabId)) {
          refuse(tab, 'file-chooser');
        }
        return;
      case 'Page.loadEventFired':
        tab.loads += 1;
        return;
      case 'Page.frameStoppedLoading': {
        const frameId = (params as { readonly frameId?: unknown } | null)?.frameId;
        if (typeof frameId === 'string' && frameId === tab.mainFrame) {
          tab.loads += 1;
        }
        return;
      }
      case 'Runtime.consoleAPICalled':
      case 'Runtime.exceptionThrown':
      case 'Log.entryAdded': {
        const origin = hearing(tab);
        const entry = origin === null ? null : readConsoleEvent(method, params, deps.now());
        if (entry) {
          pushCapped(tab.console, { ...entry, origin }, AUTOMATION_LIMITS.logEntries);
        }
        return;
      }
      case 'Network.requestWillBeSent':
      case 'Network.responseReceived':
      case 'Network.loadingFailed': {
        if (tab.network) {
          noteRequestEvent(tab, method, params, hearing(tab));
        }
        return;
      }
      default:
        // Every other event, the network's `…ExtraInfo` among them, is left unread.
        return;
    }
  }

  function onUiEvent(win: WindowEntry, method: string, params: unknown): void {
    if (method === 'Runtime.executionContextsCleared') {
      win.uiDocuments += 1;
      return;
    }
    const entry = readConsoleEvent(method, params, deps.now());
    if (entry) {
      pushCapped(win.console, entry, AUTOMATION_LIMITS.logEntries);
    }
  }

  function onTabDetached(tab: TabEntry, reason: string): void {
    enabled.delete(tab);
    if (detaching.has(tab.door.protocol)) {
      return;
    }
    if (reason === 'devtools') {
      tab.devtools = true;
    }
  }

  // -------------------------------------------------------------------------------------------------------------
  // Letting go

  function sendHeld(held: Held, input: (event: Parameters<TabDoor['input']>[0]) => boolean): void {
    for (const event of held.release()) {
      input(event);
    }
  }

  function letGoOfInput(tab: TabEntry | undefined, win: WindowEntry | undefined): void {
    if (tab) {
      sendHeld(tab.held, (event) => tab.door.input(event));
    }
    if (win) {
      sendHeld(win.held, (event) => win.door.ui.input(event));
      const active = win.door.activeTab();
      const page = active === null ? undefined : tabs.get(active);
      if (page && page !== tab) {
        sendHeld(page.held, (event) => page.door.input(event));
      }
    }
  }

  /** Focus emulation off and the metrics override cleared (AM-3), best effort, before the detach. */
  async function letGoOfPage(tab: TabEntry): Promise<void> {
    const protocol = tab.door.protocol;
    if (!protocol.attached) {
      return;
    }
    await protocol
      .send('Emulation.setFocusEmulationEnabled', { enabled: false }, LET_GO_MS)
      .catch(() => undefined);
    await protocol
      .send('Emulation.clearDeviceMetricsOverride', {}, LET_GO_MS)
      .catch(() => undefined);
  }

  async function letGoOfUi(win: WindowEntry): Promise<void> {
    const protocol = win.door.ui.protocol;
    if (!protocol.attached) {
      return;
    }
    await protocol
      .send('Emulation.setFocusEmulationEnabled', { enabled: false }, LET_GO_MS)
      .catch(() => undefined);
  }

  function detachTab(tab: TabEntry): void {
    const protocol = tab.door.protocol;
    enabled.delete(tab);
    tab.network = false;
    if (protocol.attached) {
      detaching.add(protocol);
      try {
        protocol.detach();
      } finally {
        detaching.delete(protocol);
      }
    }
  }

  function detachUi(win: WindowEntry): void {
    const protocol = win.door.ui.protocol;
    if (protocol.attached) {
      detaching.add(protocol);
      try {
        protocol.detach();
      } finally {
        detaching.delete(protocol);
      }
    }
  }

  /** What the page said while one holder had it is not the next holder's to read. */
  function forgetPage(tab: TabEntry): void {
    tab.pendingAttach?.abort();
    tab.pendingAttach = null;
    tab.console = [];
    tab.requests = [];
    tab.requestIds.clear();
    tab.dialogLast = null;
    tab.takesMenuFor = null;
  }

  /** An opened tab becomes the person's, a handed one goes back: the input let go, the protocol let go of. */
  async function releaseTab(tab: TabEntry): Promise<void> {
    const holder = tab.holder;
    tab.pendingAttach?.abort();
    tab.pendingAttach = null;
    letGoOfInput(tab, undefined);
    if (holder !== null) {
      tab.attachedFor.delete(holder);
    }
    if (tab.attachedFor.size === 0) {
      await letGoOfPage(tab);
      detachTab(tab);
    }
    tab.holder = null;
    tab.how = null;
    tab.offer = null;
    tab.takesMenuUntil = 0;
    forgetPage(tab);
    publish();
    if (holder !== null) {
      changed(holder, true);
      syncHold(holder);
    }
  }

  function endWindowControl(win: WindowEntry): void {
    const holder = win.controller;
    win.controller = null;
    win.lastPress = null;
    const timer = idleTimers.get(win.door.windowId);
    if (timer !== undefined) {
      timers.clearTimeout(timer);
      idleTimers.delete(win.door.windowId);
    }
    if (holder !== null) {
      win.attachedFor.delete(holder);
    }
  }

  function abortCalls(match: (call: CallRecord) => boolean, code: Code): void {
    for (const set of calls.values()) {
      for (const call of [...set]) {
        if (match(call)) {
          call.abort(code);
        }
      }
    }
  }

  /**
   * Steps 2 to 8 of Stop (A.7 with AM-3), for each extension: calls in flight answer `code`; held buttons and
   * keys are let go; focus emulation is taken back and the metrics override cleared; every debugger of it is
   * detached; offered menus and open questions are dismissed; its tabs become ordinary tabs and handed tabs go
   * back; its window control ends; then one publish.
   */
  async function finish(exts: readonly string[], code: Code, justStopped: boolean): Promise<void> {
    const set = new Set(exts);
    finishing += 1;
    try {
      await steps(set, code);
    } finally {
      finishing -= 1;
    }
    // 8. The state is published.
    publish();
    for (const ext of set) {
      syncHold(ext);
      if (justStopped) {
        changed(ext, true);
      }
    }
  }

  async function steps(set: ReadonlySet<string>, code: Code): Promise<void> {
    // 2. Every operation in flight answers (an attach waiting for a tab's first settle among them).
    abortCalls((call) => set.has(call.ext), code);
    for (const tab of tabs.values()) {
      if (tab.holder !== null && set.has(tab.holder)) {
        tab.pendingAttach?.abort();
        tab.pendingAttach = null;
      }
    }
    const ownTabs = [...tabs.values()].filter(
      (tab) =>
        (tab.holder !== null && set.has(tab.holder)) ||
        [...tab.attachedFor].some((ext) => set.has(ext)),
    );
    const ownWindows = [...windows.values()].filter(
      (win) =>
        (win.controller !== null && set.has(win.controller)) ||
        [...win.attachedFor].some((ext) => set.has(ext)),
    );
    // 3. Held buttons and keys are let go.
    for (const tab of ownTabs) {
      letGoOfInput(tab, undefined);
    }
    for (const win of ownWindows) {
      letGoOfInput(undefined, win);
    }
    // 4. Focus emulation is taken back, then the metrics override is cleared.
    const pages = ownTabs.filter((tab) => [...tab.attachedFor].every((ext) => set.has(ext)));
    const uis = ownWindows.filter((win) => [...win.attachedFor].every((ext) => set.has(ext)));
    await Promise.all([...pages.map(letGoOfPage), ...uis.map(letGoOfUi)]);
    // 5. Every debugger of it is detached.
    for (const tab of pages) {
      tab.attachedFor.clear();
      detachTab(tab);
    }
    for (const win of uis) {
      win.attachedFor.clear();
      detachUi(win);
    }
    // 6. Offered menus and open questions are dismissed.
    for (const ext of set) {
      for (const controller of asking.get(ext)?.values() ?? []) {
        controller.abort();
      }
      asking.delete(ext);
    }
    for (const tab of ownTabs) {
      tab.offer = null;
      tab.takesMenuUntil = 0;
      for (const ext of set) {
        tab.attachedFor.delete(ext);
      }
    }
    // 7. Its tabs become ordinary tabs and handed tabs go back; its window control ends.
    for (const tab of ownTabs) {
      if (tab.holder !== null && set.has(tab.holder)) {
        tab.holder = null;
        tab.how = null;
        forgetPage(tab);
      }
    }
    for (const win of ownWindows) {
      if (win.controller !== null && set.has(win.controller)) {
        endWindowControl(win);
      }
      for (const ext of set) {
        win.attachedFor.delete(ext);
      }
    }
  }

  /**
   * Every extension a Stop of every one reaches: each that holds `automation` now, each that has called in this
   * run, and each that holds, asks or has a call open, so that none goes on at its next call.
   */
  function everyExtension(): string[] {
    const exts = new Set<string>([...knownExtensions(), ...callers]);
    for (const item of extensions.get()) {
      if (extensions.holds(item.id, 'automation')) {
        exts.add(item.id);
      }
    }
    return [...exts];
  }

  function knownExtensions(): string[] {
    const exts = new Set<string>([...calls.keys(), ...holding.keys(), ...asking.keys()]);
    for (const tab of tabs.values()) {
      if (tab.holder !== null) {
        exts.add(tab.holder);
      }
      tab.attachedFor.forEach((ext) => exts.add(ext));
    }
    for (const win of windows.values()) {
      if (win.controller !== null) {
        exts.add(win.controller);
      }
      win.attachedFor.forEach((ext) => exts.add(ext));
    }
    return [...exts];
  }

  // -------------------------------------------------------------------------------------------------------------
  // The world the operations see

  const world: World = {
    image: deps.image,
    platform: deps.platform,
    timers,
    now: deps.now,
    openTab: deps.openTab,
    ...(deps.openEmpty ? { openEmpty: deps.openEmpty } : {}),
    lastWindow: deps.lastWindow,
    holdsInterface: (ext) => extensions.holds(ext, 'interface'),
    tab: (tabId) => tabs.get(tabId),
    window: (windowId) => windows.get(windowId),
    windows: () => windows.values(),
    ownTabs: (ext) => [...tabs.values()].filter((tab) => tab.holder === ext),
    lastInWindow: (tab) =>
      ![...tabs.values()].some(
        (other) => other !== tab && other.door.windowId === tab.door.windowId,
      ),
    isStopped: (ext) => stopped.includes(ext),
    site,
    siteState,
    tabSite,
    attach,
    attachUi,
    claimOpened(tabId, ext) {
      const tab = tabs.get(tabId);
      if (!tab) {
        pendingOpen.set(tabId, ext);
        return;
      }
      if (tab.holder === null) {
        tab.holder = ext;
        tab.how = 'opened';
        publish();
        changed(ext);
        syncHold(ext);
      }
    },
    release: releaseTab,
    mayCapture,
    sleep: (ms, signal) =>
      new Promise<void>((resolve) => {
        if (signal.aborted) {
          resolve();
          return;
        }
        const timer = timers.setTimeout(() => {
          signal.removeEventListener('abort', onAbort);
          resolve();
        }, ms);
        const onAbort = (): void => {
          timers.clearTimeout(timer);
          resolve();
        };
        signal.addEventListener('abort', onAbort, { once: true });
      }),
  };

  // -------------------------------------------------------------------------------------------------------------
  // A call, step by step

  function showsOwnTab(ext: string, windowId: string): boolean {
    const active = windows.get(windowId)?.door.activeTab() ?? null;
    return active !== null && tabs.get(active)?.holder === ext;
  }

  function needsInterface(ext: string, op: OpName, target: Target | null): boolean {
    if (op === 'command') {
      return true;
    }
    if (op === 'resize') {
      return target !== null && 'window' in target && !showsOwnTab(ext, target.window);
    }
    return target !== null && 'window' in target;
  }

  function holds(ext: string, permission: ExtensionPermission): boolean {
    return extensions.holds(ext, permission);
  }

  /** Steps 6 to 9: the target, the boxes, a page's dialog, the site before. */
  function check(
    ext: string,
    op: OpName,
    target: Target | null,
    args: unknown,
    interfaceOp: boolean,
  ): { tab?: TabEntry; win?: WindowEntry } | Code {
    let tab: TabEntry | undefined;
    let win: WindowEntry | undefined;
    if (target !== null && 'tab' in target) {
      tab = tabs.get(target.tab);
      if (!tab) {
        return 'gone';
      }
      if (tab.holder !== ext) {
        return 'not-yours';
      }
      if (tab.door.shows() === 'crashed' && !['navigate', 'close', 'release'].includes(op)) {
        return 'crashed';
      }
    } else if (target !== null) {
      win = windows.get(target.window);
      if (!win) {
        return 'gone';
      }
      // One extension controls a window at a time: a resize of a window another controls is refused too.
      if ((interfaceOp || op === 'resize') && win.controller !== null && win.controller !== ext) {
        return 'busy';
      }
    }
    // A question of this extension's about the site the call needs is open: that is the box on the window, and
    // the call answers what it is waiting for (the person's answer), not `asking`.
    const needed = neededSite(op, args, tab);
    if (needed !== null && asking.get(ext)?.has(needed) === true) {
      return 'site-asked';
    }
    // `open` without a window opens in, and asks in, the window the person used last.
    const opensIn =
      op === 'open' ? ((args as { readonly window?: string }).window ?? deps.lastWindow()) : null;
    const boxWindow =
      win ??
      (tab ? windows.get(tab.door.windowId) : undefined) ??
      (opensIn === null ? undefined : windows.get(opensIn));
    // A box of the system's refuses every call to its window. The window UI's own overlay (a menu, a popup, one of
    // its dialogs: `isModal()`) refuses a call to a tab of the window, but not to the window itself: that overlay
    // is the window's interface, which the window switch lets the extension see, press and close (a menu it
    // opened would otherwise stay open until the person closed it). A command does not run by its chord while
    // the overlay is open (`keys`).
    if (boxWindow && (boxWindow.door.asking() || (win === undefined && boxWindow.door.isModal()))) {
      return 'asking';
    }
    if (tab?.dialogOpen && !DIALOG_FREE_OPS.has(op)) {
      return 'dialog';
    }
    if (tab && SHOWN_SITE_OPS.has(op)) {
      const verdict = tabSite(ext, tab);
      if (verdict !== 'allow') {
        return verdict;
      }
    }
    return { ...(tab ? { tab } : {}), ...(win ? { win } : {}) };
  }

  /** The site a call's check before is about: its tab's, or the destination of `open` and `navigate`. */
  function neededSite(op: OpName, args: unknown, tab: TabEntry | undefined): string | null {
    if (op === 'open' || op === 'navigate') {
      const url = (args as { readonly url?: string }).url;
      return url === undefined ? null : siteOf(url);
    }
    return tab && SHOWN_SITE_OPS.has(op) ? shownSite(tab.door.shows(), tab.door.url()) : null;
  }

  /** Step 11: the site again after a read; a failure answers the code and no data. */
  function checkAfter(ext: string, tab: TabEntry | undefined, ctx: CallContext): Code | null {
    if (tab) {
      if (!tabs.has(tab.door.tabId)) {
        return 'gone';
      }
      const verdict = tabSite(ext, tab);
      return verdict === 'allow' ? null : verdict;
    }
    for (const read of ctx.reads) {
      const page = tabs.get(read.tabId);
      if (!page) {
        return 'gone';
      }
      const origin = shownSite(page.door.shows(), page.door.url());
      if (origin === null) {
        return 'not-allowed';
      }
      const verdict =
        origin === read.origin ? site(ext, origin, page.door.windowId) : 'site-refused';
      if (verdict !== 'allow') {
        return verdict;
      }
    }
    return null;
  }

  function callBegan(
    ext: string,
    tab: TabEntry | undefined,
    win: WindowEntry | undefined,
    interfaceOp: boolean,
  ): void {
    if (tab) {
      tab.running += 1;
      const timer = actingTimers.get(tab.door.tabId);
      if (timer !== undefined) {
        timers.clearTimeout(timer);
        actingTimers.delete(tab.door.tabId);
      }
    }
    if (win && interfaceOp) {
      win.controller = ext;
      win.last = timers.now();
      win.running += 1;
      clearIdle(win);
    }
    syncHold(ext);
    publish();
  }

  function clearIdle(win: WindowEntry): void {
    const timer = idleTimers.get(win.door.windowId);
    if (timer !== undefined) {
      timers.clearTimeout(timer);
      idleTimers.delete(win.door.windowId);
    }
  }

  /** The window's idle end, `ms` from now: one timer a window, never two. */
  function idleIn(win: WindowEntry, ms: number): void {
    clearIdle(win);
    const windowId = win.door.windowId;
    idleTimers.set(
      windowId,
      timers.setTimeout(() => {
        idleTimers.delete(windowId);
        void idle(win);
      }, ms),
    );
  }

  function callEnded(
    ext: string,
    tab: TabEntry | undefined,
    win: WindowEntry | undefined,
    interfaceOp: boolean,
  ): void {
    if (tab && tabs.get(tab.door.tabId) === tab) {
      tab.running = Math.max(0, tab.running - 1);
      tab.lastEnd = timers.now();
      if (tab.running === 0) {
        const tabId = tab.door.tabId;
        actingTimers.set(
          tabId,
          timers.setTimeout(() => {
            actingTimers.delete(tabId);
            publish();
          }, ACTING_MS),
        );
      }
    }
    if (win && interfaceOp) {
      win.running = Math.max(0, win.running - 1);
      if (win.controller === ext && windows.get(win.door.windowId) === win) {
        win.last = timers.now();
        // The five minutes run from the end of the last call, once none runs.
        if (win.running === 0) {
          idleIn(win, AUTOMATION_LIMITS.windowIdleMs);
        }
      }
    }
    syncHold(ext);
    publish();
  }

  /** Five minutes without an operation end a window's control: never while a call on it runs. */
  async function idle(win: WindowEntry): Promise<void> {
    const holder = win.controller;
    if (holder === null || win.running > 0 || windows.get(win.door.windowId) !== win) {
      return;
    }
    const quiet = timers.now() - win.last;
    if (quiet < AUTOMATION_LIMITS.windowIdleMs) {
      idleIn(win, AUTOMATION_LIMITS.windowIdleMs - quiet);
      return;
    }
    letGoOfInput(undefined, win);
    endWindowControl(win);
    if (win.attachedFor.size === 0) {
      await letGoOfUi(win);
      detachUi(win);
    }
    // The pages of this window it attached for the window's input, and holds no other way.
    for (const tab of tabs.values()) {
      if (
        tab.door.windowId === win.door.windowId &&
        tab.holder !== holder &&
        tab.attachedFor.has(holder)
      ) {
        tab.attachedFor.delete(holder);
        if (tab.attachedFor.size === 0) {
          await letGoOfPage(tab);
          detachTab(tab);
        }
      }
    }
    publish();
    changed(holder, true);
    syncHold(holder);
  }

  async function run(
    ext: string,
    op: OpName,
    args: unknown,
    signal: AbortSignal,
    tab: TabEntry | undefined,
    win: WindowEntry | undefined,
  ): Promise<OpResult> {
    const ms = AUTOMATION[op].ms;
    const controller = new AbortController();
    let answerAborted: (result: OpResult) => void = () => undefined;
    const aborted = new Promise<OpResult>((resolve) => {
      answerAborted = resolve;
    });
    const record: CallRecord = {
      ext,
      tabId: tab?.door.tabId ?? null,
      windowId: win?.door.windowId ?? tab?.door.windowId ?? null,
      abort(code) {
        if (!controller.signal.aborted) {
          controller.abort();
          answerAborted(failure(code));
        }
      },
    };
    const open = calls.get(ext) ?? new Set<CallRecord>();
    calls.set(ext, open);
    open.add(record);
    const deadline = timers.setTimeout(() => record.abort('timeout'), ms);
    const onCaller = (): void => record.abort('timeout');
    signal.addEventListener('abort', onCaller, { once: true });
    if (signal.aborted) {
      onCaller();
    }
    const ctx: CallContext = {
      ext,
      signal: controller.signal,
      deadline: timers.now() + ms,
      reads: [],
      seen: new Map(),
    };
    try {
      const work = (async (): Promise<OpResult> => {
        if (tab && !WITHOUT_PROTOCOL.has(op)) {
          // Never attached before the tab's first load has stopped: a tab still loading waits, within the limit.
          if (!tab.door.protocol.attached && !(await firstSettle(world, tab, ctx))) {
            return failure('timeout');
          }
          const attached = await attach(tab, ctx);
          if (attached !== null) {
            return failure(attached);
          }
        }
        if (controller.signal.aborted) {
          // The call has answered meanwhile (its deadline, Stop, its caller): the operation never starts.
          return failure('stopped');
        }
        if (tab && SHOWN_SITE_OPS.has(op)) {
          // The site before, again after the settle and the attach, and the document it was found in: what the
          // operation sends reaches only that document (`stillSeen`).
          const verdict = tabSite(ext, tab);
          const origin = shownSite(tab.door.shows(), tab.door.url());
          if (verdict !== 'allow' || origin === null) {
            return failure(verdict === 'allow' ? 'not-allowed' : verdict);
          }
          ctx.seen.set(tab.door.tabId, { origin, document: tab.door.document() });
        }
        return OPERATIONS[op](world, ctx, args as never);
      })().catch((): OpResult => {
        if (tab?.devtools) {
          return failure('devtools');
        }
        return failure(tab?.door.shows() === 'crashed' ? 'crashed' : 'gone');
      });
      const result = await Promise.race([work, aborted]);
      if (controller.signal.aborted) {
        // A deadline, Stop, a gone tab or the caller: held buttons and keys are let go first.
        letGoOfInput(tab, win);
        return aborted;
      }
      if (result.ok && READING_OPS.has(op)) {
        const after = checkAfter(ext, tab, ctx);
        if (after !== null) {
          return failure(after);
        }
      }
      return result;
    } finally {
      timers.clearTimeout(deadline);
      signal.removeEventListener('abort', onCaller);
      open.delete(record);
      if (open.size === 0) {
        calls.delete(ext);
      }
    }
  }

  async function call(
    ext: string,
    op: string,
    args: unknown,
    signal: AbortSignal,
  ): Promise<Answer> {
    // 1. The operation.
    if (!isOpName(op)) {
      return { ok: false, error: 'unknown' };
    }
    // 2. Its arguments.
    if (!AUTOMATION[op].args(args)) {
      return answerOf(failure('invalid'));
    }
    callers.add(ext);
    // 3. Stopped.
    if (closed || stopped.includes(ext)) {
      return answerOf(failure('stopped'));
    }
    // 4. Permissions: never a detail.
    const target = targetOf(op, args);
    const interfaceOp = needsInterface(ext, op, target);
    if (!holds(ext, 'automation') || (interfaceOp && !holds(ext, 'interface'))) {
      return { ok: false, error: 'permission' };
    }
    // 5. Calls open.
    if ((calls.get(ext)?.size ?? 0) >= AUTOMATION_LIMITS.callsOpen) {
      return answerOf(failure('busy'));
    }
    // 6 to 9. The target, the boxes, a dialog, the site before.
    const checked = check(ext, op, target, args, interfaceOp);
    if (typeof checked === 'string') {
      return answerOf(failure(checked));
    }
    const { tab, win } = checked;
    if (op === 'evaluate' && tab) {
      // From here on what the script leaves in this document is the extension's, until the tab leaves it.
      tab.scripted = { document: tab.door.document(), ext };
    }
    callBegan(ext, tab, win, interfaceOp);
    try {
      // 10 and 11. The operation, raced against the caller, Stop and its deadline; the site after.
      return answerOf(await run(ext, op, args, signal, tab, win));
    } finally {
      // 12. The control state.
      callEnded(ext, tab, win, interfaceOp);
    }
  }

  // -------------------------------------------------------------------------------------------------------------
  // The interface

  function controlled(tabId: string): boolean {
    const tab = tabs.get(tabId);
    if (!tab) {
      return false;
    }
    if (tab.holder !== null || scriptedBy(tab) !== null) {
      return true;
    }
    const win = windows.get(tab.door.windowId);
    return win !== undefined && win.controller !== null && win.door.activeTab() === tabId;
  }

  function pageHidden(tabId: string): boolean {
    const tab = tabs.get(tabId);
    const holder = tab ? (windows.get(tab.door.windowId)?.controller ?? null) : null;
    if (!tab || holder === null) {
      return false;
    }
    const origin = shownSite(tab.door.shows(), tab.door.url());
    return origin === null || siteState(holder, origin) !== 'allow';
  }

  /**
   * The extension whose script ran in the document the tab shows now, or `null`. That document is never the
   * person's again: what the script left running (a timer, a listener) would use what the person allowed the
   * site once the tab is released, by Stop, by `release` or by the extension's own housekeeping.
   */
  function scriptedBy(tab: TabEntry): string | null {
    const scripted = tab.scripted;
    return scripted !== null && scripted.document === tab.door.document() ? scripted.ext : null;
  }

  function newTab(door: TabDoor): TabEntry {
    const entry: TabEntry = {
      door,
      holder: null,
      how: null,
      running: 0,
      lastEnd: null,
      refused: [],
      console: [],
      requests: [],
      requestIds: new Map(),
      network: false,
      dialogOpen: null,
      dialogLast: null,
      devtools: false,
      attachedFor: new Set(),
      mainFrame: null,
      loads: 0,
      settled: false,
      pendingAttach: null,
      inputDepth: 0,
      lastInputAt: Number.NEGATIVE_INFINITY,
      inputs: 0,
      takesMenuUntil: 0,
      takesMenuFor: null,
      offer: null,
      offerWaiters: new Set(),
      refs: createRefTable({ ui: () => 0, page: () => door.document() }),
      names: new Map(),
      held: createHeld(),
      scripted: null,
    };
    return entry;
  }

  /**
   * A holder's arrival: the page is attached once its first load has stopped (never before; the door has no
   * loading flag, so a quiet `QUIET_MS` of its document stands for that), so that what it asks from then on is
   * heard. Aborted when the holder goes; a call meanwhile waits for the same settle itself.
   */
  function attachOnArrival(tab: TabEntry, ext: string): void {
    tab.pendingAttach?.abort();
    const controller = new AbortController();
    tab.pendingAttach = controller;
    const ctx: CallContext = {
      ext,
      signal: controller.signal,
      deadline: timers.now() + ARRIVAL_MS,
      reads: [],
      seen: new Map(),
    };
    void (async () => {
      if (await firstSettle(world, tab, ctx)) {
        if (!controller.signal.aborted && tab.holder === ext && tabs.get(tab.door.tabId) === tab) {
          await attach(tab, ctx);
        }
      }
      if (tab.pendingAttach === controller) {
        tab.pendingAttach = null;
      }
    })().catch(() => undefined);
  }

  function pageDocument(win: WindowEntry): number {
    const active = win.door.activeTab();
    if (active === null) {
      return -1;
    }
    let serial = tabSerials.get(active);
    if (serial === undefined) {
      serial = tabSerials.size + 1;
      tabSerials.set(active, serial);
    }
    return serial * 1_000_000 + (tabs.get(active)?.door.document() ?? 0);
  }

  return {
    tabOpened(door, opener) {
      if (closed || tabs.has(door.tabId)) {
        return;
      }
      const tab = newTab(door);
      tabs.set(door.tabId, tab);
      unlisten.set(`tab:${door.tabId}`, [
        door.protocol.onEvent((method, params) => onTabEvent(tab, method, params)),
        door.protocol.onDetached((reason) => onTabDetached(tab, reason)),
      ]);
      const pending = pendingOpen.get(door.tabId);
      pendingOpen.delete(door.tabId);
      const from = opener === null ? undefined : tabs.get(opener);
      const holder =
        pending ??
        (from?.holder != null &&
        timers.now() - from.lastInputAt <= OPENER_MS &&
        !stopped.includes(from.holder)
          ? from.holder
          : null);
      if (holder !== null) {
        tab.holder = holder;
        tab.how = 'opened';
        publish();
        changed(holder);
        syncHold(holder);
        if (pending === undefined) {
          // A window its page opened: attached once its first load has stopped, as a handed tab is.
          attachOnArrival(tab, holder);
        }
      }
    },
    tabGone(tabId) {
      const tab = tabs.get(tabId);
      pendingOpen.delete(tabId);
      if (!tab) {
        return;
      }
      abortCalls((call) => call.tabId === tabId, 'gone');
      tab.pendingAttach?.abort();
      tab.pendingAttach = null;
      for (const stop of unlisten.get(`tab:${tabId}`) ?? []) {
        stop();
      }
      unlisten.delete(`tab:${tabId}`);
      const timer = actingTimers.get(tabId);
      if (timer !== undefined) {
        timers.clearTimeout(timer);
        actingTimers.delete(tabId);
      }
      tabs.delete(tabId);
      tabSerials.delete(tabId);
      publish();
      if (tab.holder !== null) {
        changed(tab.holder, true);
        syncHold(tab.holder);
      }
    },
    windowOpened(door) {
      if (closed || windows.has(door.windowId)) {
        return;
      }
      // The ref table reads its documents as it is made, before the entry it belongs to exists.
      let made: WindowEntry | null = null;
      const entry: WindowEntry = {
        door,
        controller: null,
        last: 0,
        running: 0,
        attachedFor: new Set(),
        uiDocuments: 0,
        console: [],
        held: createHeld(),
        refs: createRefTable({
          ui: () => made?.uiDocuments ?? 0,
          page: () => (made === null ? 0 : pageDocument(made)),
        }),
        names: new Map(),
        lastPress: null,
        uiInputAt: Number.NEGATIVE_INFINITY,
      };
      made = entry;
      windows.set(door.windowId, entry);
      unlisten.set(`window:${door.windowId}`, [
        door.ui.protocol.onEvent((method, params) => onUiEvent(entry, method, params)),
      ]);
    },
    windowGone(windowId) {
      const win = windows.get(windowId);
      if (!win) {
        return;
      }
      abortCalls((call) => call.windowId === windowId, 'gone');
      const holder = win.controller;
      endWindowControl(win);
      for (const stop of unlisten.get(`window:${windowId}`) ?? []) {
        stop();
      }
      unlisten.delete(`window:${windowId}`);
      windows.delete(windowId);
      publish();
      if (holder !== null) {
        changed(holder, true);
        syncHold(holder);
      }
    },
    pageFullscreen(tabId) {
      const tab = tabs.get(tabId);
      if (!tab || !controlled(tabId)) {
        return false;
      }
      refuse(tab, 'fullscreen');
      return true;
    },
    downloadRefused(tabId) {
      const tab = tabs.get(tabId);
      if (tab && controlled(tabId)) {
        refuse(tab, 'download');
      }
    },
    agentInput(tabId) {
      return (tabs.get(tabId)?.inputDepth ?? 0) > 0;
    },
    controlled,
    pageHidden,
    mayOpen(windowId, url) {
      const ext = windows.get(windowId)?.controller ?? null;
      if (ext === null) {
        return true;
      }
      // Oriel's own pages are drawn by the window UI, which the controller sees whatever the address says.
      if (URL.canParse(url) && new URL(url).protocol === 'oriel:') {
        return true;
      }
      const origin = siteOf(url);
      return origin !== null && site(ext, origin, windowId) === 'allow';
    },
    scriptedBy(tabId) {
      const tab = tabs.get(tabId);
      const ext = tab ? scriptedBy(tab) : null;
      return ext === null ? null : extensions.name(ext);
    },
    takesMenu(tabId) {
      const tab = tabs.get(tabId);
      if (!tab || timers.now() >= tab.takesMenuUntil) {
        return false;
      }
      tab.takesMenuUntil = 0;
      return true;
    },
    offerMenu(tabId, menu) {
      const tab = tabs.get(tabId);
      if (!tab) {
        return;
      }
      tab.offer = {
        menu,
        ext: tab.takesMenuFor,
        at: timers.now(),
        document: tab.door.document(),
        input: tab.inputs,
      };
      for (const waiter of [...tab.offerWaiters]) {
        waiter();
      }
      tab.offerWaiters.clear();
    },
    call,
    stop(extensionId) {
      const exts = extensionId === undefined ? everyExtension() : [extensionId];
      // 1. Synchronously: from this instant no new operation of it runs.
      for (const ext of exts) {
        if (!stopped.includes(ext)) {
          stopped.push(ext);
        }
      }
      void finish(exts, 'stopped', true);
    },
    allowAgain(extensionId) {
      const index = stopped.indexOf(extensionId);
      if (index >= 0) {
        stopped.splice(index, 1);
        publish();
      }
    },
    handOver(tabId, extensionId) {
      const tab = tabs.get(tabId);
      if (!tab || closed || (tab.holder !== null && tab.holder !== extensionId)) {
        return;
      }
      tab.holder = extensionId;
      tab.how = 'handed';
      publish();
      changed(extensionId);
      syncHold(extensionId);
      attachOnArrival(tab, extensionId);
    },
    takeBack(tabId) {
      const tab = tabs.get(tabId);
      if (!tab || tab.holder === null) {
        return;
      }
      abortCalls((call) => call.tabId === tabId, 'not-yours');
      void releaseTab(tab);
    },
    ended(extensionId) {
      void finish([extensionId], 'stopped', false);
    },
    forget(extensionId) {
      const answered = runAnswers.delete(extensionId);
      const questions = asking.get(extensionId);
      const controllers = [...(questions?.values() ?? [])];
      // Emptied as well as dropped, so that an answer that arrives late finds its question gone and keeps nothing.
      questions?.clear();
      asking.delete(extensionId);
      for (const controller of controllers) {
        controller.abort();
      }
      if (answered || controllers.length > 0) {
        changed(extensionId);
      }
    },
    control,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    close() {
      if (closed) {
        return;
      }
      closed = true;
      void finish(knownExtensions(), 'stopped', false);
      for (const timer of [...actingTimers.values(), ...idleTimers.values()]) {
        timers.clearTimeout(timer);
      }
      actingTimers.clear();
      idleTimers.clear();
    },
  };
}

function mainFrameOf(tree: unknown): string | null {
  const frame = (
    tree as { readonly frameTree?: { readonly frame?: { readonly id?: unknown } } } | null
  )?.frameTree?.frame?.id;
  return typeof frame === 'string' && frame.length <= 128 ? frame : null;
}
