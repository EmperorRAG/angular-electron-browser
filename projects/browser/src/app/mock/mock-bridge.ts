/**
 * The main process, imitated in memory, for everywhere the window UI runs without Electron: `npm run start:ui`,
 * unit tests and the accessibility gate. It answers every channel of the contract and keeps tabs the way the
 * real tab controller does (the list arithmetic is shared code), but nothing loads: a navigation just changes
 * the tab's address.
 */
import type { Provider } from '@angular/core';
import {
  activeAfterClose,
  type EventChannel,
  type Events,
  INTERNAL_PAGE_TITLES,
  type InvokeArg,
  type InvokeChannel,
  type InvokeResult,
  moveItem,
  NEW_TAB_URL,
  type OrielBridge,
  parseInternalUrl,
  securityOf,
  type SliceName,
  type Slices,
  type Snapshot,
  type TabContent,
  type TabState,
  type WindowState,
} from '@oriel/contract';
import { ORIEL_BRIDGE } from '../bridge/bridge';

export interface MockCall {
  readonly channel: InvokeChannel;
  readonly arg: unknown;
}

export interface MockBridge extends OrielBridge {
  /** Every request the UI has made, oldest first. */
  readonly calls: readonly MockCall[];
  /** The state as this stand-in for the main process holds it. */
  slice<K extends SliceName>(name: K): Slices[K];
  /** Replaces a slice and tells the UI, as the main process does when something changes on its side. */
  set<K extends SliceName>(name: K, value: Slices[K]): void;
  /** Sends the UI an event, such as a command the main process wants carried out. */
  emit<K extends EventChannel>(channel: K, payload: Events[K]): void;
}

type Handlers = { readonly [K in InvokeChannel]: (arg: InvokeArg<K>) => InvokeResult<K> };
type Listeners = { readonly [K in EventChannel]: Set<(payload: Events[K]) => void> };

interface History {
  readonly entries: readonly string[];
  readonly index: number;
}

const MOCK_WINDOW: WindowState = {
  platform: 'linux',
  private: false,
  focused: true,
  fullscreen: false,
  pageFullscreen: false,
  titleBar: { start: 0, end: 0 },
};

function titleOf(url: string): string {
  return URL.canParse(url) ? new URL(url).hostname || url : url;
}

function tabAt(id: string, history: History, keep: Partial<TabState> = {}): TabState {
  const url = history.entries[history.index] ?? NEW_TAB_URL;
  const address = parseInternalUrl(url);
  const content: TabContent = address
    ? { kind: 'internal', page: address.page, path: address.path }
    : { kind: 'web' };
  return {
    favicon: null,
    loading: false,
    audible: false,
    muted: false,
    pinned: false,
    crashed: false,
    pendingUrl: null,
    zoomPercent: 100,
    find: null,
    ...keep,
    id,
    title: address ? INTERNAL_PAGE_TITLES[address.page] : titleOf(url),
    url,
    content,
    canGoBack: history.index > 0,
    canGoForward: history.index < history.entries.length - 1,
    security: securityOf(url),
  };
}

/** `urls`: the tabs to start with, the first one active. */
export function createMockBridge(urls: readonly string[] = [NEW_TAB_URL]): MockBridge {
  const histories = new Map<string, History>();
  const listeners: Listeners = { state: new Set(), command: new Set() };
  const revisions: Record<SliceName, number> = { window: 1, tabs: 1 };
  const calls: MockCall[] = [];
  let created = 0;

  function makeTab(url: string): TabState {
    const id = `mock-${++created}`;
    const history: History = { entries: [url], index: 0 };
    histories.set(id, history);
    return tabAt(id, history);
  }

  const first = urls.map(makeTab);
  let slices: Slices = {
    window: MOCK_WINDOW,
    tabs: { tabs: first, activeId: first[0]?.id ?? null, canReopenClosed: false },
  };

  function set<K extends SliceName>(name: K, value: Slices[K]): void {
    slices = { ...slices, [name]: value };
    revisions[name] += 1;
    emit('state', { slice: name, rev: revisions[name], value } as Events['state']);
  }

  function emit<K extends EventChannel>(channel: K, payload: Events[K]): void {
    for (const listener of [...listeners[channel]]) {
      listener(payload);
    }
  }

  /** Moves a tab through its history, or adds an entry, and publishes the result. */
  function travel(id: string, next: (history: History) => History): void {
    const history = histories.get(id);
    if (!history) {
      return;
    }
    const moved = next(history);
    histories.set(id, moved);
    const { tabs } = slices;
    set('tabs', {
      ...tabs,
      tabs: tabs.tabs.map((tab) => (tab.id === id ? tabAt(id, moved, tab) : tab)),
    });
  }

  const step = (id: string, by: number): void =>
    travel(id, (history) => {
      const index = history.index + by;
      return index >= 0 && index < history.entries.length ? { ...history, index } : history;
    });

  const handlers: Handlers = {
    'state:get': () =>
      Object.fromEntries(
        (Object.keys(slices) as SliceName[]).map((name) => [
          name,
          { rev: revisions[name], value: slices[name] },
        ]),
      ) as unknown as Snapshot,
    'ui:ready': () => undefined,
    'layout:insets': () => undefined,
    'layout:overlay': () => undefined,
    'focus:page': () => undefined,
    'tab:new': (request) => {
      const tab = makeTab(request?.url ?? NEW_TAB_URL);
      const { tabs } = slices;
      set('tabs', {
        ...tabs,
        tabs: [...tabs.tabs, tab],
        activeId: request?.background && tabs.activeId ? tabs.activeId : tab.id,
      });
      return tab.id;
    },
    'tab:close': ({ id }) => {
      const { tabs } = slices;
      const ids = tabs.tabs.map((tab) => tab.id);
      histories.delete(id);
      set('tabs', {
        ...tabs,
        tabs: tabs.tabs.filter((tab) => tab.id !== id),
        activeId: activeAfterClose(ids, id, tabs.activeId),
      });
    },
    'tab:activate': ({ id }) => {
      const { tabs } = slices;
      if (!tabs.tabs.some((tab) => tab.id === id)) {
        return false;
      }
      set('tabs', { ...tabs, activeId: id });
      return true;
    },
    'tab:move': ({ id, toIndex }) => {
      const { tabs } = slices;
      set('tabs', { ...tabs, tabs: moveItem(tabs.tabs, id, toIndex) });
    },
    'nav:go': ({ id, url }) =>
      travel(id, (history) => ({
        entries: [...history.entries.slice(0, history.index + 1), url],
        index: history.index + 1,
      })),
    'nav:back': ({ id }) => step(id, -1),
    'nav:forward': ({ id }) => step(id, 1),
    'nav:reload': () => undefined,
    'nav:stop': () => undefined,
    'command:run': () => undefined,
  };

  return {
    calls,
    set,
    emit,
    slice: (name) => slices[name],
    invoke: (channel, ...args) => {
      calls.push({ channel, arg: args[0] });
      const handler = handlers[channel] as (arg: unknown) => InvokeResult<typeof channel>;
      // Answers arrive later, as they do over IPC.
      return Promise.resolve().then(() => handler(args[0]));
    },
    on<K extends EventChannel>(channel: K, listener: (payload: Events[K]) => void): () => void {
      listeners[channel].add(listener);
      return () => {
        listeners[channel].delete(listener);
      };
    },
  };
}

export function provideMockBridge(urls?: readonly string[]): Provider {
  return { provide: ORIEL_BRIDGE, useFactory: () => createMockBridge(urls) };
}
