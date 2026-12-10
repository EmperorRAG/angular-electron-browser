import { TestBed } from '@angular/core/testing';
import type { TabContent } from '@oriel/contract';
import { mockBridge } from '../../../testing/mock';
import { BrowserState } from '../../state/browser-state';
import { PageHost } from './page-host';

const PAGE = 'https://tides.example/za/hout-bay';
const OTHER = 'http://radio.example/live';
const FAILED: TabContent = {
  kind: 'error',
  code: -102,
  description: 'ERR_CONNECTION_REFUSED',
  failedUrl: PAGE,
};
const CRASHED: TabContent = { kind: 'crashed', reason: 'crashed' };

/** The page host over the mock's first tab (`mock-1`, the new tab page) and a tab whose page failed to load. */
async function render() {
  await TestBed.inject(BrowserState).load();
  const bridge = mockBridge();
  const failed = await bridge.invoke('tab:new', { url: PAGE });
  bridge.patchTab(failed, { content: FAILED });
  const fixture = TestBed.createComponent(PageHost);
  await fixture.whenStable();
  const host = fixture.nativeElement as HTMLElement;
  const shown = () => host.querySelector<HTMLElement>('main:not([hidden])');

  return {
    bridge,
    failed,
    host,
    shown,
    stable: () => fixture.whenStable(),
    pages: () => [...host.querySelectorAll<HTMLElement>('main')],
    heading: () => shown()?.querySelector<HTMLElement>('h1') ?? null,
    button: (name: string) =>
      [...(shown()?.querySelectorAll<HTMLElement>('button') ?? [])].find(
        (each) => each.textContent?.trim() === name,
      ) as HTMLElement,
    /** How often the main process was asked to put the keyboard in the page. */
    asked: () => bridge.calls.filter((call) => call.channel === 'focus:page').length,
  };
}

describe('PageHost', () => {
  const elsewhere = document.createElement('button');

  afterEach(() => {
    elsewhere.remove();
    vi.restoreAllMocks();
  });

  it('draws what every tab shows that is not a web page, and exposes only the active tab’s', async () => {
    const { bridge, pages, shown, stable } = await render();
    await bridge.invoke('tab:new', { url: OTHER });
    await stable();

    // The new tab page and the failed page are drawn; the web page is a view of its own.
    expect(pages()).toHaveLength(2);
    expect(shown()).toBeNull();
    expect(pages().every((page) => page.inert)).toBe(true);

    await bridge.invoke('tab:activate', { id: 'mock-1' });
    await stable();

    expect(pages().map((page) => page.hidden)).toEqual([false, true]);
    expect(pages().map((page) => page.inert)).toEqual([false, true]);
    expect(shown()?.querySelector('ori-new-tab-page')).not.toBeNull();
  });

  it('draws the Extensions page for a tab at oriel://extensions/', async () => {
    const { bridge, host, shown, stable } = await render();
    await bridge.invoke('tab:new', { url: 'oriel://extensions/' });
    await vi.waitFor(() => expect(host.querySelector('ori-extensions-page h1')).not.toBeNull());
    await stable();

    expect(shown()?.querySelector('ori-extensions-page h1')?.textContent?.trim()).toBe(
      'Extensions',
    );
    expect(shown()?.querySelectorAll('ori-extension-row')).toHaveLength(1);
  });

  it('keeps a tab’s element for as long as the tab shows what the window UI draws', async () => {
    const { bridge, failed, pages, stable } = await render();
    const [, before] = pages();

    await bridge.invoke('tab:activate', { id: 'mock-1' });
    await bridge.invoke('tab:activate', { id: failed });
    await stable();

    expect(pages()[1]).toBe(before);
  });

  describe('when what the keyboard is in goes away', () => {
    it('sends the keyboard into the page that loaded after all', async () => {
      const { bridge, failed, button, shown, asked, stable } = await render();
      button('Try again').focus();

      bridge.patchTab(failed, { content: { kind: 'web' } });
      await stable();

      expect(shown()).toBeNull();
      expect(asked()).toBe(1);
    });

    it('puts it on the heading of what the tab shows next', async () => {
      const { bridge, failed, button, heading, asked, stable } = await render();
      button('Try again').focus();

      bridge.patchTab(failed, { content: CRASHED });
      await stable();

      expect(heading()?.textContent).toBe('This page stopped working');
      expect(document.activeElement).toBe(heading());
      expect(asked()).toBe(0);
    });

    it('sends it into the page of the tab that became active', async () => {
      const { bridge, button, asked, stable } = await render();
      const web = await bridge.invoke('tab:new', { url: OTHER, background: true });
      button('Try again').focus();

      await bridge.invoke('tab:activate', { id: web });
      await stable();

      expect(asked()).toBe(1);
    });

    it('puts it on the heading of the tab that became active, when the window UI draws that too', async () => {
      const { bridge, host, button, heading, asked, stable } = await render();
      const settings = await bridge.invoke('tab:new', {
        url: 'oriel://settings',
        background: true,
      });
      // The page is drawn while its tab is in the background: nothing lands on it for appearing there.
      await vi.waitFor(() => expect(host.querySelector('ori-settings-page h1')).not.toBeNull());
      await stable();
      button('Try again').focus();

      await bridge.invoke('tab:activate', { id: settings });
      await stable();

      expect(heading()?.textContent).toBe('Settings');
      expect(document.activeElement).toBe(heading());
      expect(asked()).toBe(0);
    });
  });

  it('leaves the keyboard where it is when it was not in the page area', async () => {
    const { bridge, failed, asked, stable } = await render();
    document.body.append(elsewhere);
    elsewhere.focus();

    bridge.patchTab(failed, { content: { kind: 'web' } });
    await stable();

    expect(asked()).toBe(0);
    expect(document.activeElement).toBe(elsewhere);
  });

  it('leaves it alone while the window UI does not have the keyboard at all', async () => {
    const { bridge, failed, button, asked, stable } = await render();
    button('Try again').focus();
    // The person went on into another window, or into a page: what was focused here last is not where they are.
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);

    bridge.patchTab(failed, { content: { kind: 'web' } });
    await stable();

    expect(asked()).toBe(0);
  });

  it('leaves it alone for news of the tab that changes nothing in the page area', async () => {
    const { bridge, failed, button, asked, stable } = await render();
    button('Try again').focus();

    bridge.patchTab(failed, { loading: true, title: 'tides.example' });
    await stable();

    expect(document.activeElement).toBe(button('Try again'));
    expect(asked()).toBe(0);
  });
});
