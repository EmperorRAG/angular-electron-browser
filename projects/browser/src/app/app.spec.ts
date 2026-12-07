import { TestBed } from '@angular/core/testing';
import { mockBridge } from '../testing/mock';
import { App } from './app';
import { BrowserState } from './state/browser-state';

async function render() {
  await TestBed.inject(BrowserState).load();
  const fixture = TestBed.createComponent(App);
  await fixture.whenStable();
  return fixture;
}

describe('App', () => {
  it('shows the tabs the main process reports', async () => {
    const fixture = await render();
    const tabs = [...fixture.nativeElement.querySelectorAll('[role="tab"]')] as HTMLElement[];
    expect(tabs.map((tab) => tab.textContent?.trim())).toEqual(['New tab']);
    expect(tabs[0]?.getAttribute('aria-selected')).toBe('true');
  });

  it('tells the main process when it has rendered and where the page goes', async () => {
    await render();
    const channels = mockBridge().calls.map((call) => call.channel);
    expect(channels).toContain('ui:ready');
    expect(channels).toContain('layout:insets');
  });

  it('follows the main process when the active tab changes there', async () => {
    const fixture = await render();
    const bridge = mockBridge();
    const id = await bridge.invoke('tab:new', { url: 'https://example.com/' });
    await fixture.whenStable();
    const selected = fixture.nativeElement.querySelector(
      '[role="tab"][aria-selected="true"]',
    ) as HTMLElement;
    expect(selected.textContent).toContain('example.com');
    expect(bridge.slice('tabs').activeId).toBe(id);
  });

  it('sends typed text to the active tab as an address', async () => {
    const fixture = await render();
    const input = fixture.nativeElement.querySelector('input[role="combobox"]') as HTMLInputElement;
    input.value = 'example.com/page';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await fixture.whenStable();
    const go = mockBridge().calls.find((call) => call.channel === 'nav:go');
    // Marked as typed: only the address bar says so, and the history weighs the visit by it.
    expect(go?.arg).toEqual({ id: 'mock-1', url: 'https://example.com/page', typed: true });
  });
});
