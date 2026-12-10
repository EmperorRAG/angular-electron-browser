import { LiveAnnouncer } from '@angular/cdk/a11y';
import { TestBed } from '@angular/core/testing';
import {
  commandSpec,
  type ControlState,
  NO_CONTROL,
  NO_PICTURES,
  NO_TRANSLATION,
  type TabPictures,
  type TranslationPhase,
} from '@oriel/contract';
import { mockBridge } from '../../../../testing/mock';
import {
  action,
  callsTo,
  NO_ANIMATIONS,
  overlay,
  patchTab,
  pressEscape,
  renderActions,
  settle,
  showWebPage,
} from '../spec-helpers';

/** The menu's items, in order. */
const items = (): HTMLElement[] => [
  ...document.querySelectorAll<HTMLElement>('.cdk-overlay-container [role="menuitem"]'),
];

/** An item's name: its label, or the words it shows (the shortcut beside them is hidden from it). */
const nameOf = (item: HTMLElement): string | undefined =>
  item.getAttribute('aria-label') ??
  item.querySelector('.mat-mdc-menu-item-text > span')?.textContent?.trim();

function item(name: string): HTMLElement {
  const found = items().find((each) => nameOf(each) === name);
  if (!found) {
    throw new Error(`The menu has no item "${name}". It has: ${items().map(nameOf).join(', ')}`);
  }
  return found;
}

/** The text of the elements an `aria-labelledby` names, as a screen reader joins them. */
function labelOf(element: Element | null): string {
  return (element?.getAttribute('aria-labelledby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent?.trim())
    .join(' ');
}

describe('OrielMenu', () => {
  let said: string[];

  beforeEach(() => {
    said = [];
    TestBed.configureTestingModule({
      providers: [
        NO_ANIMATIONS,
        {
          provide: LiveAnnouncer,
          useValue: {
            announce: (message: string) => {
              said.push(message);
              return Promise.resolve();
            },
          },
        },
      ],
    });
  });

  async function openMenu() {
    const fixture = await renderActions();
    await showWebPage(fixture);
    const trigger = action(fixture, 'Oriel menu');
    trigger.focus();
    trigger.click();
    await settle(fixture);
    return { fixture, trigger };
  }

  it('is a menu button, last in the toolbar, that announces its shortcut', async () => {
    const fixture = await renderActions();
    const trigger = action(fixture, 'Oriel menu');

    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-keyshortcuts')).toBe('Alt+F');
    expect(trigger.querySelector('mat-icon')?.getAttribute('data-mat-icon-name')).toBe('more_vert');
  });

  it('lists every command in groups, each item showing its shortcut and announcing it', async () => {
    const { trigger } = await openMenu();

    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(overlay('[role="menu"]')?.getAttribute('aria-label')).toBe('Oriel menu');
    expect(items().map(nameOf)).toEqual([
      'New tab',
      'New window',
      'New private window',
      'Reopen closed tab',
      'History',
      'Downloads',
      'Bookmarks',
      'Zoom out',
      'Zoom in',
      'Full screen',
      'Print',
      'Find in page',
      'Translate page…',
      'Show original',
      'Clear browsing data',
      'Extensions',
      'Settings',
    ]);
    expect(document.querySelectorAll('.cdk-overlay-container mat-divider')).toHaveLength(4);

    const newTab = item('New tab');
    expect(newTab.getAttribute('aria-keyshortcuts')).toBe('Control+T');
    const hint = newTab.querySelector('kbd.ori-menu-shortcut');
    expect(hint?.textContent?.trim()).toBe('Ctrl+T');
    expect(hint?.getAttribute('aria-hidden')).toBe('true');
    expect(item('Settings').querySelector('kbd')?.textContent?.trim()).toBe('Ctrl+,');
    // The two rows of translation and the Extensions page have no shortcut: they neither announce nor show one.
    const keyless = ['Translate page…', 'Show original', 'Extensions'];
    for (const each of items()) {
      const name = nameOf(each) ?? '';
      if (keyless.includes(name)) {
        expect(each.getAttribute('aria-keyshortcuts'), name).toBeNull();
        expect(each.querySelector('kbd'), name).toBeNull();
      } else {
        expect(each.getAttribute('aria-keyshortcuts'), name).toBeTruthy();
      }
    }
  });

  it('runs the chosen command, closes and gives focus back to its button', async () => {
    const { fixture, trigger } = await openMenu();

    item('New window').click();
    await settle(fixture);

    expect(callsTo('command:run')).toEqual([{ id: 'window.new' }]);
    expect(overlay('[role="menu"]')).toBeNull();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });

  it('keeps what cannot be done here in the menu, disabled, and does nothing when it is chosen', async () => {
    const fixture = await renderActions();
    action(fixture, 'Oriel menu').click();
    await settle(fixture);

    // The new tab page: nothing to print, search or translate, and no tab was closed yet.
    for (const name of [
      'Reopen closed tab',
      'Print',
      'Find in page',
      'Translate page…',
      'Show original',
    ]) {
      expect(item(name).getAttribute('aria-disabled'), name).toBe('true');
    }
    expect(item('New tab').getAttribute('aria-disabled')).not.toBe('true');
    item('Print').click();
    await settle(fixture);
    expect(callsTo('command:run')).toEqual([]);
    pressEscape();
    await settle(fixture);

    await showWebPage(fixture);
    const bridge = mockBridge();
    bridge.set('tabs', { ...bridge.slice('tabs'), canReopenClosed: true });
    await settle(fixture);
    action(fixture, 'Oriel menu').click();
    await settle(fixture);
    for (const name of ['Reopen closed tab', 'Print', 'Find in page', 'Translate page…']) {
      expect(item(name).getAttribute('aria-disabled'), name).not.toBe('true');
    }
    item('Find in page').click();
    await settle(fixture);
    expect(callsTo('command:run')).toEqual([{ id: 'find.open' }]);
  });

  it('enables "Show original" only while a translation is written or being written', async () => {
    const fixture = await renderActions();
    await showWebPage(fixture);
    const phases: readonly [TranslationPhase, boolean][] = [
      ['none', false],
      ['offered', false],
      ['fetching', false],
      ['working', true],
      ['translated', true],
      ['failed', false],
    ];
    for (const [phase, enabled] of phases) {
      await patchTab(fixture, {
        translation: { ...NO_TRANSLATION, phase, from: phase === 'none' ? null : 'de' },
      });
      action(fixture, 'Oriel menu').click();
      await settle(fixture);
      expect(item('Show original').getAttribute('aria-disabled') === 'true', phase).toBe(!enabled);
      // "Translate page…" opens the popup on any web page.
      expect(item('Translate page…').getAttribute('aria-disabled'), phase).not.toBe('true');
      pressEscape();
      await settle(fixture);
    }
  });

  it('enables "Show original" too while pictures are read, and after, where they show lines', async () => {
    const fixture = await renderActions();
    await showWebPage(fixture);
    const states: readonly [Partial<TabPictures>, boolean][] = [
      [{ phase: 'none' }, false],
      [{ phase: 'fetching', from: 'ja' }, false],
      [{ phase: 'working', from: 'ja', total: 3 }, true],
      [{ phase: 'done', from: 'ja', done: 3, total: 3, lines: 7 }, true],
      [{ phase: 'done', from: 'ja', done: 3, total: 3, lines: 0 }, false],
      [{ phase: 'failed', from: 'ja', problem: 'reader' }, false],
    ];
    for (const [pictures, enabled] of states) {
      await patchTab(fixture, { pictures: { ...NO_PICTURES, ...pictures } });
      action(fixture, 'Oriel menu').click();
      await settle(fixture);
      expect(
        item('Show original').getAttribute('aria-disabled') === 'true',
        JSON.stringify(pictures),
      ).toBe(!enabled);
      pressEscape();
      await settle(fixture);
    }
  });

  it('runs "Show original" in the main process, and "Translate page…" as every command is run', async () => {
    const fixture = await renderActions();
    await showWebPage(fixture);
    await patchTab(fixture, {
      translation: { ...NO_TRANSLATION, phase: 'translated', from: 'de' },
    });
    action(fixture, 'Oriel menu').click();
    await settle(fixture);
    item('Show original').click();
    await settle(fixture);
    action(fixture, 'Oriel menu').click();
    await settle(fixture);
    item('Translate page…').click();
    await settle(fixture);
    expect(callsTo('command:run')).toEqual([{ id: 'page.showOriginal' }, { id: 'page.translate' }]);
  });

  it('steps the zoom without closing, and says the new percentage', async () => {
    const { fixture } = await openMenu();
    const row = overlay('[role="group"]');
    expect(labelOf(row)).toBe('Zoom 100%');
    expect(item('Zoom out').getAttribute('aria-keyshortcuts')).toBe('Control+-');
    expect(item('Zoom in').getAttribute('aria-keyshortcuts')).toBe('Control+=');
    expect(item('Full screen').getAttribute('aria-keyshortcuts')).toBe('F11');

    item('Zoom in').click();
    await settle(fixture);
    item('Zoom in').click();
    await settle(fixture);
    item('Zoom out').click();
    await settle(fixture);

    expect(callsTo('command:run')).toEqual([
      { id: 'zoom.in' },
      { id: 'zoom.in' },
      { id: 'zoom.out' },
    ]);
    expect(overlay('[role="menu"]')).not.toBeNull();
    expect(labelOf(overlay('[role="group"]'))).toBe('Zoom 110%');
    expect(said).toEqual(['Zoom 110%', 'Zoom 120%', 'Zoom 110%']);
  });

  it('has each item of the zoom row read out once: a tooltip says the name and no more', async () => {
    await openMenu();

    // An item announces its shortcut itself. A tooltip with other words than the name would be its description
    // too, and the name and the shortcut would be heard a second time.
    for (const name of ['Zoom out', 'Zoom in', 'Full screen']) {
      expect(item(name).getAttribute('aria-describedby'), name).toBeNull();
    }

    // The minus and the plus are signs, so a tooltip says in words what they do.
    const tooltip = (): string | undefined =>
      document.querySelector('mat-tooltip-component')?.textContent?.trim();
    for (const name of ['Zoom out', 'Zoom in']) {
      item(name).dispatchEvent(new MouseEvent('mouseenter'));
      await expect.poll(tooltip, { message: name }).toBe(name);
      item(name).dispatchEvent(new MouseEvent('mouseleave'));
      await expect.poll(tooltip, { message: name }).toBeUndefined();
    }
  });

  it('goes full screen and closes', async () => {
    const { fixture } = await openMenu();

    item('Full screen').click();
    await settle(fixture);

    expect(callsTo('command:run')).toEqual([{ id: 'view.fullscreen' }]);
    expect(overlay('[role="menu"]')).toBeNull();
  });

  it('opens with focus on its first item for the menu.open command, and closes back onto its button', async () => {
    const fixture = await renderActions();

    mockBridge().emit('command', { id: 'menu.open', from: 'page' });
    await settle(fixture);

    expect(overlay('[role="menu"]')).not.toBeNull();
    expect(document.activeElement).toBe(item('New tab'));

    pressEscape();
    await settle(fixture);
    expect(overlay('[role="menu"]')).toBeNull();
    expect(document.activeElement).toBe(action(fixture, 'Oriel menu'));
  });

  it('opens the Extensions page, between "Clear browsing data" and Settings', async () => {
    const { fixture } = await openMenu();
    const names = items().map(nameOf);
    expect(names.indexOf('Extensions')).toBe(names.indexOf('Clear browsing data') + 1);
    expect(names.indexOf('Settings')).toBe(names.indexOf('Extensions') + 1);
    expect(item('Extensions').querySelector('mat-icon')?.getAttribute('data-mat-icon-name')).toBe(
      'extension',
    );

    item('Extensions').click();
    await settle(fixture);
    expect(callsTo('command:run')).toEqual([{ id: 'open.extensions' }]);
  });

  it('heads the menu with "Stop extensions\' control" only while something of the window is under control', async () => {
    const fixture = await renderActions();
    const bridge = mockBridge();
    const holder = { extensionId: 'claude', name: 'Claude' };
    const control = async (patch: Partial<ControlState>): Promise<void> => {
      bridge.set('window', { ...bridge.slice('window'), control: { ...NO_CONTROL, ...patch } });
      await settle(fixture);
    };
    const opened = async (): Promise<string[]> => {
      action(fixture, 'Oriel menu').click();
      await settle(fixture);
      const names = items().map((each) => nameOf(each) ?? '');
      pressEscape();
      await settle(fixture);
      return names;
    };
    const stop = commandSpec('control.stop').label;

    expect(await opened()).not.toContain(stop);
    // A stopped extension holds nothing: there is nothing to stop.
    await control({ stopped: [holder] });
    expect(await opened()).not.toContain(stop);

    await control({ window: holder });
    expect((await opened())[0]).toBe(stop);

    await control({ tabs: { 'mock-1': { holder, how: 'handed', acting: true } } });
    action(fixture, 'Oriel menu').click();
    await settle(fixture);
    const row = items()[0];
    expect(row && nameOf(row)).toBe(stop);
    expect(row?.querySelector('mat-icon')?.getAttribute('data-mat-icon-name')).toBe('close');
    expect(row?.getAttribute('aria-keyshortcuts')).toBe('Shift+Escape');
    expect(row?.querySelector('kbd.ori-menu-shortcut')?.getAttribute('aria-hidden')).toBe('true');
    expect(row?.getAttribute('aria-disabled')).not.toBe('true');
    // A group of its own: a divider follows it.
    expect(row?.nextElementSibling?.tagName).toBe('MAT-DIVIDER');

    row?.click();
    await settle(fixture);
    expect(callsTo('command:run')).toEqual([{ id: 'control.stop' }]);
    expect(overlay('[role="menu"]')).toBeNull();
  });
});
