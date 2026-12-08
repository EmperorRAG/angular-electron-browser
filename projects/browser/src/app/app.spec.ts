import { TestBed } from '@angular/core/testing';
import { mockBridge } from '../testing/mock';
import { App } from './app';
import { PageLanding } from './focus/page-landing';
import { PAGE_ICONS } from './shell/page-icons';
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

  it("draws a tab on one of Oriel's pages with that page's icon, and a site's tab with the site's own", async () => {
    const fixture = await render();
    const bridge = mockBridge();
    const site = await bridge.invoke('tab:new', { url: 'https://example.com/' });
    bridge.patchTab(site, { favicon: 'oriel://chrome/_favicon/example' });
    await bridge.invoke('tab:new', { url: 'oriel://history/' });
    await fixture.whenStable();
    const icons = [...fixture.nativeElement.querySelectorAll('[role="tab"] img.ori-favicon')].map(
      (icon) => (icon as HTMLImageElement).getAttribute('src'),
    );
    expect(icons).toEqual([
      PAGE_ICONS.newtab,
      'oriel://chrome/_favicon/example',
      PAGE_ICONS.history,
    ]);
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

  it('opens the site information from the address bar, and closes it from there again', async () => {
    const fixture = await render();
    await mockBridge().invoke('tab:new', { url: 'https://example.com/' });
    await fixture.whenStable();
    const button = fixture.nativeElement.querySelector('ori-omnibox button') as HTMLButtonElement;
    const panel = (): Element | null => document.querySelector('ori-site-info-panel');

    button.click();
    await fixture.whenStable();
    expect(panel()).not.toBeNull();

    // The same button again: a click on what a popup hangs from is not a click outside it.
    button.click();
    await fixture.whenStable();
    expect(panel()).toBeNull();
  });

  describe('when the keyboard is sent into the page area', () => {
    const address = (fixture: Awaited<ReturnType<typeof render>>) =>
      fixture.nativeElement.querySelector('input[role="combobox"]') as HTMLInputElement;

    it('puts it in the address bar when the tab shows the new tab page', async () => {
      const fixture = await render();
      const bridge = mockBridge();
      // The person closed the tab of the page they were in, and the new tab page is what is left.
      (document.activeElement as HTMLElement | null)?.blur();

      bridge.emit('page', { kind: 'left', tabId: 'mock-1' });
      await fixture.whenStable();

      expect(document.activeElement).toBe(address(fixture));
      expect(TestBed.inject(PageLanding).owed()).toBeNull();
    });

    it('puts it on the heading of one of Oriel’s other pages', async () => {
      const fixture = await render();
      const bridge = mockBridge();
      const id = await bridge.invoke('tab:new', { url: 'oriel://settings' });
      await fixture.whenStable();
      address(fixture).focus();

      bridge.emit('page', { kind: 'left', tabId: id });

      // The page is drawn when the browser has a moment for it, and `whenStable` does not wait for that moment.
      // Until then the keyboard is owed to the page, and its heading takes it on arriving.
      const heading = await vi.waitFor(() => {
        const found = fixture.nativeElement.querySelector('main:not([hidden]) h1');
        expect(found).not.toBeNull();
        return found as HTMLElement;
      });
      expect(heading.textContent).toBe('Settings');
      await vi.waitFor(() => expect(document.activeElement).toBe(heading));
    });
  });
});
