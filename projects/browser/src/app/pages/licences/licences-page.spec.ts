import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { InvokeChannel, LicenceList, TabState } from '@oriel/contract';
import { mockBridge } from '../../../testing/mock';
import { MOCK_CREDITS_URL, MOCK_LICENCES, mockLicenceText } from '../../mock/mock-licences';
import { BrowserState } from '../../state/browser-state';
import { Notifier } from '../../state/notifier';
import { LicencesPage } from './licences-page';

type Page = ComponentFixture<LicencesPage>;

/** The bridge answers a moment later, as IPC does: lets the answer arrive, then lets the page draw it. */
async function settled(fixture: Page): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve));
  await fixture.whenStable();
}

function tabById(id: string): TabState {
  const tab = mockBridge()
    .slice('tabs')
    .tabs.find((each) => each.id === id);
  if (!tab) {
    throw new Error(`The mock has no tab ${id}`);
  }
  return tab;
}

/** The page in tab `mock-1`, the active one, or in the tab given. */
async function render(tabId = 'mock-1'): Promise<Page> {
  await TestBed.inject(BrowserState).load();
  const fixture = TestBed.createComponent(LicencesPage);
  fixture.componentRef.setInput('tab', tabById(tabId));
  await settled(fixture);
  return fixture;
}

/**
 * The page in tab `mock-1` while the list has not come: drawn without waiting for the app to be stable, which it
 * is not while a request of the page's is under way.
 */
async function renderWaiting(): Promise<Page> {
  await TestBed.inject(BrowserState).load();
  const fixture = TestBed.createComponent(LicencesPage);
  fixture.componentRef.setInput('tab', tabById('mock-1'));
  fixture.detectChanges();
  await new Promise((resolve) => setTimeout(resolve));
  fixture.detectChanges();
  return fixture;
}

const host = (fixture: Page): HTMLElement => fixture.nativeElement as HTMLElement;
const words = (element: Element | null | undefined): string =>
  element?.textContent?.replace(/\s+/g, ' ').trim() ?? '';

/** The page's own status line: what it says in place of the list. */
const message = (fixture: Page): string =>
  words(host(fixture).querySelector('.licences__message[role="status"]'));

const headings = (fixture: Page): string[] =>
  [...host(fixture).querySelectorAll('h2')].map((each) => words(each));

/** A part's button, found by the part's name. */
function part(fixture: Page, name: string): HTMLButtonElement {
  const found = [...host(fixture).querySelectorAll<HTMLButtonElement>('h3 > button')].find(
    (each) => words(each.querySelector('.licences__name')) === name,
  );
  if (!found) {
    throw new Error(`No part named "${name}"`);
  }
  return found;
}

/** The region a part's button opens. */
function panelOf(button: HTMLButtonElement): HTMLElement {
  const panel = document.getElementById(button.getAttribute('aria-controls') ?? '');
  if (!panel) {
    throw new Error('The part opens no region');
  }
  return panel;
}

function button(fixture: Page, name: string): HTMLButtonElement | undefined {
  return [...host(fixture).querySelectorAll('button')].find((each) => words(each) === name);
}

/** Clicks a button as a pointer does: the button takes focus first. jsdom's `click()` leaves focus where it was. */
function pressButton(fixture: Page, name: string): void {
  const found = button(fixture, name);
  found?.focus();
  found?.click();
}

async function open(fixture: Page, name: string): Promise<HTMLElement> {
  const trigger = part(fixture, name);
  trigger.click();
  await settled(fixture);
  return panelOf(trigger);
}

const textCalls = (): unknown[] =>
  mockBridge()
    .calls.filter((call) => call.channel === 'licences:text')
    .map((call) => call.arg);

/**
 * Makes the main process answer one kind of request as the test says, until the returned spy is restored: with a
 * refusal, a value of its own, or never.
 */
function answer(channel: InvokeChannel, reply: () => Promise<never>) {
  const bridge = mockBridge();
  const real = bridge.invoke.bind(bridge);
  return vi
    .spyOn(bridge, 'invoke')
    .mockImplementation((asked, ...arg) => (asked === channel ? reply() : real(asked, ...arg)));
}

const refuse = (channel: InvokeChannel) =>
  answer(channel, () => Promise.reject(new Error('It did not work')));
const answerWith = (channel: InvokeChannel, value: unknown) =>
  answer(channel, () => Promise.resolve(value as never));
const neverAnswer = (channel: InvokeChannel) => answer(channel, () => new Promise<never>(() => {}));

describe('LicencesPage', () => {
  describe('the list', () => {
    it('has one title, says what the page is, and heads each group of the list', async () => {
      const fixture = await render();

      expect([...host(fixture).querySelectorAll('h1')].map((each) => words(each))).toEqual([
        'Licences',
      ]);
      expect(words(host(fixture).querySelector('.page-lead'))).toBe(
        'Oriel is built on the work of many people. Each part below comes under a licence of its own: open a part to read its licence in full.',
      );
      expect(headings(fixture)).toEqual([
        'Oriel',
        'Electron and Chromium',
        'The window’s interface',
        'Fonts and icons',
        'The language model’s engine',
        'The language model',
        'Translation',
      ]);
      expect(message(fixture)).toBe('');
    });

    it('names each part with its version and its licence, in the order of the list', async () => {
      const fixture = await render();

      const rows = [...host(fixture).querySelectorAll('h3 > button')].map((each) => [
        words(each.querySelector('.licences__name')),
        words(each.querySelector('.licences__detail')),
      ]);
      expect(rows).toEqual(
        MOCK_LICENCES.groups.flatMap((group) =>
          group.entries.map((entry) => [
            entry.name,
            entry.version ? `${entry.version}, ${entry.licence}` : entry.licence,
          ]),
        ),
      );
      expect(rows).toContainEqual(['Google Sans Code', 'OFL-1.1']);
    });

    it('waits for its tab to be shown before it asks for the list, and asks once', async () => {
      const bridge = mockBridge();
      const id = await bridge.invoke('tab:new', { url: 'oriel://licences/', background: true });
      const fixture = await render(id);
      expect(bridge.calls.some((call) => call.channel === 'licences:list')).toBe(false);

      await bridge.invoke('tab:activate', { id });
      await settled(fixture);
      await bridge.invoke('tab:activate', { id: 'mock-1' });
      await bridge.invoke('tab:activate', { id });
      await settled(fixture);

      expect(bridge.calls.filter((call) => call.channel === 'licences:list')).toHaveLength(1);
      expect(headings(fixture)).toContain('Oriel');
    });

    it('says that the list is on its way', async () => {
      neverAnswer('licences:list');
      const fixture = await renderWaiting();

      expect(message(fixture)).toBe('Loading licences…');
      expect(headings(fixture)).toEqual([]);
    });

    it('says so when the list cannot be loaded, and loads it again when asked', async () => {
      const failing = refuse('licences:list');
      const fixture = await render();

      expect(message(fixture)).toBe('The list of licences could not be loaded.');
      expect(headings(fixture)).toEqual([]);

      failing.mockRestore();
      pressButton(fixture, 'Try again');
      await settled(fixture);

      // The button has gone with the problem; focus waits on the title, right above the list.
      expect(document.activeElement).toBe(host(fixture).querySelector('h1'));
      expect(headings(fixture)).toContain('Oriel');
      expect(message(fixture)).toBe('');
      expect(button(fixture, 'Try again')).toBeUndefined();
    });

    it('says so when this copy of Oriel has no list', async () => {
      const none: LicenceList = { groups: [], credits: false };
      answerWith('licences:list', none);
      const fixture = await render();

      expect(message(fixture)).toBe('This copy of Oriel came without its list of licences.');
      expect(headings(fixture)).toEqual([]);
      expect(button(fixture, 'Try again')).toBeUndefined();
    });
  });

  describe('a part', () => {
    it('makes no text for a part that is not open', async () => {
      const fixture = await render();

      const triggers = [...host(fixture).querySelectorAll<HTMLButtonElement>('h3 > button')];
      expect(triggers.every((each) => each.getAttribute('aria-expanded') === 'false')).toBe(true);
      expect(triggers.every((each) => panelOf(each).childElementCount === 0)).toBe(true);
      expect(textCalls()).toEqual([]);
    });

    it('asks for its text when it first opens, and keeps it', async () => {
      const fixture = await render();

      const panel = await open(fixture, '@angular/core');
      expect(part(fixture, '@angular/core').getAttribute('aria-expanded')).toBe('true');
      expect(panel.getAttribute('aria-labelledby')).toBe(part(fixture, '@angular/core').id);
      expect(panel.querySelector('.licences__text')?.textContent).toBe(mockLicenceText('ui-1'));
      expect(textCalls()).toEqual([{ id: 'ui-1' }]);

      part(fixture, '@angular/core').click();
      await settled(fixture);
      expect(panel.querySelector('.licences__text')).toBeNull();
      await open(fixture, '@angular/core');

      expect(panel.querySelector('.licences__text')?.textContent).toBe(mockLicenceText('ui-1'));
      expect(textCalls()).toEqual([{ id: 'ui-1' }]);
    });

    it('shows a text as plain text, never as markup', async () => {
      answerWith('licences:text', 'MIT\n\n<b onclick="alert(1)">Not bold</b>');
      const fixture = await render();

      const panel = await open(fixture, 'Oriel');

      expect(panel.querySelector('b')).toBeNull();
      expect(panel.querySelector('.licences__text')?.textContent).toBe(
        'MIT\n\n<b onclick="alert(1)">Not bold</b>',
      );
    });

    it('stays open while another part opens', async () => {
      const fixture = await render();

      await open(fixture, 'llama.cpp');
      await open(fixture, 'node-llama-cpp');

      expect(part(fixture, 'llama.cpp').getAttribute('aria-expanded')).toBe('true');
      expect(part(fixture, 'node-llama-cpp').getAttribute('aria-expanded')).toBe('true');
      expect(textCalls()).toEqual([{ id: 'engine-1' }, { id: 'engine-2' }]);
    });

    it('says that its text is on its way', async () => {
      neverAnswer('licences:text');
      const fixture = await render();

      const panel = await open(fixture, 'rxjs');

      expect(words(panel.querySelector('[role="status"]'))).toBe('Loading the licence…');
      expect(panel.querySelector('.licences__text')).toBeNull();
    });

    it('says so when its text cannot be loaded, and loads it again when asked', async () => {
      const failing = refuse('licences:text');
      const fixture = await render();
      const panel = await open(fixture, 'rxjs');

      expect(words(panel.querySelector('[role="status"]'))).toBe(
        'The licence could not be loaded.',
      );
      expect(panel.querySelector('.licences__text')).toBeNull();

      failing.mockRestore();
      pressButton(fixture, 'Try again');
      await settled(fixture);

      // The button has gone with the problem; focus waits on the part's own button, right above its text.
      expect(document.activeElement).toBe(part(fixture, 'rxjs'));
      expect(panel.querySelector('.licences__text')?.textContent).toBe(mockLicenceText('ui-2'));
      expect(words(panel.querySelector('[role="status"]'))).toBe('');
      expect(button(fixture, 'Try again')).toBeUndefined();
    });

    it('says so when the main process has no text for it', async () => {
      answerWith('licences:text', null);
      const fixture = await render();

      const panel = await open(fixture, 'Electron');

      expect(words(panel.querySelector('[role="status"]'))).toBe(
        'Oriel has no text for this licence.',
      );
      expect(panel.querySelector('.licences__text')).toBeNull();
      expect(button(fixture, 'Try again')).toBeUndefined();
    });

    it('puts every part in the tab order, and the arrow keys move between the parts of a group', async () => {
      const fixture = await render();
      const first = part(fixture, 'llama.cpp');
      const second = part(fixture, 'node-llama-cpp');

      // As the APG's accordion has it: each header is in the page's Tab sequence.
      expect([first, second, part(fixture, 'rc')].map((each) => each.tabIndex)).toEqual([0, 0, 0]);
      first.focus();
      first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      await settled(fixture);

      expect(document.activeElement).toBe(second);
    });
  });

  describe('Chromium’s credits', () => {
    it('are offered with Electron, and open in a new tab right after the page', async () => {
      const fixture = await render();
      const platform = [...host(fixture).querySelectorAll('section')].find(
        (each) => words(each.querySelector('h2')) === 'Electron and Chromium',
      );
      const offer = button(fixture, 'Open Chromium’s credits');

      expect(offer && platform?.contains(offer)).toBe(true);
      expect(words(platform?.querySelector('.licences__credits'))).toBe(
        'Electron is built from Chromium, Node.js and hundreds of other projects, each under its own licence. Chromium’s credits name them all, and open in a new tab.',
      );

      offer?.click();
      await settled(fixture);

      const bridge = mockBridge();
      expect(bridge.calls.filter((call) => call.channel === 'licences:credits')).toEqual([
        { channel: 'licences:credits', arg: undefined },
      ]);
      const { tabs, activeId } = bridge.slice('tabs');
      expect(tabs[1]).toMatchObject({ url: MOCK_CREDITS_URL, title: 'Credits' });
      expect(activeId).toBe(tabs[1]?.id);
      expect(TestBed.inject(Notifier).current()).toBeNull();
    });

    it('are not offered when this copy of Oriel has none', async () => {
      answerWith('licences:list', { ...MOCK_LICENCES, credits: false });
      const fixture = await render();

      expect(headings(fixture)).toContain('Electron and Chromium');
      expect(button(fixture, 'Open Chromium’s credits')).toBeUndefined();
      expect(host(fixture).querySelector('.licences__credits')).toBeNull();
    });

    it('say so when they cannot be opened', async () => {
      const notifier = TestBed.inject(Notifier);
      const declined = answerWith('licences:credits', false);
      const fixture = await render();

      button(fixture, 'Open Chromium’s credits')?.click();
      await settled(fixture);
      expect(notifier.current()?.message).toBe('Chromium’s credits could not be opened.');

      notifier.dismiss();
      declined.mockRestore();
      refuse('licences:credits');
      button(fixture, 'Open Chromium’s credits')?.click();
      await settled(fixture);
      expect(notifier.current()?.message).toBe('Chromium’s credits could not be opened.');
      expect(mockBridge().slice('tabs').tabs).toHaveLength(1);
    });
  });
});
