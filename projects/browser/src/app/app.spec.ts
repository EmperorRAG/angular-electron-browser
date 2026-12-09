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

  it("takes the window's parts out of reach while a page has the whole screen, and not the notice of it", async () => {
    const fixture = await render();
    const bridge = mockBridge();
    const shell = fixture.nativeElement.querySelector('.shell') as HTMLElement;
    const notice = fixture.nativeElement.querySelector('ori-fullscreen-notice') as HTMLElement;
    expect(shell.hasAttribute('inert')).toBe(false);
    expect(shell.querySelector('[role="tab"]')).not.toBeNull();

    bridge.set('window', { ...bridge.slice('window'), pageFullscreen: true });
    await fixture.whenStable();
    expect(shell.hasAttribute('inert')).toBe(true);
    // The notice is a status message for a screen reader: it lies beside the shell, never inside what is inert.
    expect(notice.closest('[inert]')).toBeNull();
    expect((fixture.nativeElement as HTMLElement).hasAttribute('inert')).toBe(false);

    bridge.set('window', { ...bridge.slice('window'), pageFullscreen: false });
    await fixture.whenStable();
    expect(shell.hasAttribute('inert')).toBe(false);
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

  it('offers suggestions for what the address bar’s form holds, and none once the address changes', async () => {
    const fixture = await render();
    const input = fixture.nativeElement.querySelector('input[role="combobox"]') as HTMLInputElement;
    const options = (): string[] =>
      [...fixture.nativeElement.querySelectorAll('[role="option"]')].map(
        (option) => (option as HTMLElement).textContent?.trim() ?? '',
      );
    input.focus();
    input.value = 'tide';
    input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(options()[0]).toContain('tide — search');

    await mockBridge().invoke('nav:go', { id: 'mock-1', url: 'https://example.com/' });
    await fixture.whenStable();
    expect(options()).toEqual([]);
    expect(input.value).toBe('https://example.com/');

    // The form's model was emptied with the new address: the list has nothing of "tide" left to open with.
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await fixture.whenStable();
    expect(options()).toEqual([]);
  });

  it('switches to an open tab chosen in the address bar, loads nothing, and sends the keyboard into its page', async () => {
    const fixture = await render();
    const bridge = mockBridge();
    const radio = await bridge.invoke('tab:new', {
      url: 'https://harbour-radio.example/schedule',
      background: true,
    });
    await fixture.whenStable();
    const input = fixture.nativeElement.querySelector('input[role="combobox"]') as HTMLInputElement;
    input.focus();
    input.value = 'harbour';
    input.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    const option = [...fixture.nativeElement.querySelectorAll('[role="option"]')].find(
      (each: HTMLElement) => each.textContent?.includes('Switch to tab'),
    ) as HTMLElement;
    expect(option.textContent).toContain('harbour-radio.example');

    option.click();
    const channels = (): string[] => bridge.calls.map((call) => call.channel);
    // Once main has answered, so for the page of the tab switched to: the new tab page it came from has none.
    await vi.waitFor(() => expect(channels()).toContain('focus:page'));
    await fixture.whenStable();

    expect(bridge.slice('tabs').activeId).toBe(radio);
    expect(channels()).not.toContain('nav:go');
    expect(document.activeElement).not.toBe(input);
    expect(input.value).toBe('harbour-radio.example/schedule');
  });

  it.each([
    ['has gone', false],
    ['is not the one on show when the main process has answered', true],
  ])(
    'leaves the keyboard where it is when the tab chosen in the address bar %s',
    async (_why, answer) => {
      const fixture = await render();
      const bridge = mockBridge();
      await bridge.invoke('tab:new', {
        url: 'https://harbour-radio.example/schedule',
        background: true,
      });
      await fixture.whenStable();
      const input = fixture.nativeElement.querySelector(
        'input[role="combobox"]',
      ) as HTMLInputElement;
      input.focus();
      input.value = 'harbour';
      input.dispatchEvent(new Event('input'));
      await fixture.whenStable();
      const option = [...fixture.nativeElement.querySelectorAll('[role="option"]')].find(
        (each: HTMLElement) => each.textContent?.includes('Switch to tab'),
      ) as HTMLElement;
      const enter = vi.spyOn(TestBed.inject(PageLanding), 'enter');
      // The main process answers, and shows no other tab: the one chosen was closed meanwhile, or another
      // took its place at once.
      const invoke = vi.spyOn(bridge, 'invoke').mockResolvedValueOnce(answer);

      option.click();
      await new Promise((resolve) => setTimeout(resolve));
      await fixture.whenStable();

      expect(invoke.mock.calls[0]?.[0]).toBe('tab:activate');
      expect(bridge.slice('tabs').activeId).toBe('mock-1');
      expect(enter).not.toHaveBeenCalled();
    },
  );

  it('says on the site-information button whether its dialog is open', async () => {
    const fixture = await render();
    await mockBridge().invoke('tab:new', { url: 'https://example.com/' });
    await fixture.whenStable();
    const button = fixture.nativeElement.querySelector('ori-omnibox button') as HTMLButtonElement;
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    expect(button.getAttribute('aria-expanded')).toBe('false');

    button.click();
    await fixture.whenStable();
    expect(button.getAttribute('aria-expanded')).toBe('true');
  });

  it('announces the keys of the address bar on this platform, and leaves listening to the main process', async () => {
    const fixture = await render();
    const input = fixture.nativeElement.querySelector('input[role="combobox"]') as HTMLInputElement;
    // The mock is a Linux window.
    expect(input.getAttribute('aria-keyshortcuts')).toBe('Control+L Alt+D');
    const other = document.body.appendChild(document.createElement('input'));
    other.focus();

    other.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'd', altKey: true, bubbles: true, cancelable: true }),
    );
    await fixture.whenStable();

    expect(document.activeElement).toBe(other);
    other.remove();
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
