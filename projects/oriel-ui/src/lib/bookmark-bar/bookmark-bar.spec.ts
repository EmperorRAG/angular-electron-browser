import type { Provider } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MATERIAL_ANIMATIONS } from '@angular/material/core';
import { ORI_FAVICON_FALLBACK } from '../favicon/favicon';
import { OriBookmark } from '../models';
import { provideOriel } from '../provide-oriel';
import { ORI_DRAWN_WIDTH, OriBookmarkBar } from './bookmark-bar';

const NOTES_ICON = 'https://orchard.example/favicon.ico';

const ITEMS: readonly OriBookmark[] = [
  { id: 'a', title: 'Orchard Notes', url: 'https://orchard.example/notes', favicon: NOTES_ICON },
  { id: 'b', title: 'Tide times', url: 'https://tides.example/za/hout-bay' },
  {
    id: 'c',
    title: 'Reading',
    children: [
      { id: 'c1', title: 'Signals guide', url: 'https://angular.dev/guide/signals' },
      { id: 'c2', title: 'Later', children: [{ id: 'c21', title: 'Lighthouse walks', url: 'https://walks.example/' }] },
    ],
  },
  { id: 'd', title: 'Fieldwork Mail', url: 'https://mail.example/inbox' },
];

/**
 * Nothing is laid out in a spec, so the spec says how wide things are drawn: the bar as wide as `bar()` says,
 * every bookmark 100 pixels, and the folder for the rest, named `folder`, 150.
 */
function drawn(bar: () => number, folder = 'All bookmarks'): Provider {
  return {
    provide: ORI_DRAWN_WIDTH,
    useValue: (element: Element): number => {
      if (element.getAttribute('role') === 'toolbar') {
        return bar();
      }
      return element.textContent?.trim() === folder ? 150 : 100;
    },
  };
}

interface Rendered {
  readonly fixture: ComponentFixture<OriBookmarkBar>;
  /** The addresses of the bookmarks chosen, in order. */
  readonly opened: string[];
  /** Gives the bar its bookmarks again, as a page does when they change. */
  readonly give: (items?: readonly OriBookmark[]) => Promise<void>;
}

async function render(items: readonly OriBookmark[] = ITEMS): Promise<Rendered> {
  TestBed.configureTestingModule({
    providers: [provideOriel(), { provide: MATERIAL_ANIMATIONS, useValue: { animationsDisabled: true } }],
  });
  const fixture = TestBed.createComponent(OriBookmarkBar);
  fixture.componentRef.setInput('bookmarks', items);
  const opened: string[] = [];
  fixture.componentInstance.openBookmark.subscribe((bookmark) => opened.push(bookmark.url ?? bookmark.id));
  // TestBed puts the bar in the document, so focus works as it does on a page.
  await fixture.whenStable();
  return {
    fixture,
    opened,
    give: async (next = [...items]) => {
      fixture.componentRef.setInput('bookmarks', next);
      await fixture.whenStable();
    },
  };
}

function host({ fixture }: Rendered): HTMLElement {
  return fixture.nativeElement;
}

/** The buttons of the bar the person sees, in order. */
function buttons(bar: Rendered): HTMLButtonElement[] {
  return [...(host(bar).querySelector('[role="toolbar"]')?.querySelectorAll('button') ?? [])];
}

function titles(bar: Rendered): string[] {
  return buttons(bar).map((each) => each.textContent.trim());
}

function button(bar: Rendered, title: string): HTMLButtonElement {
  const found = buttons(bar).find((each) => each.textContent.trim() === title);
  if (!found) {
    throw new Error(`The bar has no "${title}"`);
  }
  return found;
}

/** The items of the bar that Tab stops at: there must always be exactly one. */
function stops(bar: Rendered): string[] {
  return buttons(bar)
    .filter((each) => each.getAttribute('tabindex') === '0')
    .map((each) => each.textContent.trim());
}

function menuItems(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
}

async function openMenu(bar: Rendered, title: string): Promise<string[]> {
  button(bar, title).click();
  await bar.fixture.whenStable();
  return menuItems().map((item) => item.textContent.trim());
}

/** Somewhere else in the window to put focus, as the address bar would be. */
function elsewhere(): HTMLInputElement {
  const input = document.createElement('input');
  input.setAttribute('aria-label', 'Address');
  document.body.append(input);
  return input;
}

describe('OriBookmarkBar', () => {
  it('is one toolbar, named "Bookmarks", with every bookmark in order', async () => {
    const bar = await render();
    const toolbars = host(bar).querySelectorAll('[role="toolbar"]');
    expect(toolbars).toHaveLength(1);
    expect(toolbars[0]?.getAttribute('aria-label')).toBe('Bookmarks');
    expect(titles(bar)).toEqual(['Orchard Notes', 'Tide times', 'Reading', 'Fieldwork Mail']);
    expect(stops(bar)).toEqual(['Orchard Notes']);
  });

  it('opens what is chosen, and never a folder', async () => {
    const bar = await render();
    button(bar, 'Tide times').click();
    button(bar, 'Reading').click();
    await bar.fixture.whenStable();
    expect(bar.opened).toEqual(['https://tides.example/za/hout-bay']);
  });

  it('lists a folder inside a folder in its place, named with the folders it came through', async () => {
    const bar = await render();
    expect(await openMenu(bar, 'Reading')).toEqual(['Signals guide', 'Later / Lighthouse walks']);
    menuItems()[1]?.click();
    await bar.fixture.whenStable();
    expect(bar.opened).toEqual(['https://walks.example/']);
  });

  it('says a folder with nothing in it is empty', async () => {
    const bar = await render([...ITEMS, { id: 'e', title: 'Empty', children: [] }]);
    expect(await openMenu(bar, 'Empty')).toEqual(['(empty folder)']);
    expect(menuItems()[0]?.hasAttribute('disabled')).toBe(true);
  });

  it('keeps every item while nothing is laid out to measure', async () => {
    // No provider of its own: the default reads bounding boxes, and jsdom's are empty.
    const bar = await render();
    expect(titles(bar)).toEqual(['Orchard Notes', 'Tide times', 'Reading', 'Fieldwork Mail']);
  });

  describe('its ruler', () => {
    function ruler(bar: Rendered): HTMLElement {
      const found = host(bar).querySelector<HTMLElement>('.ori-bookmark-bar__ruler');
      if (!found) {
        throw new Error('The bar has no ruler');
      }
      return found;
    }

    it('holds every item and the folder for the rest', async () => {
      const bar = await render();
      const items = [...ruler(bar).querySelectorAll('button')].map((each) => each.textContent.trim());
      expect(items).toEqual(['Orchard Notes', 'Tide times', 'Reading', 'Fieldwork Mail', 'All bookmarks']);
    });

    it('is kept from the keyboard and from assistive technology', async () => {
      const bar = await render();
      expect(ruler(bar).hasAttribute('inert')).toBe(true);
      expect(ruler(bar).querySelector('[role="toolbar"], [aria-haspopup], [tabindex="0"]')).toBeNull();
    });

    it('loads no site’s icon', async () => {
      const bar = await render();
      expect(button(bar, 'Orchard Notes').querySelector('img')?.getAttribute('src')).toBe(NOTES_ICON);
      const icons = [...ruler(bar).querySelectorAll('img')].map((img) => img.getAttribute('src'));
      expect(icons.length).toBeGreaterThan(0);
      expect(icons.every((src) => src === ORI_FAVICON_FALLBACK)).toBe(true);
    });
  });

  describe('with room for some of the bookmarks', () => {
    let width = 300;

    beforeEach(() => {
      width = 300;
      TestBed.configureTestingModule({ providers: [drawn(() => width)] });
    });

    it('draws the bookmarks that fit, then one folder, "All bookmarks", with the rest', async () => {
      const bar = await render();
      expect(titles(bar)).toEqual(['Orchard Notes', 'All bookmarks']);
      expect(button(bar, 'All bookmarks').getAttribute('aria-haspopup')).toBe('menu');
      expect(await openMenu(bar, 'All bookmarks')).toEqual([
        'Tide times',
        'Reading / Signals guide',
        'Reading / Later / Lighthouse walks',
        'Fieldwork Mail',
      ]);
      menuItems()[3]?.click();
      await bar.fixture.whenStable();
      expect(bar.opened).toEqual(['https://mail.example/inbox']);
    });

    it('draws only the folder when no bookmark fits beside it', async () => {
      width = 200;
      const bar = await render();
      expect(titles(bar)).toEqual(['All bookmarks']);
    });

    it('has no such folder when every bookmark fits', async () => {
      width = 1000;
      const bar = await render();
      expect(titles(bar)).toEqual(['Orchard Notes', 'Tide times', 'Reading', 'Fieldwork Mail']);
    });

    it('measures again when its size changes', async () => {
      const sizeChanges: (() => void)[] = [];
      vi.stubGlobal('ResizeObserver', function ResizeObserver(callback: () => void) {
        sizeChanges.push(callback);
        return { observe: () => undefined, unobserve: () => undefined, disconnect: () => undefined };
      });
      try {
        width = 1000;
        const bar = await render();
        expect(titles(bar)).toEqual(['Orchard Notes', 'Tide times', 'Reading', 'Fieldwork Mail']);
        // The window gets narrower: only the observer hears of it.
        width = 300;
        sizeChanges.forEach((changed) => changed());
        await bar.fixture.whenStable();
        expect(titles(bar)).toEqual(['Orchard Notes', 'All bookmarks']);
      } finally {
        vi.unstubAllGlobals();
      }
    });

    it('names the folder for the rest as it is told', async () => {
      TestBed.configureTestingModule({ providers: [drawn(() => width, 'Alle Lesezeichen')] });
      const bar = await render();
      bar.fixture.componentRef.setInput('overflowLabel', 'Alle Lesezeichen');
      await bar.fixture.whenStable();
      expect(titles(bar)).toEqual(['Orchard Notes', 'Alle Lesezeichen']);
    });

    it('moves focus to the folder when the focused bookmark goes into it', async () => {
      width = 1000;
      const bar = await render();
      button(bar, 'Fieldwork Mail').focus();
      // The window gets narrower, and the bookmarks come again.
      width = 300;
      await bar.give();
      expect(titles(bar)).toEqual(['Orchard Notes', 'All bookmarks']);
      expect(document.activeElement).toBe(button(bar, 'All bookmarks'));
      expect(stops(bar)).toEqual(['All bookmarks']);
    });

    it('leaves focus on a bookmark that stays on the bar', async () => {
      width = 1000;
      const bar = await render();
      button(bar, 'Orchard Notes').focus();
      width = 300;
      await bar.give();
      expect(document.activeElement).toBe(button(bar, 'Orchard Notes'));
    });

    it('leaves focus alone when it is not on the bar', async () => {
      width = 1000;
      const bar = await render();
      width = 300;
      await bar.give();
      expect(titles(bar)).toEqual(['Orchard Notes', 'All bookmarks']);
      expect(document.activeElement).toBe(document.body);
    });

    it('moves focus to the last bookmark when the folder it was on goes', async () => {
      const bar = await render();
      button(bar, 'All bookmarks').focus();
      // The window gets wider: every bookmark fits, and the folder is no longer needed.
      width = 1000;
      await bar.give();
      expect(titles(bar)).toEqual(['Orchard Notes', 'Tide times', 'Reading', 'Fieldwork Mail']);
      expect(document.activeElement).toBe(button(bar, 'Fieldwork Mail'));
      expect(stops(bar)).toEqual(['Fieldwork Mail']);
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
        const bar = await render();
        button(bar, 'Fieldwork Mail').focus();
        await bar.fixture.whenStable();
        expect(stops(bar)).toEqual(['Fieldwork Mail']);
        address.focus();
        width = 300;
        await bar.give();
        expect(titles(bar)).toEqual(['Orchard Notes', 'All bookmarks']);
        expect(stops(bar)).toEqual(['Orchard Notes']);
        expect(document.activeElement).toBe(address);
      });

      it('keeps one Tab stop when the bookmark it was on is removed', async () => {
        width = 1000;
        const bar = await render();
        button(bar, 'Tide times').focus();
        await bar.fixture.whenStable();
        address.focus();
        await bar.give(ITEMS.filter((item) => item.id !== 'b'));
        expect(titles(bar)).toEqual(['Orchard Notes', 'Reading', 'Fieldwork Mail']);
        expect(stops(bar)).toEqual(['Orchard Notes']);
        expect(document.activeElement).toBe(address);
      });

      it('leaves the Tab stop where it is when that bookmark stays', async () => {
        width = 1000;
        const bar = await render();
        button(bar, 'Orchard Notes').focus();
        await bar.fixture.whenStable();
        button(bar, 'Tide times').focus();
        await bar.fixture.whenStable();
        address.focus();
        width = 399;
        await bar.give();
        expect(titles(bar)).toEqual(['Orchard Notes', 'Tide times', 'All bookmarks']);
        expect(stops(bar)).toEqual(['Tide times']);
      });
    });
  });
});
