import { TestbedHarnessEnvironment } from '@angular/cdk/testing/testbed';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MatFormFieldHarness } from '@angular/material/form-field/testing';
import { MatSelectHarness } from '@angular/material/select/testing';
import {
  type AiModel,
  type AiState,
  DEFAULT_SETTINGS,
  type InvokeChannel,
  type Settings,
  type TabState,
} from '@oriel/contract';
import { leaveAsChromium } from '../../../testing/leaving-focus';
import { mockBridge } from '../../../testing/mock';
import { MOCK_MODEL, mockAi } from '../../mock/mock-bridge';
import { Confirm, type ConfirmRequest } from '../../shared/confirm';
import { BrowserState } from '../../state/browser-state';
import { Notifier } from '../../state/notifier';
import { SettingsPage } from './settings-page';

type Page = ComponentFixture<SettingsPage>;

/** Stands in for the confirm dialog: keeps what was asked and answers as the test says. */
class FakeConfirm {
  readonly asked: ConfirmRequest[] = [];
  answer = true;

  ask(request: ConfirmRequest): Promise<boolean> {
    this.asked.push(request);
    return Promise.resolve(this.answer);
  }
}

/** The bridge answers a moment later, as IPC does: lets the answer arrive, then lets the page draw it. */
async function settled(fixture: Page): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve));
  await fixture.whenStable();
}

function activeTab(): TabState {
  const { tabs, activeId } = mockBridge().slice('tabs');
  const tab = tabs.find((each) => each.id === activeId);
  if (!tab) {
    throw new Error('The mock has no active tab');
  }
  return tab;
}

async function render(inputs: { tab?: TabState; path?: string } = {}): Promise<Page> {
  await TestBed.inject(BrowserState).load();
  const fixture = TestBed.createComponent(SettingsPage);
  fixture.componentRef.setInput('tab', inputs.tab ?? activeTab());
  fixture.componentRef.setInput('path', inputs.path ?? '/');
  await settled(fixture);
  return fixture;
}

const host = (fixture: Page): HTMLElement => fixture.nativeElement as HTMLElement;

/** The text of the elements an ARIA attribute points at. */
function referenced(element: Element, attribute: 'aria-labelledby' | 'aria-describedby'): string {
  return (element.getAttribute(attribute) ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent?.trim() ?? '')
    .filter(Boolean)
    .join(' ');
}

function toggle(fixture: Page, name: string): HTMLButtonElement {
  const found = [
    ...host(fixture).querySelectorAll<HTMLButtonElement>('button[role="switch"]'),
  ].find((each) => referenced(each, 'aria-labelledby') === name);
  if (!found) {
    throw new Error(`No switch named "${name}"`);
  }
  return found;
}

function textField(fixture: Page, label: string): HTMLInputElement {
  const found = [...host(fixture).querySelectorAll('input')].find(
    (each) => each.labels?.[0]?.textContent?.trim() === label,
  );
  if (!found) {
    throw new Error(`No text field labelled "${label}"`);
  }
  return found;
}

function button(fixture: Page, name: string): HTMLButtonElement {
  const found = [...host(fixture).querySelectorAll('button')].find(
    (each) => each.textContent?.trim() === name,
  );
  if (!found) {
    throw new Error(`No button named "${name}"`);
  }
  return found;
}

/** The versions under About Oriel: the languages above have lists of their own. */
const versionList = (fixture: Page): HTMLElement | null | undefined =>
  heading(fixture, 'About Oriel').closest('section')?.querySelector('dl');

function heading(fixture: Page, text: string): HTMLElement {
  const found = [...host(fixture).querySelectorAll<HTMLElement>('h2')].find(
    (each) => each.textContent?.trim() === text,
  );
  if (!found) {
    throw new Error(`No section called "${text}"`);
  }
  return found;
}

function type(field: HTMLInputElement, text: string): void {
  field.focus();
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

function pressEnter(field: HTMLInputElement): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  field.dispatchEvent(event);
  return event;
}

function formField(fixture: Page, label: string): Promise<MatFormFieldHarness> {
  return TestbedHarnessEnvironment.loader(fixture).getHarness(
    MatFormFieldHarness.with({ floatingLabelText: label }),
  );
}

async function searchEngine(fixture: Page): Promise<MatSelectHarness> {
  const control = await (await formField(fixture, 'Search engine')).getControl(MatSelectHarness);
  if (!control) {
    throw new Error('The search engine is not a select');
  }
  return control;
}

/** What the page asked the main process to save, oldest first. */
const saves = (): unknown[] =>
  mockBridge()
    .calls.filter((call) => call.channel === 'settings:set')
    .map((call) => call.arg);

const publish = (changes: Partial<Settings>): void =>
  mockBridge().set('settings', { ...mockBridge().slice('settings'), ...changes });

/** A second model this computer is offered. */
const SMALL: AiModel = {
  ...MOCK_MODEL,
  id: 'gemma-4-e2b',
  name: 'Gemma 4 E2B',
  sizeBytes: 3_100_000_000,
};
/** A file the person added. */
const OWN: AiModel = {
  id: 'own-0000a1b2',
  name: 'tinyllama.gguf',
  publisher: '',
  licence: '',
  sizeBytes: 668_800_000,
  origin: 'added',
  source: null,
  note: null,
};

/** The `ai` slice of a computer offered two models, with a file of the person's own: Oriel picks the first. */
function severalModels(chosen: string | null = null): AiState {
  return {
    models: [
      { model: MOCK_MODEL, status: { kind: 'ready' } },
      { model: SMALL, status: { kind: 'absent' } },
      { model: OWN, status: { kind: 'ready' } },
    ],
    chosen,
    picked: MOCK_MODEL.id,
    active: chosen ?? MOCK_MODEL.id,
    canAdd: true,
  };
}

const radios = (fixture: Page): HTMLInputElement[] => [
  ...host(fixture).querySelectorAll<HTMLInputElement>('ori-on-device-ai input[type="radio"]'),
];
const radioName = (input: HTMLInputElement): string => input.labels?.[0]?.textContent?.trim() ?? '';
function radio(fixture: Page, name: string): HTMLInputElement {
  const found = radios(fixture).find((each) => radioName(each) === name);
  if (!found) {
    throw new Error(`No radio button "${name}"`);
  }
  return found;
}
/** The models' radio buttons that are checked, by name. */
const checked = (fixture: Page): string[] =>
  radios(fixture)
    .filter((each) => each.checked)
    .map(radioName);

/**
 * Makes the main process refuse one kind of request, as it does when something goes wrong on its side, until
 * the returned spy is restored.
 */
function refuse(channel: InvokeChannel) {
  const bridge = mockBridge();
  const answer = bridge.invoke.bind(bridge);
  return vi
    .spyOn(bridge, 'invoke')
    .mockImplementation((asked, ...arg) =>
      asked === channel ? Promise.reject(new Error('It did not work')) : answer(asked, ...arg),
    );
}

describe('SettingsPage', () => {
  let confirm: FakeConfirm;

  beforeEach(() => {
    confirm = new FakeConfirm();
    TestBed.configureTestingModule({ providers: [{ provide: Confirm, useValue: confirm }] });
    // jsdom does not lay anything out, so it has nothing to scroll.
    Element.prototype.scrollIntoView = vi.fn();
  });

  describe('what it shows', () => {
    it('has one title and its sections in order', async () => {
      const fixture = await render();

      const titles = [...host(fixture).querySelectorAll('h1')].map((each) => each.textContent);
      const sections = [...host(fixture).querySelectorAll('h2')].map((each) =>
        each.textContent?.trim(),
      );
      expect(titles).toEqual(['Settings']);
      expect(sections).toEqual([
        'On start-up',
        'Home',
        'Search',
        'Appearance',
        'Privacy',
        'On-device AI',
        'Translation',
        'Site permissions',
        'About Oriel',
        'Reset',
      ]);
    });

    it('shows the settings the main process holds', async () => {
      publish({
        homepage: 'https://start.example/',
        searchEngine: 'ecosia',
        restoreTabs: false,
        showHomeButton: true,
      });
      const fixture = await render();

      expect(textField(fixture, 'Home page').value).toBe('https://start.example/');
      expect(await (await searchEngine(fixture)).getValueText()).toBe('Ecosia');
      expect(toggle(fixture, 'Continue where you left off').getAttribute('aria-checked')).toBe(
        'false',
      );
      expect(toggle(fixture, 'Show the home button').getAttribute('aria-checked')).toBe('true');
      expect(toggle(fixture, 'Show the bookmarks bar').getAttribute('aria-checked')).toBe('true');
    });

    it('names every switch and says what it does', async () => {
      const fixture = await render();

      const cookies = toggle(fixture, 'Block third-party cookies');
      expect(referenced(cookies, 'aria-describedby')).toBe(
        'Oriel removes cookies from requests a page makes to other sites and ignores the cookies those sites send back. Some embedded content may stop working.',
      );
      const label = host(fixture).querySelector(`label[for="${cookies.id}"]:not(:empty)`);
      expect(label?.textContent?.trim()).toBe('Block third-party cookies');
    });

    it('says what the on-device AI switch does, and that it is off at first', async () => {
      const fixture = await render();
      const ai = toggle(fixture, 'Let sites use an AI model on this computer');

      expect(referenced(ai, 'aria-describedby')).toBe(
        'A site asks before it uses the model. What it sends to the model and what the model writes stay on this computer.',
      );
      expect(ai.getAttribute('aria-checked')).toBe('false');
      expect(ai.hasAttribute('disabled')).toBe(false);
    });

    it('says that an empty home page means the New tab page', async () => {
      const fixture = await render();

      expect(await (await formField(fixture, 'Home page')).getTextHints()).toEqual([
        'New windows and the Home button open this address. Leave it empty to use the New tab page.',
      ]);
    });

    it('offers the search engines by name, then Custom', async () => {
      const fixture = await render();
      const select = await searchEngine(fixture);

      await select.open();
      const names = await Promise.all((await select.getOptions()).map((each) => each.getText()));

      expect(names).toEqual(['DuckDuckGo', 'Startpage', 'Ecosia', 'Custom']);
    });

    it('asks the main process for the versions once', async () => {
      const fixture = await render();
      publish({ restoreTabs: false });
      await settled(fixture);

      const versions = [...(versionList(fixture)?.querySelectorAll('dl > div') ?? [])].map((row) =>
        [...row.children].map((each) => each.textContent?.trim()),
      );
      expect(versions).toEqual([
        ['Oriel', '0.0.0'],
        ['Chromium', '156'],
        ['Electron', '45'],
      ]);
      expect(mockBridge().calls.filter((call) => call.channel === 'app:info')).toHaveLength(1);
    });

    it('waits for its tab to be shown before it asks for the versions', async () => {
      const bridge = mockBridge();
      const id = await bridge.invoke('tab:new', { url: 'oriel://settings/', background: true });
      const tab = bridge.slice('tabs').tabs.find((each) => each.id === id);
      const fixture = await render({ tab });
      expect(bridge.calls.some((call) => call.channel === 'app:info')).toBe(false);

      await bridge.invoke('tab:activate', { id });
      await settled(fixture);
      await bridge.invoke('tab:activate', { id: 'mock-1' });
      await bridge.invoke('tab:activate', { id });
      await settled(fixture);

      expect(bridge.calls.filter((call) => call.channel === 'app:info')).toHaveLength(1);
      expect(versionList(fixture)?.textContent).toContain('Chromium');
    });

    it('says so when the versions cannot be read, and reads them again when asked', async () => {
      const failing = refuse('app:info');
      const fixture = await render();
      const about = heading(fixture, 'About Oriel');

      expect(versionList(fixture)).toBeNull();
      expect(about.nextElementSibling?.querySelector('p')?.textContent?.trim()).toBe(
        'The versions could not be read',
      );

      failing.mockRestore();
      button(fixture, 'Try again').click();
      await settled(fixture);

      // The button has gone with the problem; focus waits on the heading, right above the versions.
      expect(document.activeElement).toBe(about);
      expect(versionList(fixture)?.textContent).toContain('Chromium');
      expect(host(fixture).textContent).not.toContain('Try again');
    });

    it('leads to the Licences page from About Oriel, in the same tab', async () => {
      const fixture = await render();
      const about = heading(fixture, 'About Oriel').closest('section');
      const link = [...(about?.querySelectorAll('a') ?? [])].find(
        (each) => each.textContent?.trim() === 'Licences',
      );

      expect(link?.getAttribute('href')).toBe('oriel://licences/');
      link?.click();
      await settled(fixture);

      expect(mockBridge().calls.filter((call) => call.channel === 'nav:go')).toEqual([
        { channel: 'nav:go', arg: { id: 'mock-1', url: 'oriel://licences/' } },
      ]);
      expect(activeTab().content).toEqual({ kind: 'internal', page: 'licences', path: '/' });
    });
  });

  describe('saving', () => {
    it('saves a switch the moment it changes', async () => {
      const fixture = await render();

      toggle(fixture, 'Continue where you left off').click();
      await settled(fixture);

      expect(saves()).toEqual([{ restoreTabs: false }]);
      expect(toggle(fixture, 'Continue where you left off').getAttribute('aria-checked')).toBe(
        'false',
      );
      expect(mockBridge().slice('settings').restoreTabs).toBe(false);
    });

    it('saves the on-device AI switch the moment it changes, and offers the models under it', async () => {
      const fixture = await render();
      const ai = toggle(fixture, 'Let sites use an AI model on this computer');
      expect(host(fixture).querySelector('ori-on-device-ai h3')).toBeNull();
      expect(radios(fixture)).toEqual([]);

      ai.click();
      await settled(fixture);

      expect(saves()).toEqual([{ onDeviceAi: true }]);
      expect(mockBridge().slice('settings').onDeviceAi).toBe(true);
      expect(ai.getAttribute('aria-checked')).toBe('true');
      expect(radios(fixture).map(radioName)).toEqual(['Chosen by Oriel', 'Gemma 4 E4B']);
      expect(checked(fixture)).toEqual(['Chosen by Oriel']);
      // It only opens the door for sites: nothing is downloaded.
      expect(mockBridge().calls.some((call) => call.channel.startsWith('ai:'))).toBe(false);
    });

    it('saves each change when a switch is flipped again before the first answer is back', async () => {
      const fixture = await render();
      const restore = toggle(fixture, 'Continue where you left off');

      restore.click();
      restore.click();
      await settled(fixture);

      expect(saves()).toEqual([{ restoreTabs: false }, { restoreTabs: true }]);
      expect(restore.getAttribute('aria-checked')).toBe('true');
      expect(mockBridge().slice('settings').restoreTabs).toBe(true);
    });

    it('saves the theme the moment it is chosen', async () => {
      const fixture = await render();
      const dark = [
        ...host(fixture).querySelectorAll<HTMLButtonElement>('ori-theme-picker button'),
      ].find((each) => each.textContent?.includes('Dark'));

      dark?.click();
      await settled(fixture);

      expect(saves()).toEqual([{ appearance: 'dark' }]);
    });

    it('saves a search engine the moment it is chosen', async () => {
      const fixture = await render();

      await (await searchEngine(fixture)).clickOptions({ text: 'Startpage' });
      await settled(fixture);

      expect(saves()).toEqual([{ searchEngine: 'startpage' }]);
    });

    it('does not save text while it is typed, and saves it when the person leaves the field', async () => {
      const fixture = await render();
      const home = textField(fixture, 'Home page');

      type(home, 'https://start.example/');
      await settled(fixture);
      expect(saves()).toEqual([]);

      home.blur();
      await settled(fixture);
      expect(saves()).toEqual([{ homepage: 'https://start.example/' }]);
    });

    it('saves text on Enter, once, and keeps the focus in the field', async () => {
      const fixture = await render();
      const home = textField(fixture, 'Home page');

      type(home, 'https://start.example/');
      const enter = pressEnter(home);
      await settled(fixture);
      expect(document.activeElement).toBe(home);
      home.blur();
      await settled(fixture);

      expect(enter.defaultPrevented).toBe(true);
      expect(saves()).toEqual([{ homepage: 'https://start.example/' }]);
    });

    it('shows the text as the main process saved it', async () => {
      const fixture = await render();
      const home = textField(fixture, 'Home page');

      type(home, '  https://start.example/ ');
      home.blur();
      await settled(fixture);

      expect(mockBridge().slice('settings').homepage).toBe('https://start.example/');
      expect(home.value).toBe('https://start.example/');
    });

    it('keeps text with a problem, says what is wrong at the field, and saves nothing', async () => {
      const fixture = await render();
      const home = textField(fixture, 'Home page');

      type(home, 'tides');
      home.blur();
      await settled(fixture);

      expect(saves()).toEqual([]);
      expect(home.value).toBe('tides');
      expect(home.getAttribute('aria-invalid')).toBe('true');
      expect(referenced(home, 'aria-describedby')).toBe(
        'Use a full address that starts with https://',
      );
      // The field's messages sit in a region that was there before: a screen reader hears the change.
      const message = host(fixture).querySelector('mat-error');
      expect(message?.closest('[aria-live="polite"]')).not.toBeNull();
    });

    it('saves the text once its problem is fixed', async () => {
      const fixture = await render();
      const home = textField(fixture, 'Home page');
      type(home, 'tides');
      home.blur();
      await settled(fixture);

      type(home, 'https://tides.example/');
      home.blur();
      await settled(fixture);

      expect(saves()).toEqual([{ homepage: 'https://tides.example/' }]);
      expect(home.getAttribute('aria-invalid')).toBe('false');
    });

    it('saves nothing for Custom until the search address is valid, and says so', async () => {
      const fixture = await render();

      await (await searchEngine(fixture)).clickOptions({ text: 'Custom' });
      await settled(fixture);

      expect(saves()).toEqual([]);
      expect(await (await formField(fixture, 'Search engine')).getTextHints()).toEqual([
        'Custom is not saved until the search address is valid',
      ]);
      expect(await (await formField(fixture, 'Search address')).getTextHints()).toEqual([
        '%s stands for the words you search for, as in https://search.example/?q=%s',
      ]);

      const address = textField(fixture, 'Search address');
      type(address, 'https://find.example/search');
      address.blur();
      await settled(fixture);

      expect(saves()).toEqual([]);
      expect(referenced(address, 'aria-describedby')).toBe('Put %s where the search words go.');

      type(address, 'https://find.example/search?q=%s');
      pressEnter(address);
      await settled(fixture);

      expect(saves()).toEqual([
        { searchEngine: 'custom', customSearchUrl: 'https://find.example/search?q=%s' },
      ]);
      expect(await (await formField(fixture, 'Search engine')).getTextHints()).toEqual([
        'Searches from the address bar use this engine',
      ]);
    });

    it('shows the search address only for Custom', async () => {
      const fixture = await render();
      expect(host(fixture).textContent).not.toContain('Search address');

      await (await searchEngine(fixture)).clickOptions({ text: 'Custom' });
      await settled(fixture);
      expect(textField(fixture, 'Search address').value).toBe('');

      await (await searchEngine(fixture)).clickOptions({ text: 'Ecosia' });
      await settled(fixture);
      expect(host(fixture).textContent).not.toContain('Search address');
      expect(saves()).toEqual([{ searchEngine: 'ecosia' }]);
    });

    it('shows a refused save at the switch and leaves the switch as the person set it', async () => {
      // Settings the main process would refuse to save again: Custom without an address.
      publish({ searchEngine: 'custom', customSearchUrl: '' });
      const fixture = await render();
      const restore = toggle(fixture, 'Continue where you left off');

      restore.click();
      await settled(fixture);

      expect(saves()).toEqual([{ restoreTabs: false }]);
      expect(mockBridge().slice('settings').restoreTabs).toBe(true);
      expect(restore.getAttribute('aria-checked')).toBe('false');
      expect(referenced(restore, 'aria-describedby')).toContain(
        'Settings were not saved. Enter the search address.',
      );
    });

    it('shows a refused save at the text field and keeps the text', async () => {
      publish({ searchEngine: 'custom', customSearchUrl: '' });
      const fixture = await render();
      const home = textField(fixture, 'Home page');

      type(home, 'https://start.example/');
      home.blur();
      await settled(fixture);

      expect(home.value).toBe('https://start.example/');
      expect(home.getAttribute('aria-invalid')).toBe('true');
      expect(referenced(home, 'aria-describedby')).toBe(
        'Settings were not saved. Enter the search address.',
      );
    });

    it('saves what changed when the form itself is submitted', async () => {
      const fixture = await render();
      type(textField(fixture, 'Home page'), 'https://start.example/');

      host(fixture)
        .querySelector('form')
        ?.dispatchEvent(new Event('submit', { cancelable: true }));
      await settled(fixture);

      expect(saves()).toEqual([{ homepage: 'https://start.example/' }]);
    });

    it('goes to the first problem when the form is submitted with one', async () => {
      const fixture = await render();
      const home = textField(fixture, 'Home page');
      type(home, 'tides');
      toggle(fixture, 'Show the home button').focus();

      host(fixture)
        .querySelector('form')
        ?.dispatchEvent(new Event('submit', { cancelable: true }));
      await settled(fixture);

      expect(saves()).toEqual([]);
      expect(document.activeElement).toBe(home);
    });
  });

  describe('changes made elsewhere', () => {
    it('follows the main process in a field the person is not editing', async () => {
      const fixture = await render();

      publish({ homepage: 'https://elsewhere.example/', showBookmarksBar: false });
      await settled(fixture);

      expect(textField(fixture, 'Home page').value).toBe('https://elsewhere.example/');
      expect(toggle(fixture, 'Show the bookmarks bar').getAttribute('aria-checked')).toBe('false');
      expect(saves()).toEqual([]);
    });

    it('leaves the text the person is typing alone, and saves theirs when they are done', async () => {
      const fixture = await render();
      const home = textField(fixture, 'Home page');
      type(home, 'https://mine.example/');

      publish({ homepage: 'https://elsewhere.example/', restoreTabs: false });
      await settled(fixture);

      expect(home.value).toBe('https://mine.example/');
      expect(toggle(fixture, 'Continue where you left off').getAttribute('aria-checked')).toBe(
        'false',
      );

      home.blur();
      await settled(fixture);

      expect(saves()).toEqual([{ homepage: 'https://mine.example/' }]);
      expect(home.value).toBe('https://mine.example/');
    });

    it('keeps text with a problem while other fields follow', async () => {
      const fixture = await render();
      const home = textField(fixture, 'Home page');
      type(home, 'tides');
      home.blur();
      await settled(fixture);

      publish({ homepage: 'https://elsewhere.example/', showHomeButton: true });
      await settled(fixture);

      expect(home.value).toBe('tides');
      expect(home.getAttribute('aria-invalid')).toBe('true');
      expect(toggle(fixture, 'Show the home button').getAttribute('aria-checked')).toBe('true');
    });
  });

  describe('privacy', () => {
    it('runs the Clear browsing data command', async () => {
      const fixture = await render();

      button(fixture, 'Clear browsing data').click();
      await settled(fixture);

      const run = mockBridge().calls.filter((call) => call.channel === 'command:run');
      expect(run.map((call) => call.arg)).toEqual([{ id: 'data.clear' }]);
    });

    it('states the limits of clearing and announces the shortcut', async () => {
      const fixture = await render();
      const clear = button(fixture, 'Clear browsing data');

      expect(referenced(clear, 'aria-describedby')).toBe(
        'History and the download list are cleared for the time range you choose. Cookies and site data are cleared for the sites you visited in that range. The cache is always cleared in full.',
      );
      expect(clear.getAttribute('aria-keyshortcuts')).toBe('Control+Shift+Delete');
    });
  });

  describe('reset', () => {
    it('asks first, resets, and says so', async () => {
      const fixture = await render();
      publish({ homepage: 'https://start.example/', restoreTabs: false });
      await settled(fixture);
      const home = textField(fixture, 'Home page');
      type(home, 'tides');
      home.blur();
      await settled(fixture);

      button(fixture, 'Reset settings').click();
      await settled(fixture);

      expect(confirm.asked).toEqual([
        {
          title: 'Reset settings?',
          message:
            'Start-up, home, search, appearance, privacy, on-device AI and translation settings go back to their defaults. Site permissions, the files of AI models and of languages, and the languages you always translate are not changed.',
          confirm: 'Reset',
          destructive: true,
        },
      ]);
      expect(mockBridge().calls.filter((call) => call.channel === 'settings:reset')).toHaveLength(
        1,
      );
      expect(mockBridge().slice('settings')).toEqual(DEFAULT_SETTINGS);
      expect(TestBed.inject(Notifier).current()?.message).toBe('Settings reset');
      // The text that was never saved goes too, with its problem.
      expect(home.value).toBe('');
      expect(home.getAttribute('aria-invalid')).toBe('false');
      expect(toggle(fixture, 'Continue where you left off').getAttribute('aria-checked')).toBe(
        'true',
      );
    });

    it('turns on-device AI off', async () => {
      publish({ onDeviceAi: true });
      const fixture = await render();
      const ai = toggle(fixture, 'Let sites use an AI model on this computer');
      expect(ai.getAttribute('aria-checked')).toBe('true');

      button(fixture, 'Reset settings').click();
      await settled(fixture);

      expect(mockBridge().slice('settings').onDeviceAi).toBe(false);
      expect(ai.getAttribute('aria-checked')).toBe('false');
      expect(host(fixture).querySelector('ori-on-device-ai h3')).toBeNull();
    });

    it('resets nothing when the person does not confirm', async () => {
      confirm.answer = false;
      const fixture = await render();

      button(fixture, 'Reset settings').click();
      await settled(fixture);

      expect(confirm.asked).toHaveLength(1);
      expect(mockBridge().calls.some((call) => call.channel === 'settings:reset')).toBe(false);
      expect(TestBed.inject(Notifier).current()).toBeNull();
    });

    it('says so when the main process does not reset, and leaves the page as it was', async () => {
      const fixture = await render();
      publish({ restoreTabs: false });
      await settled(fixture);
      refuse('settings:reset');

      button(fixture, 'Reset settings').click();
      await settled(fixture);

      expect(TestBed.inject(Notifier).current()?.message).toBe(
        'Settings were not reset. Try again.',
      );
      expect(toggle(fixture, 'Continue where you left off').getAttribute('aria-checked')).toBe(
        'false',
      );
    });
  });

  describe('on-device AI', () => {
    // As in the browser the page runs in: a button that leaves the page is told that it has lost focus.
    let asBefore = (): void => undefined;
    beforeEach(() => {
      asBefore = leaveAsChromium();
    });
    afterEach(() => asBefore());

    it('puts focus on the section’s heading when the model leaves with it', async () => {
      mockBridge().set('ai', mockAi({ kind: 'ready' }));
      const fixture = await render();
      const remove = button(fixture, 'Remove');

      remove.focus();
      remove.click();
      await settled(fixture);

      expect(confirm.asked.map((each) => each.title)).toEqual(['Remove Gemma 4 E4B?']);
      expect(host(fixture).querySelector('ori-on-device-ai h3')).toBeNull();
      expect(document.activeElement).toBe(heading(fixture, 'On-device AI'));
    });

    it('keeps the model on show when the switch is turned off with its file on the disk', async () => {
      mockBridge().set('ai', mockAi({ kind: 'ready' }));
      publish({ onDeviceAi: true });
      const fixture = await render();

      toggle(fixture, 'Let sites use an AI model on this computer').click();
      await settled(fixture);

      expect(saves()).toEqual([{ onDeviceAi: false }]);
      expect(host(fixture).querySelector('ori-on-device-ai h3')?.textContent?.trim()).toBe(
        'Gemma 4 E4B',
      );
      expect(button(fixture, 'Remove')).toBeTruthy();
    });

    describe('the choice of model', () => {
      beforeEach(() => {
        mockBridge().set('ai', severalModels());
        publish({ onDeviceAi: true });
      });

      it('saves the model the person chooses the moment they choose it', async () => {
        const fixture = await render();
        expect(checked(fixture)).toEqual(['Chosen by Oriel']);

        radio(fixture, 'Gemma 4 E2B').click();
        await settled(fixture);

        expect(saves()).toEqual([{ aiModel: SMALL.id }]);
        expect(mockBridge().slice('settings').aiModel).toBe(SMALL.id);
        expect(mockBridge().slice('ai').chosen).toBe(SMALL.id);
        expect(checked(fixture)).toEqual(['Gemma 4 E2B']);
        // Nothing is downloaded for it.
        expect(mockBridge().calls.some((call) => call.channel.startsWith('ai:'))).toBe(false);

        radio(fixture, 'Chosen by Oriel').click();
        await settled(fixture);

        expect(saves()).toEqual([{ aiModel: SMALL.id }, { aiModel: '' }]);
        expect(mockBridge().slice('ai').chosen).toBeNull();
        expect(checked(fixture)).toEqual(['Chosen by Oriel']);
      });

      it('follows a choice made elsewhere', async () => {
        const fixture = await render();

        publish({ aiModel: OWN.id });
        await settled(fixture);
        expect(checked(fixture)).toEqual(['tinyllama.gguf']);

        publish({ aiModel: '' });
        await settled(fixture);
        expect(checked(fixture)).toEqual(['Chosen by Oriel']);
        expect(saves()).toEqual([]);
      });

      it('goes back to Chosen by Oriel when the file of the chosen model is removed', async () => {
        mockBridge().set('ai', severalModels(OWN.id));
        publish({ aiModel: OWN.id });
        const fixture = await render();
        expect(checked(fixture)).toEqual(['tinyllama.gguf']);
        const remove = [...host(fixture).querySelectorAll('button')].find(
          (each) => referenced(each, 'aria-labelledby') === 'Remove tinyllama.gguf',
        );

        remove?.click();
        await settled(fixture);

        expect(confirm.asked.map((each) => each.message)).toEqual([
          'This deletes Oriel’s copy of the model (668.8 MB) from this computer. The file you added it from stays as it is. Your choice of model goes back to “Chosen by Oriel”.',
        ]);
        expect(radios(fixture).map(radioName)).toEqual([
          'Chosen by Oriel',
          'Gemma 4 E4B',
          'Gemma 4 E2B',
        ]);
        expect(checked(fixture)).toEqual(['Chosen by Oriel']);
        expect(saves()).toEqual([]);
      });

      it('says by the choice why it was not saved, and keeps the person’s choice', async () => {
        const fixture = await render();
        refuse('settings:set');
        const group = host(fixture).querySelector('mat-radio-group');
        expect(group?.hasAttribute('aria-describedby')).toBe(false);

        radio(fixture, 'Gemma 4 E2B').click();
        await settled(fixture);

        const problem = host(fixture).querySelector('.choice__problem');
        expect(problem?.textContent?.trim()).toBe('It did not work');
        expect(problem?.getAttribute('aria-live')).toBe('polite');
        expect(group && referenced(group, 'aria-describedby')).toBe('It did not work');
        expect(checked(fixture)).toEqual(['Gemma 4 E2B']);
        expect(mockBridge().slice('settings').aiModel).toBe('');
      });
    });
  });

  describe('translation', () => {
    const OFFER = 'Offer to translate pages';
    const CHECK = 'Check translations with the model on this computer';

    it('offers to translate pages and checks nothing at first, and says what the check does', async () => {
      const fixture = await render();
      const section = heading(fixture, 'Translation').nextElementSibling;
      const check = toggle(fixture, CHECK);

      expect(section?.getAttribute('role')).toBe('group');
      expect(section && referenced(section, 'aria-labelledby')).toBe('Translation');
      expect(section?.contains(toggle(fixture, OFFER))).toBe(true);
      expect(section?.contains(check)).toBe(true);
      expect(section?.querySelector('ori-translation-languages')).not.toBeNull();
      expect(toggle(fixture, OFFER).getAttribute('aria-checked')).toBe('true');
      expect(check.getAttribute('aria-checked')).toBe('false');
      expect(referenced(check, 'aria-describedby')).toBe(
        'The model reads sentences that look wrong and may correct them. Text of the pages you translate then goes to the model on this computer, also on sites you have not allowed to use it. It needs On-device AI with Google’s Gemma 4 E4B or E2B.',
      );
    });

    it('saves each switch the moment it changes', async () => {
      const fixture = await render();

      toggle(fixture, OFFER).click();
      await settled(fixture);
      toggle(fixture, CHECK).click();
      await settled(fixture);

      expect(saves()).toEqual([{ translationOffer: false }, { translationCheck: true }]);
      expect(mockBridge().slice('settings')).toMatchObject({
        translationOffer: false,
        translationCheck: true,
      });
      expect(toggle(fixture, OFFER).getAttribute('aria-checked')).toBe('false');
      expect(toggle(fixture, CHECK).getAttribute('aria-checked')).toBe('true');
    });

    it('follows the switches as the main process holds them', async () => {
      const fixture = await render();

      publish({ translationOffer: false, translationCheck: true });
      await settled(fixture);

      expect(toggle(fixture, OFFER).getAttribute('aria-checked')).toBe('false');
      expect(toggle(fixture, CHECK).getAttribute('aria-checked')).toBe('true');
      expect(saves()).toEqual([]);
    });

    it('turns both back to their defaults on reset', async () => {
      publish({ translationOffer: false, translationCheck: true });
      const fixture = await render();

      button(fixture, 'Reset settings').click();
      await settled(fixture);

      expect(toggle(fixture, OFFER).getAttribute('aria-checked')).toBe('true');
      expect(toggle(fixture, CHECK).getAttribute('aria-checked')).toBe('false');
    });
  });

  describe('a section named by the address', () => {
    it('brings the section into view and puts focus on its heading', async () => {
      const fixture = await render({ path: '/privacy' });
      const privacy = heading(fixture, 'Privacy');

      expect(document.activeElement).toBe(privacy);
      expect(privacy.getAttribute('tabindex')).toBe('-1');
      expect(vi.mocked(privacy.scrollIntoView).mock.contexts).toEqual([privacy]);
    });

    it('does it again when the address changes', async () => {
      const fixture = await render({ path: '/privacy' });

      fixture.componentRef.setInput('path', '/permissions');
      await settled(fixture);
      expect(document.activeElement).toBe(heading(fixture, 'Site permissions'));

      fixture.componentRef.setInput('path', '/about');
      await settled(fixture);
      expect(document.activeElement).toBe(heading(fixture, 'About Oriel'));
    });

    it('knows every section the address can name', async () => {
      const fixture = await render();
      const named = {
        '/start-up': 'On start-up',
        '/home': 'Home',
        '/search': 'Search',
        '/appearance': 'Appearance',
        '/privacy': 'Privacy',
        '/ai': 'On-device AI',
        '/translation': 'Translation',
        '/permissions': 'Site permissions',
        '/about': 'About Oriel',
      };

      for (const [path, title] of Object.entries(named)) {
        fixture.componentRef.setInput('path', path);
        await settled(fixture);
        expect(document.activeElement).toBe(heading(fixture, title));
      }
    });

    it('takes a section typed with a slash at the end', async () => {
      const fixture = await render({ path: '/search/' });

      expect(document.activeElement).toBe(heading(fixture, 'Search'));
    });

    it('leaves the focus where it is for an address that names no section', async () => {
      const fixture = await render({ path: '/' });
      const home = textField(fixture, 'Home page');
      home.focus();

      fixture.componentRef.setInput('path', '/nowhere');
      await settled(fixture);

      expect(document.activeElement).toBe(home);
    });

    it('waits until its tab is shown, and does not do it again on coming back', async () => {
      const bridge = mockBridge();
      const id = await bridge.invoke('tab:new', {
        url: 'oriel://settings/privacy',
        background: true,
      });
      const tab = bridge.slice('tabs').tabs.find((each) => each.id === id);
      const fixture = await render({ tab, path: '/privacy' });
      const privacy = heading(fixture, 'Privacy');
      expect(document.activeElement).not.toBe(privacy);

      await bridge.invoke('tab:activate', { id });
      await settled(fixture);
      expect(document.activeElement).toBe(privacy);

      const home = textField(fixture, 'Home page');
      home.focus();
      await bridge.invoke('tab:activate', { id: 'mock-1' });
      await bridge.invoke('tab:activate', { id });
      await settled(fixture);
      expect(document.activeElement).toBe(home);
    });
  });
});
