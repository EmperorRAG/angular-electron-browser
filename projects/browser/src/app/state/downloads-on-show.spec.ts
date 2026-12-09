import { TestBed } from '@angular/core/testing';
import { mockBridge } from '../../testing/mock';
import { BrowserState } from './browser-state';
import { DownloadsOnShow } from './downloads-on-show';

/** Lets a change in the mock reach the stores. */
const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

async function load(): Promise<DownloadsOnShow> {
  await TestBed.inject(BrowserState).load();
  return TestBed.inject(DownloadsOnShow);
}

describe('DownloadsOnShow', () => {
  it('has no list on show on a web page with the popup closed', async () => {
    await mockBridge().invoke('nav:go', { id: 'mock-1', url: 'https://tides.example/' });
    const onShow = await load();

    expect(onShow.listed()).toBe(false);
  });

  it('has the list on show while the toolbar’s popup is open', async () => {
    const onShow = await load();

    onShow.popup.set(true);
    expect(onShow.listed()).toBe(true);

    onShow.popup.set(false);
    expect(onShow.listed()).toBe(false);
  });

  it('has the list on show while the tab on show is the Downloads page, and only that tab', async () => {
    const onShow = await load();

    await mockBridge().invoke('nav:go', { id: 'mock-1', url: 'oriel://downloads/' });
    await settled();
    expect(onShow.listed()).toBe(true);
    expect(onShow.page()).toBe(true);

    // Another tab comes to the front: the Downloads page is still open, and out of sight.
    await mockBridge().invoke('tab:new', { url: 'https://tides.example/' });
    await settled();
    expect(onShow.listed()).toBe(false);
    expect(onShow.page()).toBe(false);
  });

  it('tells the page from the popup: the page is on show only in the tab on show', async () => {
    const onShow = await load();

    onShow.popup.set(true);
    expect(onShow.page()).toBe(false);
  });
});
