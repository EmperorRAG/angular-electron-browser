import { computed } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { mockBridge } from '../../testing/mock';
import { BrowserState } from '../state/browser-state';
import { AddressSuggestions } from './suggestions';

const PAGE = 'https://harbour-radio.example/schedule';
const indexCalls = (): number =>
  mockBridge().calls.filter((call) => call.channel === 'history:index').length;

describe('AddressSuggestions', () => {
  it('offers what Enter does first, without the history', async () => {
    await TestBed.inject(BrowserState).load();
    const suggestions = TestBed.inject(AddressSuggestions);

    const [first] = suggestions.matching('tide tables');

    expect(first?.kind).toBe('search');
    expect(first?.url).toContain('tide%20tables');
    expect(suggestions.matching('')).toEqual([]);
    expect(indexCalls()).toBe(0);
  });

  it('fetches the history once, and again only after the history has changed', async () => {
    const bridge = mockBridge();
    await TestBed.inject(BrowserState).load();
    const suggestions = TestBed.inject(AddressSuggestions);

    suggestions.refresh();
    suggestions.refresh();
    await Promise.resolve();
    suggestions.refresh();
    expect(indexCalls()).toBe(1);

    // A page is visited: the index in hand is out of date.
    await bridge.invoke('nav:go', { id: 'mock-1', url: PAGE });
    suggestions.refresh();
    expect(indexCalls()).toBe(2);
  });

  it('lists a page of the history that matches what is typed', async () => {
    const bridge = mockBridge();
    await TestBed.inject(BrowserState).load();
    const suggestions = TestBed.inject(AddressSuggestions);
    await bridge.invoke('nav:go', { id: 'mock-1', url: PAGE });

    // Not before the address bar has had focus: the history is fetched then.
    expect(suggestions.matching('harbour').map((each) => each.url)).not.toContain(PAGE);

    suggestions.refresh();

    await vi.waitFor(() => {
      const listed = suggestions.matching('harbour').find((each) => each.url === PAGE);
      expect(listed?.kind).toBe('history');
    });
  });

  it('offers the window’s other tabs that show a web page, to switch to', async () => {
    const bridge = mockBridge();
    const state = TestBed.inject(BrowserState);
    await state.load();
    const suggestions = TestBed.inject(AddressSuggestions);
    const tabsOffered = (): readonly string[] =>
      suggestions
        .matching('harbour')
        .flatMap((each) => (each.kind === 'tab' ? [`${each.tabId} ${each.url}`] : []));

    const opened = await bridge.invoke('tab:new', { url: PAGE, background: true });
    expect(tabsOffered()).toEqual([`${opened} ${PAGE}`]);

    // Never the tab the address bar belongs to.
    await bridge.invoke('tab:activate', { id: opened });
    expect(tabsOffered()).toEqual([]);

    // Never a tab that shows something else in the page area, such as a crash.
    await bridge.invoke('tab:activate', { id: 'mock-1' });
    expect(tabsOffered()).toHaveLength(1);
    bridge.patchTab(opened, { content: { kind: 'crashed', reason: 'oom' } });
    expect(tabsOffered()).toEqual([]);
  });

  it('works the list out again when a tab’s address or title changes, not while it loads', async () => {
    const bridge = mockBridge();
    await TestBed.inject(BrowserState).load();
    const suggestions = TestBed.inject(AddressSuggestions);
    const opened = await bridge.invoke('tab:new', { url: PAGE, background: true });
    let runs = 0;
    const list = computed(() => {
      runs++;
      return suggestions.matching('harbour');
    });

    list();
    bridge.patchTab(opened, { loading: true });
    list();
    expect(runs).toBe(1);

    bridge.patchTab(opened, { title: 'Harbour Radio — schedule' });
    expect(list().find((each) => each.kind === 'tab')?.title).toBe('Harbour Radio — schedule');
    expect(runs).toBe(2);
  });
});
