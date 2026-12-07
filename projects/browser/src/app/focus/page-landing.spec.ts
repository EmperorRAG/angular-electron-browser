import { TestBed } from '@angular/core/testing';
import type { TabContent, TabState } from '@oriel/contract';
import { mockBridge } from '../../testing/mock';
import { BrowserState } from '../state/browser-state';
import { focusIsFree, PageLanding } from './page-landing';

const PAGE = 'https://tides.example/za/hout-bay';
const HISTORY: TabContent = { kind: 'internal', page: 'history', path: '' };
const CRASHED: TabContent = { kind: 'crashed', reason: 'crashed' };

/** The service over the mock's first tab, `mock-1`, which shows the new tab page. */
async function setUp() {
  const state = TestBed.inject(BrowserState);
  await state.load();
  const bridge = mockBridge();
  const landing = TestBed.inject(PageLanding);
  return {
    bridge,
    landing,
    /** Opens a web page in a new tab, which becomes the active one. */
    web: () => bridge.invoke('tab:new', { url: PAGE }),
    /** How often the main process was asked to put the keyboard in the page. */
    asked: () => bridge.calls.filter((call) => call.channel === 'focus:page').length,
    /** Lets the service's own effects run, as they do before every render. */
    settle: () => TestBed.tick(),
  };
}

describe('PageLanding', () => {
  describe('sending the keyboard into the page area', () => {
    it('asks the main process when the tab shows a web page', async () => {
      const { landing, web, asked } = await setUp();
      await web();

      landing.enter();

      expect(asked()).toBe(1);
      expect(landing.owed()).toBeNull();
    });

    it('owes it to the tab when the window UI draws what the tab shows', async () => {
      const { landing, asked } = await setUp();

      landing.enter();

      expect(landing.owed()).toBe('mock-1');
      expect(asked()).toBe(0);
    });

    it('owes nothing once the keyboard has been taken', async () => {
      const { landing } = await setUp();
      landing.enter();

      landing.taken();

      expect(landing.owed()).toBeNull();
    });
  });

  describe('when the main process has put a page away', () => {
    it('owes the keyboard to the tab it names', async () => {
      const { bridge, landing, web } = await setUp();
      const id = await web();
      bridge.patchTab(id, { content: CRASHED });

      bridge.emit('page', { kind: 'left', tabId: id });

      expect(landing.owed()).toBe(id);
    });

    it('owes nothing for another kind of news from a page', async () => {
      const { bridge, landing } = await setUp();

      bridge.emit('page', { kind: 'tabbed', tabId: 'mock-1' });

      expect(landing.owed()).toBeNull();
    });

    it('owes nothing to a tab that is not the one on show', async () => {
      const { bridge, landing, web } = await setUp();
      await web();

      bridge.emit('page', { kind: 'left', tabId: 'mock-1' });

      expect(landing.owed()).toBeNull();
    });

    it('owes nothing to a tab that shows a web page again', async () => {
      const { bridge, landing, web } = await setUp();
      const id = await web();
      bridge.patchTab(id, { content: CRASHED });
      bridge.emit('page', { kind: 'left', tabId: id });

      bridge.patchTab(id, { content: { kind: 'web' } });

      expect(landing.owed()).toBeNull();
    });
  });

  describe('when a page takes the keyboard', () => {
    /** A control of the window UI with focus: the address bar after a page was asked for, say. */
    function control(): HTMLButtonElement {
      const button = document.body.appendChild(document.createElement('button'));
      button.focus();
      return button;
    }

    afterEach(() => {
      document.body.querySelectorAll(':scope > button').forEach((button) => button.remove());
    });

    it('lets go of the focus the window UI had: the person is in the page now', async () => {
      const { bridge, web } = await setUp();
      const id = await web();
      const button = control();
      expect(document.activeElement).toBe(button);

      bridge.emit('page', { kind: 'entered', tabId: id });

      // Nothing here passes for where the person is, or for where focus came from when it comes back.
      expect(document.activeElement).toBe(document.body);
    });

    it('hears it from the main process when it sends the keyboard into a web page itself', async () => {
      const { landing, web } = await setUp();
      await web();
      const button = control();

      landing.enter();

      // The answer comes as the main process's does: a moment later.
      await vi.waitFor(() => expect(document.activeElement).toBe(document.body));
      expect(button.isConnected).toBe(true);
    });

    it('keeps its focus for other news of a page', async () => {
      const { bridge, web } = await setUp();
      const id = await web();
      const button = control();

      bridge.emit('page', { kind: 'tabbed', tabId: id });

      expect(document.activeElement).toBe(button);
    });

    it('keeps its focus while the window UI draws what the tab shows: no page takes the keyboard then', async () => {
      const { landing } = await setUp();
      const button = control();

      landing.enter();

      expect(document.activeElement).toBe(button);
    });
  });

  it('forgets what it owed a tab that went on to something else', async () => {
    const { bridge, landing, web, settle } = await setUp();
    const id = await web();
    bridge.patchTab(id, { content: CRASHED });
    bridge.emit('page', { kind: 'left', tabId: id });
    settle();

    // Reloaded: the page is back, and the main process has given it the keyboard.
    bridge.patchTab(id, { content: { kind: 'web' } });
    settle();
    // Much later the tab goes to the History page, with the keyboard in the address bar.
    bridge.patchTab(id, { content: HISTORY });
    settle();

    expect(landing.owed()).toBeNull();
  });

  it('forgets what it owed a tab that is no longer the one on show', async () => {
    const { bridge, landing, web, settle } = await setUp();
    landing.enter();
    expect(landing.owed()).toBe('mock-1');

    await web();
    settle();
    await bridge.invoke('tab:activate', { id: 'mock-1' });
    settle();

    expect(landing.owed()).toBeNull();
  });
});

describe('focusIsFree', () => {
  const tab = (patch: Partial<TabState> = {}): TabState =>
    ({ id: 'mock-1', url: PAGE, pendingUrl: null, ...patch }) as TabState;
  const added: HTMLElement[] = [];

  /** Puts an element on the page, with the keyboard in it. */
  function focused<T extends HTMLElement>(element: T, inside = 'div'): T {
    const parent = document.body.appendChild(document.createElement(inside));
    added.push(parent);
    parent.append(element);
    element.tabIndex = 0;
    element.focus();
    return element;
  }

  afterEach(() => {
    vi.restoreAllMocks();
    added.splice(0).forEach((element) => element.remove());
    (document.activeElement as HTMLElement | null)?.blur();
  });

  it('is free while nothing in the window UI holds the keyboard', () => {
    expect(focusIsFree(document, tab())).toBe(true);
  });

  it('is not free while the person is on a button, a tab or a field', () => {
    focused(document.createElement('button'));
    expect(focusIsFree(document, tab())).toBe(false);

    focused(document.createElement('input'));
    expect(focusIsFree(document, tab())).toBe(false);
  });

  it('is free in the address bar while it shows the tab’s own address', () => {
    const field = focused(document.createElement('input'), 'ori-omnibox');

    field.value = PAGE;
    expect(focusIsFree(document, tab())).toBe(true);
    // As people read it: without the scheme.
    field.value = 'tides.example/za/hout-bay';
    expect(focusIsFree(document, tab())).toBe(true);
  });

  it('goes by the address the tab is on its way to', () => {
    const field = focused(document.createElement('input'), 'ori-omnibox');
    field.value = 'radio.example/live';

    expect(focusIsFree(document, tab({ pendingUrl: 'http://radio.example/live' }))).toBe(true);
    expect(focusIsFree(document, tab())).toBe(false);
  });

  it('is not free in the address bar while the person types something else there', () => {
    const field = focused(document.createElement('input'), 'ori-omnibox');
    field.value = 'tides';

    expect(focusIsFree(document, tab())).toBe(false);
  });

  it('is free while the window UI itself does not have the keyboard: the person is in the page', () => {
    focused(document.createElement('button'));
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);

    expect(focusIsFree(document, tab())).toBe(true);
  });
});
