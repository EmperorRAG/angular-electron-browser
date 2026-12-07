import { LiveAnnouncer } from '@angular/cdk/a11y';
import { Component } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { Prompt } from '@oriel/contract';
import { mockBridge } from '../../../testing/mock';
import { BrowserState } from '../../state/browser-state';
import { PromptView } from '../../state/prompt-view';
import { PromptLayer } from './prompt-layer';

/** The layer where the shell puts it: inside the page area, with the chrome beside it. */
@Component({
  imports: [PromptLayer],
  template: `
    <button id="reload" type="button">Reload</button>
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
  // The document is shared by every spec: a spy on it must not outlive the spec that made it.
  afterEach(() => vi.restoreAllMocks());

  it('is a pane of its own, and empty until a page asks', async () => {
    const fixture = await render();

    expect(need(fixture, 'ori-prompt-layer').getAttribute('data-ori-pane')).toBe('prompt');
    expect(find(fixture, '[role="dialog"]')).toBeNull();
    expect(sent('layout:overlay')).toEqual([]);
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

  describe('a sign-in', () => {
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

  describe('focus', () => {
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
