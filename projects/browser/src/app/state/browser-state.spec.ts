import { TestBed } from '@angular/core/testing';
import {
  DEFAULT_SETTINGS,
  NO_CONTROL,
  type EventChannel,
  type InvokeChannel,
  type OrielBridge,
  type Prompt,
  type Snapshot,
  type StateEvent,
  type TabsState,
} from '@oriel/contract';
import { mockBridge } from '../../testing/mock';
import { ORIEL_BRIDGE } from '../bridge/bridge';
import {
  createMockBridge,
  mockAi,
  MOCK_LANGUAGES,
  type MockOptions,
  provideMockBridge,
} from '../mock/mock-bridge';
import { BrowserState } from './browser-state';

const TIDES = 'https://tides.example/za/hout-bay';
const RADIO = 'http://radio.example/live';
const NOTES = 'https://notes.example/';

const ask = (id: string, tabId: string): Prompt => ({
  kind: 'permission',
  id,
  tabId,
  origin: 'https://meet.example',
  permission: 'camera',
  rememberable: true,
});

/** A window that differs from the store's empty start in every slice. */
const WINDOW_WITH_EVERYTHING: MockOptions = {
  urls: [TIDES, RADIO, NOTES],
  slices: {
    window: {
      platform: 'mac',
      private: true,
      focused: false,
      fullscreen: true,
      pageFullscreen: false,
      fullscreenNotice: null,
      viewChange: 0,
      titleBar: { start: 72, end: 0 },
      backdrop: 'snapshot',
      control: NO_CONTROL,
    },
    bookmarks: { items: [{ id: 'b1', title: 'Tide times', url: TIDES }] },
    prompts: { prompts: [ask('p1', 'mock-2'), ask('p2', 'mock-1')] },
    settings: { ...DEFAULT_SETTINGS, restoreTabs: !DEFAULT_SETTINGS.restoreTabs },
    sitePermissions: { sites: [{ origin: 'https://meet.example', grants: { camera: 'allow' } }] },
    ai: mockAi({ kind: 'unusable' }),
    languages: {
      pairs: MOCK_LANGUAGES.pairs.map((pair, index) =>
        index === 0 ? { ...pair, files: { kind: 'ready' }, always: true } : pair,
      ),
      readers: MOCK_LANGUAGES.readers,
      canChange: true,
    },
    extensions: { items: [], locked: 'private' },
  },
};

/** The store, loaded from a mock main process that starts with `options`. */
async function loaded(options: MockOptions = WINDOW_WITH_EVERYTHING): Promise<BrowserState> {
  TestBed.configureTestingModule({ providers: [provideMockBridge(options)] });
  const state = TestBed.inject(BrowserState);
  await state.load();
  return state;
}

/** Every signal of the store, read now. */
function readAll(state: BrowserState) {
  return {
    window: state.window(),
    tabs: state.tabs(),
    activeId: state.activeId(),
    canReopenClosed: state.canReopenClosed(),
    activeTab: state.activeTab(),
    bookmarks: state.bookmarks(),
    downloads: state.downloads(),
    settings: state.settings(),
    searchTemplate: state.searchTemplate(),
    sitePermissions: state.sitePermissions(),
    ai: state.ai(),
    languages: state.languages(),
    extensions: state.extensions(),
    prompts: state.prompts(),
    activePrompt: state.activePrompt(),
  };
}

/**
 * A main process that answers `state:get` only when the spec says so, and sends events when the spec says so:
 * the time between the two is the spec's to arrange.
 */
function handBridge() {
  const asked: InvokeChannel[] = [];
  const heardWhenAsked: number[] = [];
  const listeners = new Set<(event: StateEvent) => void>();
  const answers: ((snapshot: Snapshot) => void)[] = [];
  const bridge = {
    invoke(channel: InvokeChannel): Promise<unknown> {
      asked.push(channel);
      heardWhenAsked.push(listeners.size);
      if (channel !== 'state:get') {
        return Promise.reject(new Error(`${channel}: not answered in this spec`));
      }
      return new Promise<Snapshot>((resolve) => answers.push(resolve));
    },
    on(channel: EventChannel, listener: (event: StateEvent) => void): () => void {
      if (channel !== 'state') {
        return () => undefined;
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  } as unknown as OrielBridge;
  return {
    bridge,
    asked: asked as readonly InvokeChannel[],
    /** How many were listening for events at the moment of each request, in the order of `asked`. */
    heardWhenAsked: heardWhenAsked as readonly number[],
    listening: (): number => listeners.size,
    /** Sends an event to whoever listens now, as the main process does. */
    emit(event: StateEvent): void {
      for (const listener of [...listeners]) {
        listener(event);
      }
    },
    /** Answers the oldest `state:get` still waiting. */
    answer(snapshot: Snapshot): void {
      const resolve = answers.shift();
      if (!resolve) {
        throw new Error('no state:get is waiting');
      }
      resolve(snapshot);
    },
  };
}

/** A whole snapshot, every slice at revision 1, from a mock main process with these tabs. */
function snapshotOf(urls: readonly string[]): Promise<Snapshot> {
  return createMockBridge({ urls }).invoke('state:get');
}

describe('BrowserState', () => {
  describe('load', () => {
    it('shows nothing before it loads', () => {
      TestBed.configureTestingModule({ providers: [provideMockBridge(WINDOW_WITH_EVERYTHING)] });
      const state = TestBed.inject(BrowserState);

      expect(state.tabs()).toEqual([]);
      expect(state.activeId()).toBeNull();
      expect(state.activeTab()).toBeUndefined();
      expect(state.prompts()).toEqual([]);
      expect(state.ai()).toEqual(mockAi({ kind: 'absent' }, null));
      expect(state.languages()).toEqual({ pairs: [], readers: [], canChange: false });
    });

    it('shows the snapshot once it has loaded: every slice, as the main process sent it', async () => {
      const state = await loaded();
      const bridge = mockBridge();

      expect(bridge.calls.filter((call) => call.channel === 'state:get')).toHaveLength(1);
      expect(state.window()).toBe(bridge.slice('window'));
      expect(state.window().platform).toBe('mac');
      expect(state.tabs()).toBe(bridge.slice('tabs').tabs);
      expect(state.tabs().map((tab) => tab.url)).toEqual([TIDES, RADIO, NOTES]);
      expect(state.activeId()).toBe('mock-1');
      expect(state.canReopenClosed()).toBe(false);
      expect(state.bookmarks()).toBe(bridge.slice('bookmarks').items);
      expect(state.bookmarks().map((item) => item.id)).toEqual(['b1']);
      expect(state.downloads()).toBe(bridge.slice('downloads').items);
      expect(state.settings()).toBe(bridge.slice('settings'));
      expect(state.settings().restoreTabs).toBe(!DEFAULT_SETTINGS.restoreTabs);
      expect(state.sitePermissions()).toBe(bridge.slice('sitePermissions').sites);
      expect(state.sitePermissions().map((site) => site.origin)).toEqual(['https://meet.example']);
      expect(state.ai()).toBe(bridge.slice('ai'));
      expect(state.ai().models.map((each) => each.status.kind)).toEqual(['unusable']);
      expect(state.languages()).toBe(bridge.slice('languages'));
      expect(
        state.languages().pairs.map((pair) => [pair.from, pair.files.kind, pair.always]),
      ).toEqual([
        ['de', 'ready', true],
        ['ja', 'absent', false],
      ]);
      expect(state.prompts()).toBe(bridge.slice('prompts').prompts);
      expect(state.prompts().map((prompt) => prompt.id)).toEqual(['p1', 'p2']);
    });
  });

  describe('events', () => {
    it('lets an event with a higher revision replace its slice whole', async () => {
      const state = await loaded();
      const bridge = mockBridge();
      const tabs = bridge.slice('tabs');
      const window = state.window();

      const next: TabsState = {
        tabs: tabs.tabs.slice(1),
        activeId: 'mock-3',
        canReopenClosed: true,
      };
      bridge.emit('state', { slice: 'tabs', rev: 2, value: next });

      expect(state.tabs()).toBe(next.tabs);
      expect(state.tabs().map((tab) => tab.id)).toEqual(['mock-2', 'mock-3']);
      expect(state.activeId()).toBe('mock-3');
      expect(state.canReopenClosed()).toBe(true);
      // Other slices stay as they were.
      expect(state.window()).toBe(window);

      const later: TabsState = { ...tabs, activeId: 'mock-2' };
      bridge.emit('state', { slice: 'tabs', rev: 9, value: later });
      expect(state.tabs()).toBe(later.tabs);
      expect(state.activeId()).toBe('mock-2');
      expect(state.canReopenClosed()).toBe(false);
    });

    it('lets an event with the same or a lower revision change nothing', async () => {
      const state = await loaded();
      const bridge = mockBridge();
      const tabs = bridge.slice('tabs');
      const shown: TabsState = { ...tabs, activeId: 'mock-2' };
      bridge.emit('state', { slice: 'tabs', rev: 5, value: shown });
      const before = readAll(state);

      for (const rev of [5, 4, 2, 1, 0, -1]) {
        bridge.emit('state', {
          slice: 'tabs',
          rev,
          value: { tabs: [], activeId: 'mock-3', canReopenClosed: true },
        });
        expect(readAll(state), `revision ${rev}`).toEqual(before);
        expect(state.tabs(), `revision ${rev}`).toBe(shown.tabs);
      }
    });

    it('takes the revisions of each slice on their own', async () => {
      const state = await loaded();
      const bridge = mockBridge();
      bridge.emit('state', { slice: 'tabs', rev: 50, value: bridge.slice('tabs') });

      const ai = mockAi({ kind: 'stopped' });
      bridge.emit('state', { slice: 'ai', rev: 2, value: ai });

      expect(state.ai()).toBe(ai);

      const languages = { ...bridge.slice('languages'), canChange: false };
      bridge.emit('state', { slice: 'languages', rev: 2, value: languages });
      expect(state.languages()).toBe(languages);
    });

    it('ignores an event for a slice it does not know, without an error', async () => {
      const state = await loaded();
      const bridge = mockBridge();
      const before = readAll(state);

      for (const slice of ['history', 'tab', 'Tabs', '']) {
        expect(() =>
          bridge.emit('state', {
            slice,
            rev: 99,
            value: { tabs: [], activeId: null, canReopenClosed: true },
          } as unknown as StateEvent),
        ).not.toThrow();
        expect(readAll(state), slice).toEqual(before);
      }

      // It still listens.
      const next: TabsState = { ...bridge.slice('tabs'), activeId: 'mock-3' };
      bridge.emit('state', { slice: 'tabs', rev: 2, value: next });
      expect(state.activeId()).toBe('mock-3');
    });

    it.each(['constructor', 'toString', '__proto__', 'hasOwnProperty', 'valueOf', 'isPrototypeOf'])(
      'ignores an event for %j, a name every object inherits, without an error',
      async (slice) => {
        const state = await loaded();
        const bridge = mockBridge();
        const before = readAll(state);

        expect(() =>
          bridge.emit('state', {
            slice,
            rev: 99,
            value: { tabs: [], activeId: null, canReopenClosed: true },
          } as unknown as StateEvent),
        ).not.toThrow();
        expect(readAll(state)).toEqual(before);
      },
    );
  });

  describe('a snapshot that arrives after an event', () => {
    async function loading() {
      const hand = handBridge();
      TestBed.configureTestingModule({
        providers: [{ provide: ORIEL_BRIDGE, useValue: hand.bridge }],
      });
      const state = TestBed.inject(BrowserState);
      const base = await snapshotOf([TIDES, RADIO]);
      const done = state.load();
      return { hand, state, base, done };
    }

    it('listens before it asks for the snapshot', async () => {
      const { hand, base, done } = await loading();

      expect(hand.asked).toEqual(['state:get']);
      // Already listening when the request left: no event can fall between the two.
      expect(hand.heardWhenAsked).toEqual([1]);
      expect(hand.listening()).toBe(1);

      hand.answer(base);
      await done;
      expect(hand.listening()).toBe(1);
    });

    it('never undoes the event: the older snapshot leaves its slice as the event left it', async () => {
      const { hand, state, base, done } = await loading();

      // The main process changed the tabs after it took the snapshot, and the event overtook the answer.
      const event: TabsState = { ...base.tabs.value, activeId: 'mock-2', canReopenClosed: true };
      hand.emit({ slice: 'tabs', rev: 3, value: event });
      expect(state.activeId()).toBe('mock-2');

      hand.answer({ ...base, tabs: { rev: 2, value: { ...base.tabs.value, activeId: 'mock-1' } } });
      await done;

      expect(state.activeId()).toBe('mock-2');
      expect(state.canReopenClosed()).toBe(true);
      expect(state.tabs()).toBe(event.tabs);
      expect(state.activeTab()?.url).toBe(RADIO);
      // Every other slice is the snapshot's.
      expect(state.window()).toBe(base.window.value);
      expect(state.settings()).toBe(base.settings.value);
      expect(state.ai()).toBe(base.ai.value);
      expect(state.languages()).toBe(base.languages.value);
      expect(state.prompts()).toBe(base.prompts.value.prompts);
    });

    it('takes a snapshot that is newer than the event', async () => {
      const { hand, state, base, done } = await loading();

      hand.emit({ slice: 'tabs', rev: 3, value: { ...base.tabs.value, activeId: 'mock-2' } });
      const snapshot = { ...base.tabs.value, activeId: 'mock-1' };
      hand.answer({ ...base, tabs: { rev: 4, value: snapshot } });
      await done;

      expect(state.activeId()).toBe('mock-1');
      expect(state.tabs()).toBe(snapshot.tabs);
    });

    it('keeps the event when the snapshot carries the same revision', async () => {
      const { hand, state, base, done } = await loading();

      const event: TabsState = { ...base.tabs.value, activeId: 'mock-2' };
      hand.emit({ slice: 'tabs', rev: 3, value: event });
      hand.answer({ ...base, tabs: { rev: 3, value: { ...base.tabs.value } } });
      await done;

      expect(state.tabs()).toBe(event.tabs);
      expect(state.activeId()).toBe('mock-2');
    });
  });

  describe('activeTab', () => {
    it('is the tab whose id is the active one, wherever it stands', async () => {
      const state = await loaded();
      expect(state.activeTab()?.id).toBe('mock-1');

      await mockBridge().invoke('tab:activate', { id: 'mock-3' });
      expect(state.activeTab()).toBe(state.tabs()[2]);
      expect(state.activeTab()?.url).toBe(NOTES);

      await mockBridge().invoke('tab:activate', { id: 'mock-2' });
      expect(state.activeTab()).toBe(state.tabs()[1]);
    });

    it('follows the active tab when the tabs change around it', async () => {
      const state = await loaded();
      await mockBridge().invoke('tab:activate', { id: 'mock-2' });

      await mockBridge().invoke('tab:move', { id: 'mock-2', toIndex: 0 });
      expect(state.tabs().map((tab) => tab.id)).toEqual(['mock-2', 'mock-1', 'mock-3']);
      expect(state.activeTab()?.id).toBe('mock-2');

      mockBridge().patchTab('mock-2', { title: 'Hout Bay tides' });
      expect(state.activeTab()?.title).toBe('Hout Bay tides');
    });

    it('is undefined while no tab is active, or the active id names no tab', async () => {
      const state = await loaded();
      const bridge = mockBridge();
      expect(state.activeTab()?.id).toBe('mock-1');

      bridge.set('tabs', { ...bridge.slice('tabs'), activeId: null });
      expect(state.activeTab()).toBeUndefined();

      bridge.set('tabs', { ...bridge.slice('tabs'), activeId: 'mock-9' });
      expect(state.activeTab()).toBeUndefined();
    });
  });

  describe('activePrompt', () => {
    it('is the oldest question of the active tab, and only of the active tab', async () => {
      const state = await loaded();
      const bridge = mockBridge();
      bridge.set('prompts', {
        prompts: [
          ask('p1', 'mock-2'),
          ask('p2', 'mock-1'),
          ask('p3', 'mock-1'),
          ask('p4', 'mock-2'),
        ],
      });

      expect(state.activePrompt()?.id).toBe('p2');

      await bridge.invoke('tab:activate', { id: 'mock-2' });
      expect(state.activePrompt()?.id).toBe('p1');

      await bridge.invoke('tab:activate', { id: 'mock-3' });
      expect(state.activePrompt()).toBeUndefined();
    });

    it('moves on to the next question of the tab once the oldest is answered', async () => {
      const state = await loaded();
      const bridge = mockBridge();
      bridge.set('prompts', { prompts: [ask('p2', 'mock-1'), ask('p3', 'mock-1')] });
      expect(state.activePrompt()?.id).toBe('p2');

      await bridge.invoke('prompt:cancel', { id: 'p2' });
      expect(state.activePrompt()?.id).toBe('p3');

      await bridge.invoke('prompt:cancel', { id: 'p3' });
      expect(state.activePrompt()).toBeUndefined();
    });

    it('is undefined while no tab is active', async () => {
      const state = await loaded();
      const bridge = mockBridge();
      bridge.set('prompts', { prompts: [ask('p1', 'mock-1')] });
      expect(state.activePrompt()?.id).toBe('p1');

      bridge.set('tabs', { ...bridge.slice('tabs'), activeId: null });
      expect(state.activePrompt()).toBeUndefined();
    });
  });
});
