import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { ExtensionItem, ExtensionsState, TabState } from '@oriel/contract';
import { mockBridge } from '../../../testing/mock';
import { MOCK_CLAUDE } from '../../mock/mock-bridge';
import { MOCK_PAGE_NOTES } from '../../mock/mock-extension-loading';
import { BrowserState } from '../../state/browser-state';
import { ExtensionsPage } from './extensions-page';

type Page = ComponentFixture<ExtensionsPage>;

/** Lets the mock answer, as IPC does a moment later, and the page draw what came. */
async function settled(fixture: Page): Promise<void> {
  for (let turn = 0; turn < 3; turn++) {
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
  }
}

function activeTab(): TabState {
  const { tabs, activeId } = mockBridge().slice('tabs');
  const tab = tabs.find((each) => each.id === activeId);
  if (!tab) {
    throw new Error('The mock has no active tab');
  }
  return tab;
}

/** The page in the mock's active tab, over the extensions given. */
async function render(extensions?: Partial<ExtensionsState>): Promise<Page> {
  const bridge = mockBridge();
  if (extensions) {
    bridge.set('extensions', { ...bridge.slice('extensions'), ...extensions });
  }
  await TestBed.inject(BrowserState).load();
  const fixture = TestBed.createComponent(ExtensionsPage);
  fixture.componentRef.setInput('tab', activeTab());
  await settled(fixture);
  return fixture;
}

const host = (fixture: Page): HTMLElement => fixture.nativeElement as HTMLElement;
const words = (element: Element | null | undefined): string =>
  element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

function button(fixture: Page, label: string): HTMLButtonElement | undefined {
  return [...host(fixture).querySelectorAll<HTMLButtonElement>('button:not([role])')].find(
    (each) => words(each) === label,
  );
}

/** Every control of the rows: the switches and the buttons. */
const controls = (fixture: Page): HTMLButtonElement[] => [
  ...host(fixture).querySelectorAll<HTMLButtonElement>('ori-extension-row button'),
];

const asked = () => mockBridge().calls.filter((call) => call.channel.startsWith('extensions:'));

function extension(id: string, patch: Partial<ExtensionItem> = {}): ExtensionItem {
  return { ...MOCK_CLAUDE, id, name: id, action: null, ...patch };
}

const LOCKED = {
  private:
    'This is a private window. Extensions are changed in another window, and none of them sees this one.',
  controlled:
    'An extension controls this window. Only you can change extensions: press Stop, or use another window.',
} as const;

describe('ExtensionsPage', () => {
  it('has one heading, the lead, and a section for each extension, in the slice’s order', async () => {
    const fixture = await render({
      items: [MOCK_CLAUDE, extension('reader'), extension('notes')],
    });

    const h1 = host(fixture).querySelectorAll('h1');
    expect(h1).toHaveLength(1);
    expect(words(h1[0])).toBe('Extensions');
    expect(words(host(fixture).querySelector('.page-lead'))).toBe(
      'Extensions add to what Oriel does. Each runs apart from your pages and does only what you let it.',
    );
    const sections = [...host(fixture).querySelectorAll('section')];
    expect(sections.map((section) => words(section.querySelector('h2')))).toEqual([
      'Claude',
      'reader',
      'notes',
    ]);
    for (const section of sections) {
      const name = section.querySelector('h2');
      expect(section.getAttribute('aria-labelledby')).toBe(name?.id);
      expect(name?.getAttribute('tabindex')).toBe('-1');
    }
    expect(host(fixture).querySelector('.extensions__locked')).toBeNull();
  });

  it('says where each came from, who made it, what it does and what it may do, in the manifest’s order', async () => {
    const fixture = await render({
      items: [
        extension('reader', {
          version: '2.3.4',
          author: 'Someone',
          description: 'Reads pages aloud.',
          permissions: ['endpoint', 'automation'],
        }),
      ],
    });
    const section = host(fixture).querySelector('section');

    expect(words(section?.querySelector('.extension__origin'))).toBe('Built into Oriel');
    expect(words(section?.querySelector('.extension__meta'))).toBe('Version 2.3.4, by Someone');
    expect(words(section?.querySelector('.extension__description'))).toBe('Reads pages aloud.');
    expect(words(section?.querySelector('.extension__may'))).toBe('It may:');
    expect([...(section?.querySelectorAll('ul > li') ?? [])].map((each) => words(each))).toEqual([
      'Talk with programs on this computer that you let connect',
      'Open tabs of its own, and see and control them and the tabs you hand it, asking first for each site',
    ]);
  });

  it('says that an extension without permissions may only show a button', async () => {
    const fixture = await render({
      items: [extension('plain', { permissions: [], switches: [] })],
    });

    expect(words(host(fixture).querySelector('.extension__may'))).toBe(
      'It may only show a button.',
    );
    expect(host(fixture).querySelector('ul')).toBeNull();
  });

  it('draws what an extension wrote as text, never as markup', async () => {
    const fixture = await render({
      items: [
        extension('markup', {
          name: '<b>x</b>',
          author: '<i>y</i>',
          version: '1.0.0',
          description: '<img src=x onerror=alert(1)>',
        }),
      ],
    });

    expect(words(host(fixture).querySelector('h2'))).toBe('<b>x</b>');
    expect(words(host(fixture).querySelector('.extension__meta'))).toBe(
      'Version 1.0.0, by <i>y</i>',
    );
    expect(words(host(fixture).querySelector('.extension__description'))).toBe(
      '<img src=x onerror=alert(1)>',
    );
    expect(host(fixture).querySelector('section b, section i, section img')).toBeNull();
  });

  describe('when a button goes away under the keyboard', () => {
    it('leaves focus on the extension’s name after "Start again"', async () => {
      const fixture = await render({
        items: [
          extension('other'),
          { ...MOCK_CLAUDE, enabled: true, status: { kind: 'broken', why: 'script' } },
        ],
      });
      const again = button(fixture, 'Start again');
      again?.focus();
      expect(document.activeElement).toBe(again);

      again?.click();
      await settled(fixture);

      expect(asked()).toEqual([{ channel: 'extensions:restart', arg: { id: 'claude' } }]);
      expect(button(fixture, 'Start again')).toBeUndefined();
      expect(words(document.activeElement)).toBe('Claude');
      expect(document.activeElement?.tagName).toBe('H2');
    });

    it('leaves focus on the extension’s name after "Forget them"', async () => {
      const fixture = await render({
        items: [{ ...MOCK_CLAUDE, enabled: true, status: { kind: 'idle' }, sites: 2 }],
      });
      const forget = button(fixture, 'Forget them');
      forget?.focus();

      forget?.click();
      await settled(fixture);

      expect(asked()).toEqual([{ channel: 'extensions:forget-sites', arg: { id: 'claude' } }]);
      expect(button(fixture, 'Forget them')).toBeUndefined();
      expect(document.activeElement?.tagName).toBe('H2');
      expect(words(document.activeElement)).toBe('Claude');
    });
  });

  describe.each(['private', 'controlled'] as const)('in a window that is %s', (locked) => {
    async function renderLocked(): Promise<Page> {
      if (locked === 'private') {
        const bridge = mockBridge();
        bridge.set('window', { ...bridge.slice('window'), private: true });
      }
      return render({
        items: [
          {
            ...MOCK_CLAUDE,
            enabled: true,
            status: { kind: 'stopped', deaths: 4 },
            sites: 2,
            switches: [
              { name: 'interface', on: true },
              { name: 'every-site', on: false },
            ],
          },
        ],
        locked,
      });
    }

    it('says why the window changes no extension', async () => {
      const fixture = await renderLocked();
      const line = host(fixture).querySelector('.extensions__locked');

      expect(words(line)).toBe(LOCKED[locked]);
      expect(line?.id).toBeTruthy();
    });

    it('keeps every control focusable and unavailable, described by why', async () => {
      const fixture = await renderLocked();
      const id = host(fixture).querySelector('.extensions__locked')?.id ?? '';
      const all = controls(fixture);
      // The three switches, "Start again" and "Forget them".
      expect(all).toHaveLength(5);

      for (const control of all) {
        expect(control.getAttribute('aria-disabled')).toBe('true');
        expect(control.disabled).toBe(false);
        expect(control.tabIndex).toBe(0);
        expect((control.getAttribute('aria-describedby') ?? '').split(' ')).toContain(id);
        control.focus();
        expect(document.activeElement).toBe(control);
      }
    });

    it('sends nothing at a press', async () => {
      const fixture = await renderLocked();
      const before = controls(fixture).map((control) => control.getAttribute('aria-checked'));

      for (const control of controls(fixture)) {
        control.click();
      }
      await settled(fixture);

      expect(asked()).toEqual([]);
      expect(controls(fixture).map((control) => control.getAttribute('aria-checked'))).toEqual(
        before,
      );
    });
  });

  describe('extensions loaded from a folder', () => {
    const notes = (patch: Partial<ExtensionItem> = {}): ExtensionItem => ({
      ...MOCK_PAGE_NOTES,
      ...patch,
    });
    const load = (fixture: Page) => button(fixture, 'Load from folder…');
    const removeOf = (fixture: Page, name: string) => button(fixture, `Remove ${name}`);
    const rowOf = (fixture: Page, id: string) =>
      host(fixture).querySelector(`ori-extension-row[data-ori-entry="${id}"]`);

    it('offers "Load from folder…" under the lead, before every row', async () => {
      const fixture = await render({ items: [MOCK_CLAUDE] });
      const pressed = load(fixture);
      expect(pressed).toBeDefined();
      const lead = host(fixture).querySelector('.page-lead');
      const row = host(fixture).querySelector('ori-extension-row');
      expect(lead?.compareDocumentPosition(pressed as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
      expect(row?.compareDocumentPosition(pressed as Node)).toBe(Node.DOCUMENT_POSITION_PRECEDING);
    });

    it('says where each came from, and draws Remove in a loaded one’s row alone', async () => {
      const fixture = await render({ items: [MOCK_CLAUDE, notes()] });
      expect(words(rowOf(fixture, 'claude')?.querySelector('.extension__origin'))).toBe(
        'Built into Oriel',
      );
      expect(words(rowOf(fixture, 'page-notes')?.querySelector('.extension__origin'))).toBe(
        'Loaded from a folder',
      );
      expect(rowOf(fixture, 'claude')?.querySelector('ori-remove-extension button')).toBeNull();
      expect(rowOf(fixture, 'page-notes')?.contains(removeOf(fixture, 'Page notes') ?? null)).toBe(
        true,
      );
      expect(words(rowOf(fixture, 'page-notes')?.querySelector('.extension__permissions'))).toBe(
        'Keep data of its own on this computer, 1 MB at most',
      );
    });

    it('words a damaged copy as the page does, with no "Start again"', async () => {
      const fixture = await render({
        items: [notes({ enabled: true, status: { kind: 'damaged' } })],
      });
      expect(words(rowOf(fixture, 'page-notes')?.querySelector('.extension__status'))).toBe(
        'Its files have changed since Oriel copied them. Load it again, or remove it.',
      );
      expect(button(fixture, 'Start again')).toBeUndefined();
    });

    it('moves focus to the new row’s name once main has loaded it', async () => {
      const fixture = await render({ items: [MOCK_CLAUDE] });
      mockBridge().answerLoad({ kind: 'loaded' });
      const pressed = load(fixture);
      pressed?.focus();

      pressed?.click();
      await settled(fixture);

      expect(asked()).toEqual([{ channel: 'extensions:load', arg: undefined }]);
      expect(document.activeElement?.tagName).toBe('H2');
      expect(words(document.activeElement)).toBe('Page notes');
    });

    it('leaves focus on the next row’s name once one is removed', async () => {
      const fixture = await render({
        items: [notes(), notes({ id: 'other', name: 'Other notes' })],
      });
      const remove = removeOf(fixture, 'Page notes');
      remove?.focus();

      remove?.click();
      await settled(fixture);

      expect(asked()).toEqual([{ channel: 'extensions:remove', arg: { id: 'page-notes' } }]);
      expect(rowOf(fixture, 'page-notes')).toBeNull();
      expect(document.activeElement?.tagName).toBe('H2');
      expect(words(document.activeElement)).toBe('Other notes');
    });

    it('leaves focus on "Load from folder…" once the last row is removed', async () => {
      const fixture = await render({ items: [notes()] });
      const remove = removeOf(fixture, 'Page notes');
      remove?.focus();

      remove?.click();
      await settled(fixture);

      expect(rowOf(fixture, 'page-notes')).toBeNull();
      expect(document.activeElement).toBe(load(fixture));
    });

    it.each(['private', 'controlled'] as const)(
      'in a window that is %s, keeps Load and Remove unavailable, described by why',
      async (locked) => {
        if (locked === 'private') {
          const bridge = mockBridge();
          bridge.set('window', { ...bridge.slice('window'), private: true });
        }
        const fixture = await render({ items: [notes()], locked });
        const id = host(fixture).querySelector('.extensions__locked')?.id ?? '';
        for (const control of [load(fixture), removeOf(fixture, 'Page notes')]) {
          expect(control?.getAttribute('aria-disabled')).toBe('true');
          expect((control?.getAttribute('aria-describedby') ?? '').split(' ')).toContain(id);
          control?.click();
        }
        await settled(fixture);
        expect(asked()).toEqual([]);
      },
    );
  });
});
