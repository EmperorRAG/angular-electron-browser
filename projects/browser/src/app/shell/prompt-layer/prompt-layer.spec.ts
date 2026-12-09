import { LiveAnnouncer } from '@angular/cdk/a11y';
import { Component } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { Prompt } from '@oriel/contract';
import { mockBridge } from '../../../testing/mock';
import { BrowserState } from '../../state/browser-state';
import { PromptView } from '../../state/prompt-view';
import { ANSWER_DELAY, PromptLayer } from './prompt-layer';

/** The layer where the shell puts it: inside the page area, with the chrome beside it. */
@Component({
  imports: [PromptLayer],
  template: `
    <button id="reload" type="button">Reload</button>
    <input id="address" type="text" aria-label="Address and search bar" />
    <div id="page-area">
      <button id="to-page" type="button">Go to page content</button>
      <ori-prompt-layer />
    </div>
  `,
})
class Shell {}

/** A spec starts with one tab, mock-1, and it is the active one. */
const TAB = 'mock-1';
const permission = {
  kind: 'permission',
  id: 'seed-p1',
  tabId: TAB,
  origin: 'https://tides.example',
  permission: 'location',
  rememberable: true,
} as const satisfies Prompt;
const signIn = {
  kind: 'signIn',
  id: 'seed-p2',
  tabId: TAB,
  host: 'staff.radio.example:443',
  realm: 'Staff area',
  proxy: false,
  insecure: false,
  retry: false,
  username: '',
} as const satisfies Prompt;
const external = {
  kind: 'external',
  id: 'seed-p3',
  tabId: TAB,
  origin: 'https://mail.example',
  scheme: 'mailto',
  url: 'mailto:crew@radio.example',
} as const satisfies Prompt;
const ANSWERS = ['prompt:permission', 'prompt:sign-in', 'prompt:external', 'prompt:cancel'];

type Shown = ComponentFixture<Shell>;

/** Lets the mock main process answer, and the UI draw what follows from the answer, a few turns over. */
async function settle(fixture: Shown): Promise<void> {
  for (let turn = 0; turn < 3; turn++) {
    await new Promise((resolve) => setTimeout(resolve));
    await fixture.whenStable();
  }
}

/** A page asks: the main process publishes its questions, oldest first. */
async function ask(fixture: Shown, ...prompts: Prompt[]): Promise<void> {
  mockBridge().set('prompts', { prompts });
  await settle(fixture);
}

async function render(...prompts: Prompt[]): Promise<Shown> {
  await TestBed.inject(BrowserState).load();
  const fixture = TestBed.createComponent(Shell);
  await fixture.whenStable();
  if (prompts.length) {
    await ask(fixture, ...prompts);
  }
  return fixture;
}

const find = <T extends HTMLElement = HTMLElement>(fixture: Shown, selector: string): T | null =>
  (fixture.nativeElement as HTMLElement).querySelector<T>(selector);

function need<T extends HTMLElement = HTMLElement>(fixture: Shown, selector: string): T {
  const element = find<T>(fixture, selector);
  if (!element) {
    throw new Error(`Nothing on screen matches ${selector}`);
  }
  return element;
}

function button(fixture: Shown, name: string): HTMLButtonElement {
  const found = [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find(
    (each) => (each.getAttribute('aria-label') ?? each.textContent?.trim()) === name,
  );
  if (!found) {
    throw new Error(`No button is named ${name}`);
  }
  return found;
}

function type(fixture: Shown, selector: string, text: string): void {
  const input = need<HTMLInputElement>(fixture, selector);
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

const escape = (from: HTMLElement): boolean =>
  from.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
const pointerDown = (on: HTMLElement): boolean =>
  on.dispatchEvent(new Event('pointerdown', { bubbles: true }));

/** What the main process was sent on a channel, oldest first. */
const sent = (channel: string): unknown[] =>
  mockBridge()
    .calls.filter((call) => call.channel === channel)
    .map((call) => call.arg);
/** Every answer to a question the main process was sent, whatever its kind. */
const answers = (): string[] =>
  mockBridge()
    .calls.map((call) => call.channel)
    .filter((channel) => ANSWERS.includes(channel));

describe('PromptLayer', () => {
  // A yes counts at once here; the wait before it does has specs of its own at the end of this file.
  beforeEach(() =>
    TestBed.configureTestingModule({ providers: [{ provide: ANSWER_DELAY, useValue: 0 }] }),
  );
  // The document is shared by every spec: a spy on it must not outlive the spec that made it.
  afterEach(() => vi.restoreAllMocks());

  it('is a pane of its own, and empty until a page asks', async () => {
    const fixture = await render();

    expect(need(fixture, 'ori-prompt-layer').getAttribute('data-ori-pane')).toBe('prompt');
    expect(find(fixture, '[role="dialog"]')).toBeNull();
    expect(sent('layout:overlay')).toEqual([]);
  });

  // The class takes the layer's box away (prompt-layer.scss). A box over the page area, however empty, lies
  // over the text of Oriel's own pages, and axe-core cannot judge the contrast of a text under one.
  it('lies over the page area only while a question waits', async () => {
    const fixture = await render();
    const layer = need(fixture, 'ori-prompt-layer');
    expect(layer.classList).toContain('prompt-layer--idle');

    // From the moment a page asks, before the window UI is above the page and the question drawn.
    mockBridge().set('prompts', { prompts: [permission] });
    fixture.detectChanges();
    expect(find(fixture, 'ori-permission-prompt')).toBeNull();
    expect(layer.classList).not.toContain('prompt-layer--idle');
    await settle(fixture);
    expect(layer.classList).not.toContain('prompt-layer--idle');

    // Put aside, the question waits behind the toolbar's button, and the page area is clear again.
    escape(need(fixture, 'ori-permission-prompt'));
    await settle(fixture);
    expect(find(fixture, 'ori-permission-prompt')).toBeNull();
    expect(layer.classList).toContain('prompt-layer--idle');

    // And so it is when the page's question has gone.
    await ask(fixture, external);
    expect(layer.classList).not.toContain('prompt-layer--idle');
    await ask(fixture);
    expect(layer.classList).toContain('prompt-layer--idle');
  });

  it('asks for the window UI to be put above the page, and shows the question only once it is', async () => {
    const fixture = await render();

    mockBridge().set('prompts', { prompts: [permission] });
    fixture.detectChanges();
    expect(sent('layout:overlay')).toEqual([{ open: true }]);
    // The main process has not answered yet: drawn now, the question would be behind the page.
    expect(find(fixture, 'ori-permission-prompt')).toBeNull();

    await settle(fixture);
    expect(find(fixture, 'ori-permission-prompt')).not.toBeNull();
  });

  it('shows one question at a time, the oldest of the active tab', async () => {
    const fixture = await render({ ...external, tabId: 'elsewhere' }, signIn, permission);

    expect(find(fixture, 'ori-sign-in-prompt')).not.toBeNull();
    expect(find(fixture, 'ori-permission-prompt')).toBeNull();
    expect(find(fixture, 'ori-external-prompt')).toBeNull();
  });

  it('lets the page be covered again once nothing is asked', async () => {
    const fixture = await render(permission);

    await ask(fixture);

    expect(find(fixture, '[role="dialog"]')).toBeNull();
    expect(sent('layout:overlay')).toEqual([{ open: true }, { open: false }]);
  });

  describe('a permission', () => {
    it('is the library’s prompt: who asks, by host, and what for', async () => {
      const fixture = await render(permission);
      const question = need(fixture, 'ori-permission-prompt');

      expect(question.getAttribute('role')).toBe('dialog');
      expect(question.querySelector('h2')?.textContent?.trim()).toBe('tides.example wants to');
      expect(question.textContent).toContain('Know your location');
    });

    it('asks for the AI model on this computer in its own words, and keeps the answer under its own kind', async () => {
      const fixture = await render({ ...permission, permission: 'language-model' });
      const question = need(fixture, 'ori-permission-prompt');
      expect(question.querySelector('h2')?.textContent?.trim()).toBe('tides.example wants to');
      expect(question.textContent).toContain('Use the AI model on this computer');

      need(fixture, 'ori-permission-prompt input[type="checkbox"]').click();
      await fixture.whenStable();
      button(fixture, 'Allow').click();
      await settle(fixture);

      expect(sent('prompt:permission')).toEqual([{ id: 'seed-p1', allow: true, remember: true }]);
      expect(mockBridge().slice('sitePermissions').sites).toEqual([
        { origin: 'https://tides.example', grants: { 'language-model': 'allow' } },
      ]);
    });

    it('sends "Allow", not remembered unless the box is ticked', async () => {
      const fixture = await render(permission);

      button(fixture, 'Allow').click();
      await settle(fixture);

      expect(sent('prompt:permission')).toEqual([{ id: 'seed-p1', allow: true, remember: false }]);
      expect(find(fixture, 'ori-permission-prompt')).toBeNull();
    });

    it('sends "Block", remembered when the box is ticked', async () => {
      const fixture = await render(permission);

      need(fixture, 'ori-permission-prompt input[type="checkbox"]').click();
      await fixture.whenStable();
      button(fixture, 'Block').click();
      await settle(fixture);

      expect(sent('prompt:permission')).toEqual([{ id: 'seed-p1', allow: false, remember: true }]);
    });

    it('offers nothing to remember when the answer cannot be kept', async () => {
      const fixture = await render({ ...permission, rememberable: false });

      expect(find(fixture, 'ori-permission-prompt mat-checkbox')).toBeNull();
      button(fixture, 'Allow').click();
      await settle(fixture);

      expect(sent('prompt:permission')).toEqual([{ id: 'seed-p1', allow: true, remember: false }]);
    });

    it('names the site that asks by its host exactly, as Settings lists the answer it keeps', async () => {
      const fixture = await render({ ...permission, origin: 'https://www.maps.example:8443' });

      expect(need(fixture, 'ori-permission-prompt').querySelector('h2')?.textContent?.trim()).toBe(
        'www.maps.example:8443 wants to',
      );
    });

    it('calls a page opened from a file "This file", and offers nothing to remember for it', async () => {
      // As the main process asks for such a page: under the origin every local file shares, never to be kept.
      const fixture = await render({ ...permission, origin: 'file://', rememberable: false });
      const question = need(fixture, 'ori-permission-prompt');

      expect(question.querySelector('h2')?.textContent?.trim()).toBe('This file wants to');
      expect(question.textContent).toContain('Know your location');
      expect(find(fixture, 'ori-permission-prompt mat-checkbox')).toBeNull();
      button(fixture, 'Allow').click();
      await settle(fixture);

      expect(sent('prompt:permission')).toEqual([{ id: 'seed-p1', allow: true, remember: false }]);
      expect(mockBridge().slice('sitePermissions').sites).toEqual([]);
    });

    it('is put aside, unanswered, by Escape', async () => {
      const fixture = await render(permission);

      escape(button(fixture, 'Allow'));
      await settle(fixture);

      expect(find(fixture, 'ori-permission-prompt')).toBeNull();
      expect(TestBed.inject(PromptView).waiting()?.id).toBe('seed-p1');
      expect(answers()).toEqual([]);
    });

    it('is put aside, unanswered, by its close button', async () => {
      const fixture = await render(permission);

      button(fixture, 'Dismiss').click();
      await settle(fixture);

      expect(find(fixture, 'ori-permission-prompt')).toBeNull();
      expect(TestBed.inject(PromptView).waiting()?.id).toBe('seed-p1');
      expect(answers()).toEqual([]);
    });

    it('sends an answer once, however often the button is pressed', async () => {
      const fixture = await render(permission);
      const allow = button(fixture, 'Allow');

      allow.click();
      allow.click();
      button(fixture, 'Block').click();
      await settle(fixture);

      expect(sent('prompt:permission')).toEqual([{ id: 'seed-p1', allow: true, remember: false }]);
    });
  });

  describe('an answer that does not arrive', () => {
    it('is said, and the question stays to be answered again', async () => {
      const fixture = await render();
      need(fixture, '#reload').focus();
      await ask(fixture, permission);
      const announce = vi.spyOn(TestBed.inject(LiveAnnouncer), 'announce');
      vi.spyOn(mockBridge(), 'invoke').mockRejectedValueOnce(
        new Error('prompt:permission: refused'),
      );

      button(fixture, 'Block').click();
      await settle(fixture);

      expect(announce).toHaveBeenCalledWith(
        'Your answer could not be sent. Try again.',
        'assertive',
        10_000,
      );
      const question = need(fixture, 'ori-permission-prompt');
      expect(question.contains(document.activeElement)).toBe(true);

      button(fixture, 'Block').click();
      await settle(fixture);

      // The first try never reached the main process; the second is the one it answered.
      expect(sent('prompt:permission')).toEqual([{ id: 'seed-p1', allow: false, remember: false }]);
      expect(find(fixture, 'ori-permission-prompt')).toBeNull();
    });
  });

  describe('a sign-in', () => {
    it('tells the card what the main process knows of the challenge', async () => {
      const fixture = await render({
        ...signIn,
        host: 'router.example:80',
        insecure: true,
        retry: true,
        username: 'keeper',
      });
      const question = need(fixture, 'ori-sign-in-prompt');
      const words = question.textContent?.replace(/\s+/g, ' ') ?? '';

      expect(words).toContain('That user name and password were not accepted. Try again.');
      expect(words).toContain('router.example asks for a user name and password.');
      expect(words).toContain('The connection to this site is not secure.');
      expect(need<HTMLInputElement>(fixture, 'input[autocomplete="username"]').value).toBe(
        'keeper',
      );
    });

    it('is a dialog named by its heading and described by who asks', async () => {
      const fixture = await render(signIn);
      const question = need(fixture, 'ori-sign-in-prompt');
      const named = document.getElementById(question.getAttribute('aria-labelledby') ?? '');
      const described = document.getElementById(question.getAttribute('aria-describedby') ?? '');

      expect(question.getAttribute('role')).toBe('dialog');
      expect(question.hasAttribute('aria-modal')).toBe(false);
      expect(named?.tagName).toBe('H2');
      expect(named?.textContent?.trim()).toBe('Sign in');
      expect(described?.textContent).toContain(
        'staff.radio.example asks for a user name and password.',
      );
      expect(described?.textContent).toContain('The site says: “Staff area”');
    });

    it('says so when it is the proxy that asks', async () => {
      const fixture = await render({
        ...signIn,
        host: 'proxy.example:3128',
        realm: '',
        proxy: true,
      });
      const question = need(fixture, 'ori-sign-in-prompt');

      expect(question.textContent).toContain(
        'The proxy proxy.example:3128 asks for a user name and password.',
      );
      expect(question.textContent).not.toContain('says:');
    });

    it('sends what was typed on "Sign in"', async () => {
      const fixture = await render(signIn);

      type(fixture, 'input[autocomplete="username"]', 'keeper');
      type(fixture, 'input[autocomplete="current-password"]', 'lighthouse');
      button(fixture, 'Sign in').click();
      await settle(fixture);

      expect(sent('prompt:sign-in')).toEqual([
        { id: 'seed-p2', username: 'keeper', password: 'lighthouse' },
      ]);
      expect(find(fixture, 'ori-sign-in-prompt')).toBeNull();
    });

    it('cancels on "Cancel", and sends nothing that was typed', async () => {
      const fixture = await render(signIn);

      type(fixture, 'input[autocomplete="username"]', 'keeper');
      button(fixture, 'Cancel').click();
      await settle(fixture);

      expect(answers()).toEqual(['prompt:cancel']);
      expect(sent('prompt:cancel')).toEqual([{ id: 'seed-p2' }]);
    });

    it('cancels on Escape', async () => {
      const fixture = await render(signIn);

      escape(need(fixture, 'input[autocomplete="current-password"]'));
      await settle(fixture);

      expect(answers()).toEqual(['prompt:cancel']);
      expect(find(fixture, 'ori-sign-in-prompt')).toBeNull();
    });
  });

  describe('a link for another app', () => {
    it('is a dialog that names who asks, the kind of link and where it leads', async () => {
      const fixture = await render(external);
      const question = need(fixture, 'ori-external-prompt');
      const named = document.getElementById(question.getAttribute('aria-labelledby') ?? '');
      const described = document.getElementById(question.getAttribute('aria-describedby') ?? '');

      expect(question.getAttribute('role')).toBe('dialog');
      expect(question.hasAttribute('aria-modal')).toBe(false);
      expect(named?.textContent?.trim()).toBe('Open another app?');
      expect(described?.textContent).toContain(
        'mail.example wants to open this mailto link in another app:',
      );
      expect(described?.textContent).toContain('mailto:crew@radio.example');
    });

    it('sends "Open"', async () => {
      const fixture = await render(external);

      button(fixture, 'Open').click();
      await settle(fixture);

      expect(sent('prompt:external')).toEqual([{ id: 'seed-p3', allow: true }]);
    });

    it('sends "Cancel"', async () => {
      const fixture = await render(external);

      button(fixture, 'Cancel').click();
      await settle(fixture);

      expect(sent('prompt:external')).toEqual([{ id: 'seed-p3', allow: false }]);
    });

    it('takes Escape as "Cancel"', async () => {
      const fixture = await render(external);

      escape(button(fixture, 'Open'));
      await settle(fixture);

      expect(sent('prompt:external')).toEqual([{ id: 'seed-p3', allow: false }]);
    });
  });

  describe('a press with the pointer', () => {
    it('on the page beside the question puts it aside and gives the page the keyboard', async () => {
      const fixture = await render(signIn);

      pointerDown(need(fixture, '#page-area'));
      await settle(fixture);

      expect(find(fixture, 'ori-sign-in-prompt')).toBeNull();
      expect(TestBed.inject(PromptView).waiting()?.id).toBe('seed-p2');
      expect(answers()).toEqual([]);
      expect(sent('focus:page')).toHaveLength(1);
    });

    it('on something in the page area does the same', async () => {
      const fixture = await render(external);

      pointerDown(need(fixture, '#to-page'));
      await settle(fixture);

      expect(find(fixture, 'ori-external-prompt')).toBeNull();
      expect(answers()).toEqual([]);
    });

    it('in the question, or in the chrome, leaves the question where it is', async () => {
      const fixture = await render(permission);

      pointerDown(need(fixture, 'ori-permission-prompt h2'));
      pointerDown(need(fixture, '#reload'));
      await settle(fixture);

      expect(find(fixture, 'ori-permission-prompt')).not.toBeNull();
      expect(sent('focus:page')).toEqual([]);
    });
  });

  describe('Tab pressed in the page', () => {
    /** The keyboard is in the page's own view: this document has no focus at all. */
    function inThePage(): void {
      (document.activeElement as HTMLElement | null)?.blur();
      vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    }

    it('puts the question that lies over the page aside, and says where it went', async () => {
      const fixture = await render();
      inThePage();
      await ask(fixture, signIn);
      const announce = vi.spyOn(TestBed.inject(LiveAnnouncer), 'announce');

      mockBridge().emit('page', { kind: 'tabbed', tabId: TAB });
      await settle(fixture);

      expect(find(fixture, 'ori-sign-in-prompt')).toBeNull();
      expect(TestBed.inject(PromptView).waiting()?.id).toBe('seed-p2');
      expect(announce).toHaveBeenCalledTimes(1);
      expect(announce).toHaveBeenCalledWith(
        'The site’s question is waiting in the toolbar.',
        'polite',
        10_000,
      );
      // Unanswered, and the person stays where they are: in the page.
      expect(answers()).toEqual([]);
      expect(sent('focus:page')).toEqual([]);
    });

    it('in another tab’s page, or with no question on show, changes nothing', async () => {
      const fixture = await render();
      inThePage();
      const announce = vi.spyOn(TestBed.inject(LiveAnnouncer), 'announce');

      mockBridge().emit('page', { kind: 'tabbed', tabId: TAB });
      await ask(fixture, permission);
      announce.mockClear();
      mockBridge().emit('page', { kind: 'tabbed', tabId: 'elsewhere' });
      await settle(fixture);

      expect(find(fixture, 'ori-permission-prompt')).not.toBeNull();
      expect(announce).not.toHaveBeenCalled();
    });
  });

  describe('focus', () => {
    it('stays in a field the person is typing in: the question is announced instead', async () => {
      const fixture = await render();
      const address = need<HTMLInputElement>(fixture, '#address');
      const announce = vi.spyOn(TestBed.inject(LiveAnnouncer), 'announce');
      address.focus();

      // A page chooses the moment it asks. What the person types next must not land in its question.
      await ask(fixture, signIn);

      expect(find(fixture, 'ori-sign-in-prompt')).not.toBeNull();
      expect(document.activeElement).toBe(address);
      expect(announce).toHaveBeenCalledTimes(1);
      expect(announce).toHaveBeenCalledWith(
        'Sign in: staff.radio.example asks for a user name and password. The site says: “Staff area”. Press F6 to answer.',
        'assertive',
        10_000,
      );
    });

    it('moves from the address bar into the sign-in of a page the person just sent the tab to', async () => {
      const fixture = await render();
      const address = need<HTMLInputElement>(fixture, '#address');
      const announce = vi.spyOn(TestBed.inject(LiveAnnouncer), 'announce');
      address.focus();
      // The person typed an address and pressed Enter: the tab is on its way there, by their own doing.
      mockBridge().patchTab(TAB, { pendingUrl: 'https://staff.radio.example/' });

      await ask(fixture, signIn);

      expect(document.activeElement).toBe(need(fixture, 'input[autocomplete="username"]'));
      expect(announce).not.toHaveBeenCalled();
    });

    it('stays in the address bar for any other question, wherever the tab is on its way to', async () => {
      const fixture = await render();
      const address = need<HTMLInputElement>(fixture, '#address');
      address.focus();
      mockBridge().patchTab(TAB, { pendingUrl: 'https://staff.radio.example/' });

      // The page that is still on show asks: that is not what the person is waiting for.
      await ask(fixture, permission);

      expect(document.activeElement).toBe(address);
    });

    it('stays in the window UI for the next question when the one that had it is withdrawn', async () => {
      const fixture = await render();
      // Nowhere to go back to: focus was on nothing in particular when the first question took it.
      (document.activeElement as HTMLElement | null)?.blur();
      await ask(fixture, permission);
      expect(document.activeElement).toBe(need(fixture, 'ori-permission-prompt'));
      const announce = vi.spyOn(TestBed.inject(LiveAnnouncer), 'announce');

      // The page withdraws its question and another takes its place.
      await ask(fixture, external);

      // Handed to the page, focus would have left the new question neither focused nor announced.
      expect(sent('focus:page')).toEqual([]);
      expect(document.activeElement).toBe(need(fixture, 'ori-external-prompt'));
      expect(announce).not.toHaveBeenCalled();
    });

    it('moves into a question when it is in the window UI, and back when the question is put aside', async () => {
      const fixture = await render();
      const reload = need(fixture, '#reload');
      const announce = vi.spyOn(TestBed.inject(LiveAnnouncer), 'announce');
      reload.focus();

      await ask(fixture, permission);
      const question = need(fixture, 'ori-permission-prompt');
      expect(document.activeElement).toBe(question);
      expect(announce).not.toHaveBeenCalled();

      // The question is still in the document when focus leaves it: focus is never dropped on the way.
      escape(question);
      await settle(fixture);
      expect(document.activeElement).toBe(reload);
      expect(sent('focus:page')).toEqual([]);
    });

    it('starts in the user name field of a sign-in', async () => {
      const fixture = await render();
      need(fixture, '#reload').focus();

      await ask(fixture, signIn);

      expect(document.activeElement).toBe(need(fixture, 'input[autocomplete="username"]'));
    });

    it('stays where it is when the person is in the page: the question is announced instead', async () => {
      const fixture = await render();
      const announce = vi.spyOn(TestBed.inject(LiveAnnouncer), 'announce');
      // The keyboard is in the page's own view: this document has no focus at all. jsdom keeps the focus of
      // earlier specs, so the spec says so itself.
      (document.activeElement as HTMLElement | null)?.blur();
      vi.spyOn(document, 'hasFocus').mockReturnValue(false);

      await ask(fixture, external);

      expect(find(fixture, 'ori-external-prompt')).not.toBeNull();
      expect(document.activeElement).toBe(document.body);
      expect(announce).toHaveBeenCalledTimes(1);
      expect(announce).toHaveBeenCalledWith(
        'Open another app? mail.example wants to open this mailto link in another app: mailto:crew@radio.example. Press F6 to answer.',
        'assertive',
        10_000,
      );
    });

    it('says "This file" for a page opened from a file, as the question shows it', async () => {
      const fixture = await render();
      const announce = vi.spyOn(TestBed.inject(LiveAnnouncer), 'announce');
      (document.activeElement as HTMLElement | null)?.blur();
      vi.spyOn(document, 'hasFocus').mockReturnValue(false);

      await ask(fixture, { ...permission, origin: 'file://', rememberable: false });

      expect(announce).toHaveBeenCalledTimes(1);
      expect(announce).toHaveBeenCalledWith(
        'This file wants to: Know your location. Press F6 to answer.',
        'assertive',
        10_000,
      );
    });

    it('goes to the page after an answer', async () => {
      const fixture = await render();
      need(fixture, '#reload').focus();
      await ask(fixture, permission);

      button(fixture, 'Allow').click();
      await settle(fixture);

      expect(sent('focus:page')).toHaveLength(1);
    });

    it('goes to the next question of the tab instead, when there is one', async () => {
      const fixture = await render();
      need(fixture, '#reload').focus();
      await ask(fixture, permission, external);

      button(fixture, 'Block').click();
      await settle(fixture);

      expect(document.activeElement).toBe(need(fixture, 'ori-external-prompt'));
      expect(sent('focus:page')).toEqual([]);
    });

    it('goes back to where it was when the tab changes under a question', async () => {
      const fixture = await render();
      const reload = need(fixture, '#reload');
      reload.focus();
      await ask(fixture, permission);
      expect(document.activeElement).toBe(need(fixture, 'ori-permission-prompt'));

      await mockBridge().invoke('tab:new', { url: 'https://example.com/' });
      await settle(fixture);

      expect(find(fixture, 'ori-permission-prompt')).toBeNull();
      expect(document.activeElement).toBe(reload);
      expect(answers()).toEqual([]);
    });
  });
});

describe('PromptLayer: a yes that comes too soon', () => {
  /** Lets `ms` pass. Change detection runs on timers too, so this is also what renders. */
  const pass = (ms = 50) => vi.advanceTimersByTimeAsync(ms);

  /** The layer with time held still from the moment the question is asked. */
  async function renderAndAsk(...prompts: Prompt[]): Promise<Shown> {
    await TestBed.inject(BrowserState).load();
    const fixture = TestBed.createComponent(Shell);
    await fixture.whenStable();
    vi.useFakeTimers();
    mockBridge().set('prompts', { prompts });
    await pass();
    return fixture;
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('does not count: "Allow" waits half a second from when the question is drawn', async () => {
    const fixture = await renderAndAsk(permission);
    expect(find(fixture, 'ori-permission-prompt')).not.toBeNull();

    // A page asks at the moment the person is about to click there for another reason.
    button(fixture, 'Allow').click();
    await pass(400);
    button(fixture, 'Allow').click();
    await pass(0);

    expect(sent('prompt:permission')).toEqual([]);
    expect(find(fixture, 'ori-permission-prompt')).not.toBeNull();

    await pass(100);
    button(fixture, 'Allow').click();
    await pass();

    expect(sent('prompt:permission')).toEqual([{ id: 'seed-p1', allow: true, remember: false }]);
  });

  it('does not count for "Open" either', async () => {
    const fixture = await renderAndAsk(external);

    button(fixture, 'Open').click();
    await pass(0);
    expect(sent('prompt:external')).toEqual([]);

    await pass(500);
    button(fixture, 'Open').click();
    await pass();
    expect(sent('prompt:external')).toEqual([{ id: 'seed-p3', allow: true }]);
  });

  it('lets a no through at once: nothing is given by it', async () => {
    const fixture = await renderAndAsk(permission, external);

    button(fixture, 'Block').click();
    await pass();
    expect(sent('prompt:permission')).toEqual([{ id: 'seed-p1', allow: false, remember: false }]);

    button(fixture, 'Cancel').click();
    await pass();
    expect(sent('prompt:external')).toEqual([{ id: 'seed-p3', allow: false }]);
  });

  it('starts again for the next question, and for one that is brought back', async () => {
    const fixture = await renderAndAsk(permission, external);
    await pass(600);

    // The first question has waited; the one that follows it has only just been drawn.
    button(fixture, 'Block').click();
    await pass();
    expect(find(fixture, 'ori-external-prompt')).not.toBeNull();
    button(fixture, 'Open').click();
    await pass(0);
    expect(sent('prompt:external')).toEqual([]);

    // Put aside and brought back, it is drawn anew.
    await pass(600);
    const view = TestBed.inject(PromptView);
    view.putAside('seed-p3');
    await pass();
    view.bringBack();
    await pass();
    button(fixture, 'Open').click();
    await pass(0);
    expect(sent('prompt:external')).toEqual([]);

    await pass(500);
    button(fixture, 'Open').click();
    await pass();
    expect(sent('prompt:external')).toEqual([{ id: 'seed-p3', allow: true }]);
  });
});
