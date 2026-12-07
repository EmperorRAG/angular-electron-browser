import type { Provider } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { OriBookmark } from '@oriel/contract';
import { mockBridge } from '../../../testing/mock';
import { BrowserState } from '../../state/browser-state';
import { BookmarksBand, DRAWN_WIDTH } from './bookmarks-band';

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

/**
 * Nothing is laid out in a spec, so the spec says how wide things are drawn: the bar as wide as `bar()` says,
 * every bookmark 100 pixels, and the folder for the rest 150.
 */
function drawn(bar: () => number): Provider {
  return {
    provide: DRAWN_WIDTH,
    useValue: (element: Element): number => {
      if (element.getAttribute('role') === 'toolbar') {
        return bar();
      }
      return element.textContent.includes('All bookmarks') ? 150 : 100;
    },
  };
}

async function render(
  items: readonly OriBookmark[] = ITEMS,
): Promise<ComponentFixture<BookmarksBand>> {
  mockBridge().set('bookmarks', { items });
  await TestBed.inject(BrowserState).load();
  const fixture = TestBed.createComponent(BookmarksBand);
  await fixture.whenStable();
  return fixture;
}

/** The buttons of the bar the person sees, in order. The copy the band measures with comes after it. */
function buttons(fixture: ComponentFixture<BookmarksBand>): HTMLButtonElement[] {
  const band: HTMLElement = fixture.nativeElement;
  return [...(band.querySelector('ori-bookmark-bar')?.querySelectorAll('button') ?? [])];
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

/** The items of the bar that Tab and F6 stop at: there must always be exactly one. */
function stops(fixture: ComponentFixture<BookmarksBand>): string[] {
  return buttons(fixture)
    .filter((each) => each.getAttribute('tabindex') === '0')
    .map((each) => each.textContent.trim());
}

/** Somewhere else in the window to put focus, as the address bar would be. */
function elsewhere(): HTMLInputElement {
  const input = document.createElement('input');
  input.setAttribute('aria-label', 'Address');
  document.body.append(input);
  return input;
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
    const bars = band.querySelectorAll('[role="toolbar"]:not([inert] *)');
    expect(bars).toHaveLength(1);
    expect(bars[0]?.getAttribute('aria-label')).toBe('Bookmarks');
  });

  it('keeps the copy it measures with away from the keyboard and assistive technology', async () => {
    const fixture = await render();
    const band: HTMLElement = fixture.nativeElement;
    const copy = band.querySelectorAll('ori-bookmark-bar')[1];
    expect(copy?.closest('[inert]')).not.toBeNull();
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

  describe('in a bar with room for some of the bookmarks', () => {
    let width = 300;

    beforeEach(() => {
      width = 300;
      TestBed.configureTestingModule({ providers: [drawn(() => width)] });
    });

    it('gives the bar the bookmarks that fit, then one folder, "All bookmarks", with the rest', async () => {
      const fixture = await render();
      expect(titles(fixture)).toEqual(['Orchard Notes', 'All bookmarks']);
      const folder = button(fixture, 'All bookmarks');
      expect(folder.getAttribute('aria-haspopup')).toBe('menu');
      folder.click();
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

    it('gives the bar only the folder when no bookmark fits beside it', async () => {
      width = 200;
      const fixture = await render();
      expect(titles(fixture)).toEqual(['All bookmarks']);
    });

    it('has no such folder when every bookmark fits', async () => {
      width = 1000;
      const fixture = await render();
      expect(titles(fixture)).toEqual(['Orchard Notes', 'Tide times', 'Reading', 'Fieldwork Mail']);
    });

    it('moves focus to the folder when the focused bookmark goes into it', async () => {
      width = 1000;
      const fixture = await render();
      button(fixture, 'Fieldwork Mail').focus();
      // The window gets narrower, and the main process reports the bookmarks again.
      width = 300;
      mockBridge().set('bookmarks', { items: [...ITEMS] });
      await fixture.whenStable();
      expect(titles(fixture)).toEqual(['Orchard Notes', 'All bookmarks']);
      expect(document.activeElement).toBe(button(fixture, 'All bookmarks'));
    });

    it('leaves focus on a bookmark that stays on the bar', async () => {
      width = 1000;
      const fixture = await render();
      button(fixture, 'Orchard Notes').focus();
      width = 300;
      mockBridge().set('bookmarks', { items: [...ITEMS] });
      await fixture.whenStable();
      expect(document.activeElement).toBe(button(fixture, 'Orchard Notes'));
    });

    it('leaves focus alone when it is not on the bar', async () => {
      width = 1000;
      const fixture = await render();
      width = 300;
      mockBridge().set('bookmarks', { items: [...ITEMS] });
      await fixture.whenStable();
      expect(titles(fixture)).toEqual(['Orchard Notes', 'All bookmarks']);
      expect(document.activeElement).toBe(document.body);
    });

    it('moves focus to the last bookmark when the folder it was on goes', async () => {
      const fixture = await render();
      button(fixture, 'All bookmarks').focus();
      // The window gets wider: every bookmark fits, and the folder is no longer needed.
      width = 1000;
      mockBridge().set('bookmarks', { items: [...ITEMS] });
      await fixture.whenStable();
      expect(titles(fixture)).toEqual(['Orchard Notes', 'Tide times', 'Reading', 'Fieldwork Mail']);
      expect(document.activeElement).toBe(button(fixture, 'Fieldwork Mail'));
      expect(stops(fixture)).toEqual(['Fieldwork Mail']);
    });

    describe('while focus is elsewhere in the window', () => {
      let address: HTMLInputElement;

      beforeEach(() => {
        address = elsewhere();
      });
      afterEach(() => {
        address.remove();
      });

      it('keeps one Tab stop when the bookmark it was on goes into the folder', async () => {
        width = 1000;
        const fixture = await render();
        button(fixture, 'Fieldwork Mail').focus();
        await fixture.whenStable();
        expect(stops(fixture)).toEqual(['Fieldwork Mail']);
        address.focus();
        width = 300;
        mockBridge().set('bookmarks', { items: [...ITEMS] });
        await fixture.whenStable();
        expect(titles(fixture)).toEqual(['Orchard Notes', 'All bookmarks']);
        expect(stops(fixture)).toEqual(['Orchard Notes']);
        expect(document.activeElement).toBe(address);
      });

      it('keeps one Tab stop when the bookmark it was on is removed', async () => {
        width = 1000;
        const fixture = await render();
        button(fixture, 'Tide times').focus();
        await fixture.whenStable();
        address.focus();
        await mockBridge().invoke('bookmarks:remove', { id: 'b' });
        await fixture.whenStable();
        expect(titles(fixture)).toEqual(['Orchard Notes', 'Reading', 'Fieldwork Mail']);
        expect(stops(fixture)).toEqual(['Orchard Notes']);
        expect(document.activeElement).toBe(address);
      });

      it('leaves the Tab stop where it is when that bookmark stays', async () => {
        width = 1000;
        const fixture = await render();
        button(fixture, 'Orchard Notes').focus();
        await fixture.whenStable();
        button(fixture, 'Tide times').focus();
        await fixture.whenStable();
        address.focus();
        width = 399;
        mockBridge().set('bookmarks', { items: [...ITEMS] });
        await fixture.whenStable();
        expect(titles(fixture)).toEqual(['Orchard Notes', 'Tide times', 'All bookmarks']);
        expect(stops(fixture)).toEqual(['Tide times']);
      });
    });
  });
});
