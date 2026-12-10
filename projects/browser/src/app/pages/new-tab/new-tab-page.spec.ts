import { TestBed } from '@angular/core/testing';
import { type HistoryEntry, NO_CONTROL, type OriBookmark } from '@oriel/contract';
import { mockBridge } from '../../../testing/mock';
import { type MockOptions, provideMockBridge } from '../../mock/mock-bridge';
import { BrowserState } from '../../state/browser-state';
import { NewTabPage } from './new-tab-page';

/** Visits, newest first: `times` of them to each address, so the address visited most comes out on top. */
function visited(...pages: readonly (readonly [url: string, title: string, times: number])[]) {
  const entries: HistoryEntry[] = [];
  for (const [url, title, times] of pages) {
    for (let visit = 0; visit < times; visit++) {
      const id = `v${entries.length + 1}`;
      entries.push({ id, url, title, visitedAt: 1_000_000 - entries.length, favicon: null });
    }
  }
  return entries;
}

const BOOKMARKS: readonly OriBookmark[] = [
  { id: 'b1', title: 'Orchard Notes', url: 'https://notes.example/' },
  {
    id: 'f1',
    title: 'Reading',
    children: [{ id: 'b2', title: 'Inside', url: 'https://in.example/' }],
  },
  { id: 'b3', title: 'Fieldwork Mail', url: 'https://mail.example/inbox' },
];

describe('NewTabPage', () => {
  /** Shows the page in tab `mock-1`, the only tab and the active one, unless `before` changes that. */
  async function render(options: MockOptions = {}, before?: () => Promise<void>) {
    TestBed.configureTestingModule({ providers: [provideMockBridge(options)] });
    const state = TestBed.inject(BrowserState);
    await state.load();
    await before?.();
    const fixture = TestBed.createComponent(NewTabPage);
    fixture.componentRef.setInput('tab', state.tabs()[0]);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    return {
      fixture,
      element,
      headings: () => [...element.querySelectorAll('h2')].map((each) => each.textContent),
      titles: () =>
        [...element.querySelectorAll('.new-tab__title')].map((each) => each.textContent),
      asked: () => mockBridge().calls.filter((call) => call.channel === 'history:index').length,
    };
  }

  it('has one first-level heading, named “New tab”', async () => {
    const { element } = await render();

    expect([...element.querySelectorAll('h1')].map((each) => each.textContent)).toEqual([
      'New tab',
    ]);
  });

  it('shows the most visited sites, the best first and one address for each site', async () => {
    const { element, headings, titles } = await render({
      history: visited(
        ['https://tides.example/za/kalk-bay', 'Kalk Bay', 1],
        ['https://radio.example/live', 'Harbour Radio', 3],
        ['https://tides.example/za/hout-bay', 'Hout Bay', 2],
      ),
    });

    expect(headings()).toEqual(['Most visited']);
    expect(titles()).toEqual(['Harbour Radio', 'Hout Bay']);
    expect(
      [...element.querySelectorAll('.new-tab__address')].map((each) => each.textContent),
    ).toEqual(['radio.example/live', 'tides.example/za/hout-bay']);
  });

  it('shows the icon of a most visited site when one is known, and the globe when none is', async () => {
    const ICON = 'oriel://chrome/_favicon/0123456789abcdef0123456789abcdef';
    const [radio, tides] = visited(
      ['https://radio.example/live', 'Harbour Radio', 1],
      ['https://tides.example/za/hout-bay', 'Hout Bay', 1],
    );
    const { element } = await render({
      history: [{ ...radio!, favicon: ICON }, tides!],
    });

    const icons = [...element.querySelectorAll<HTMLImageElement>('.new-tab__icon img')].map(
      (image) => image.getAttribute('src'),
    );
    expect(icons[0]).toBe(ICON);
    expect(icons[1]).toMatch(/^data:image\/svg\+xml/);
  });

  it('shows eight sites at most', async () => {
    const { titles } = await render({
      history: visited(
        ...Array.from(
          { length: 10 },
          (_, site) => [`https://site${site}.example/`, `Site ${site}`, 10 - site] as const,
        ),
      ),
    });

    expect(titles()).toEqual(Array.from({ length: 8 }, (_, site) => `Site ${site}`));
  });

  it('opens a site in its own tab, or behind it with Ctrl', async () => {
    const { element } = await render({
      history: visited(['https://radio.example/live', 'Radio', 1]),
    });
    const link = element.querySelector('.new-tab__tile') as HTMLAnchorElement;

    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(mockBridge().calls.at(-1)).toEqual({
      channel: 'nav:go',
      arg: { id: 'mock-1', url: 'https://radio.example/live' },
    });

    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }));
    expect(mockBridge().calls.at(-1)).toEqual({
      channel: 'tab:new',
      arg: { url: 'https://radio.example/live', background: true, afterId: 'mock-1' },
    });
  });

  it('shows the first bookmarks of the bookmarks bar, without its folders', async () => {
    const { headings, titles } = await render({ slices: { bookmarks: { items: BOOKMARKS } } });

    expect(headings()).toEqual(['Bookmarks']);
    expect(titles()).toEqual(['Orchard Notes', 'Fieldwork Mail']);
  });

  it('shows eight bookmarks at most, and follows the bookmarks bar', async () => {
    const many = Array.from({ length: 10 }, (_, each) => ({
      id: `b${each}`,
      title: `Bookmark ${each}`,
      url: `https://b${each}.example/`,
    }));
    const { fixture, titles } = await render({ slices: { bookmarks: { items: many } } });
    expect(titles()).toHaveLength(8);

    mockBridge().set('bookmarks', { items: BOOKMARKS });
    await fixture.whenStable();

    expect(titles()).toEqual(['Orchard Notes', 'Fieldwork Mail']);
  });

  it('opens the Bookmarks page with “Show all bookmarks”, a link', async () => {
    const { element } = await render({ slices: { bookmarks: { items: BOOKMARKS } } });
    const link = [...element.querySelectorAll('a')].find(
      (each) => each.textContent?.trim() === 'Show all bookmarks',
    ) as HTMLAnchorElement;

    const followed = link.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    );

    expect(link.getAttribute('href')).toBe('oriel://bookmarks/');
    expect(followed).toBe(false);
    expect(mockBridge().calls.at(-1)).toEqual({
      channel: 'command:run',
      arg: { id: 'open.bookmarks' },
    });
  });

  it('says how to start when nothing was visited and nothing is bookmarked', async () => {
    const { element, headings } = await render();

    expect(headings()).toEqual(['Welcome to Oriel']);
    expect(element.textContent).toContain('type a web address or a search in the address bar');
    expect(element.querySelector('kbd')?.textContent).toMatch(/L$/);
  });

  it('says what a private window does and does not do, and asks for no history', async () => {
    const { element, headings, asked } = await render({
      slices: {
        window: {
          platform: 'linux',
          private: true,
          focused: true,
          fullscreen: false,
          pageFullscreen: false,
          fullscreenNotice: null,
          viewChange: 0,
          titleBar: { start: 0, end: 0 },
          backdrop: 'transparent',
          control: NO_CONTROL,
        },
        bookmarks: { items: BOOKMARKS },
      },
      history: visited(['https://radio.example/live', 'Radio', 1]),
    });

    expect(headings()).toEqual(['You’re in a private window']);
    expect(element.textContent).toContain('Oriel forgets the pages you visited in it');
    expect(element.textContent).toContain('can still see what you do');
    expect(element.querySelectorAll('.new-tab__tile')).toHaveLength(0);
    expect(asked()).toBe(0);
  });

  it('asks again when the history changes, while its tab is the active one', async () => {
    const { fixture, titles, asked } = await render();
    expect(asked()).toBe(1);

    // A page was visited in another tab that stays in the background.
    const other = await mockBridge().invoke('tab:new', {
      url: 'https://start.example/',
      background: true,
    });
    await mockBridge().invoke('nav:go', { id: other, url: 'https://radio.example/live' });
    await fixture.whenStable();

    expect(asked()).toBe(2);
    expect(titles()).toEqual(['radio.example']);
  });

  it('waits in a background tab, and catches up when its tab is shown', async () => {
    const { fixture, titles, asked } = await render({}, async () => {
      await mockBridge().invoke('tab:new', { url: 'https://start.example/' });
    });
    expect(asked()).toBe(0);

    await mockBridge().invoke('nav:go', { id: 'mock-2', url: 'https://radio.example/live' });
    await fixture.whenStable();
    expect(asked()).toBe(0);

    await mockBridge().invoke('tab:activate', { id: 'mock-1' });
    await fixture.whenStable();

    expect(asked()).toBe(1);
    expect(titles()).toEqual(['radio.example']);
  });
});
