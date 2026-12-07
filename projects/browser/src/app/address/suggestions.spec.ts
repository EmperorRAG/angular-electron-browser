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
});
