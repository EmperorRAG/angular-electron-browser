import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { OriBookmark } from '@oriel/contract';
import { ORI_DRAWN_WIDTH } from 'oriel-ui';
import { mockBridge } from '../../../testing/mock';
import { BrowserState } from '../../state/browser-state';
import { BookmarksBand } from './bookmarks-band';

const ITEMS: readonly OriBookmark[] = [
  { id: 'a', title: 'Orchard Notes', url: 'https://orchard.example/notes' },
  { id: 'b', title: 'Tide times', url: 'https://tides.example/za/hout-bay' },
  {
    id: 'c',
    title: 'Reading',
    children: [
      { id: 'c1', title: 'Signals guide', url: 'https://angular.dev/guide/signals' },
      {
        id: 'c2',
        title: 'Later',
        children: [{ id: 'c21', title: 'Lighthouse walks', url: 'https://walks.example/' }],
      },
    ],
  },
  { id: 'd', title: 'Fieldwork Mail', url: 'https://mail.example/inbox' },
];

async function render(
  items: readonly OriBookmark[] = ITEMS,
): Promise<ComponentFixture<BookmarksBand>> {
  mockBridge().set('bookmarks', { items });
  await TestBed.inject(BrowserState).load();
  const fixture = TestBed.createComponent(BookmarksBand);
  await fixture.whenStable();
  return fixture;
}

/** The buttons of the bar the person sees, in order. */
function buttons(fixture: ComponentFixture<BookmarksBand>): HTMLButtonElement[] {
  const band: HTMLElement = fixture.nativeElement;
  return [...(band.querySelector('[role="toolbar"]')?.querySelectorAll('button') ?? [])];
}

function titles(fixture: ComponentFixture<BookmarksBand>): string[] {
  return buttons(fixture).map((button) => button.textContent.trim());
}

function button(fixture: ComponentFixture<BookmarksBand>, title: string): HTMLButtonElement {
  const found = buttons(fixture).find((each) => each.textContent.trim() === title);
  if (!found) {
    throw new Error(`The bar has no "${title}"`);
  }
  return found;
}

function menuItems(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
}

const goes = (): unknown[] =>
  mockBridge()
    .calls.filter((call) => call.channel === 'nav:go')
    .map((call) => call.arg);

describe('BookmarksBand', () => {
  it('shows the bookmarks the main process reports, in order', async () => {
    const fixture = await render();
    expect(titles(fixture)).toEqual(['Orchard Notes', 'Tide times', 'Reading', 'Fieldwork Mail']);
  });

  it('is the "bookmarks" pane, and one toolbar named "Bookmarks"', async () => {
    const fixture = await render();
    const band: HTMLElement = fixture.nativeElement;
    expect(band.getAttribute('data-ori-pane')).toBe('bookmarks');
    const bars = band.querySelectorAll('[role="toolbar"]');
    expect(bars).toHaveLength(1);
    expect(bars[0]?.getAttribute('aria-label')).toBe('Bookmarks');
  });

  it('says in one line that bookmarks appear here when there are none', async () => {
    const fixture = await render([]);
    const band: HTMLElement = fixture.nativeElement;
    expect(band.textContent.trim()).toBe('Bookmarks you add appear here');
    expect(band.querySelector('[role="toolbar"]')).toBeNull();
    expect(band.querySelector('button')).toBeNull();
  });

  it('follows the main process when a bookmark is added or removed there', async () => {
    const fixture = await render([]);
    const bridge = mockBridge();
    const id = await bridge.invoke('bookmarks:add', {
      title: 'Weather',
      url: 'https://weather.example/',
    });
    await fixture.whenStable();
    expect(titles(fixture)).toEqual(['Weather']);
    await bridge.invoke('bookmarks:remove', { id });
    await fixture.whenStable();
    expect(titles(fixture)).toEqual([]);
    expect(fixture.nativeElement.textContent).toContain('Bookmarks you add appear here');
  });

  it('goes to a bookmark in the active tab', async () => {
    const fixture = await render();
    button(fixture, 'Tide times').click();
    await fixture.whenStable();
    expect(goes()).toEqual([{ id: 'mock-1', url: 'https://tides.example/za/hout-bay' }]);
  });

  it('opens a bookmark in a new tab when there is no tab to go to it in', async () => {
    const fixture = await render();
    const bridge = mockBridge();
    await bridge.invoke('tab:close', { id: 'mock-1' });
    await fixture.whenStable();
    button(fixture, 'Orchard Notes').click();
    await fixture.whenStable();
    expect(goes()).toEqual([]);
    expect(bridge.calls.at(-1)).toEqual({
      channel: 'tab:new',
      arg: { url: 'https://orchard.example/notes' },
    });
  });

  it('lists what a folder holds in its menu, and goes to what is chosen there', async () => {
    const fixture = await render();
    button(fixture, 'Reading').click();
    await fixture.whenStable();
    expect(menuItems().map((item) => item.textContent.trim())).toEqual([
      'Signals guide',
      'Later / Lighthouse walks',
    ]);
    menuItems()[1]?.click();
    await fixture.whenStable();
    expect(goes()).toEqual([{ id: 'mock-1', url: 'https://walks.example/' }]);
  });

  it('goes to a bookmark the bar has no room for, from "All bookmarks"', async () => {
    // Nothing is laid out in a spec: the bar is 300 pixels wide, each bookmark 100 and the folder 150.
    TestBed.configureTestingModule({
      providers: [
        {
          provide: ORI_DRAWN_WIDTH,
          useValue: (element: Element): number =>
            element.getAttribute('role') === 'toolbar'
              ? 300
              : element.textContent.includes('All bookmarks')
                ? 150
                : 100,
        },
      ],
    });
    const fixture = await render();
    expect(titles(fixture)).toEqual(['Orchard Notes', 'All bookmarks']);
    button(fixture, 'All bookmarks').click();
    await fixture.whenStable();
    expect(menuItems().map((item) => item.textContent.trim())).toEqual([
      'Tide times',
      'Reading / Signals guide',
      'Reading / Later / Lighthouse walks',
      'Fieldwork Mail',
    ]);
    menuItems()[3]?.click();
    await fixture.whenStable();
    expect(goes()).toEqual([{ id: 'mock-1', url: 'https://mail.example/inbox' }]);
  });
});
