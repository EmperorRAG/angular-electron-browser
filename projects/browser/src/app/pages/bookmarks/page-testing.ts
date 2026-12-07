/** What the specs of the Bookmarks page and the Downloads page share. Only specs import it. */
import { LiveAnnouncer } from '@angular/cdk/a11y';
import type { Provider } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MATERIAL_ANIMATIONS } from '@angular/material/core';
import type { InvokeChannel, TabState } from '@oriel/contract';
import { mockBridge } from '../../../testing/mock';
import { BrowserState } from '../../state/browser-state';

/** Menus and dialogs open and close at once, so a spec does not wait for their motion. */
export const NO_MOTION: Provider = {
  provide: MATERIAL_ANIMATIONS,
  useValue: { animationsDisabled: true },
};

/** Stands in for the live announcer and keeps what a page asked it to say, oldest first. */
export function recordAnnouncements(): {
  readonly said: readonly string[];
  readonly provider: Provider;
} {
  const said: string[] = [];
  const announcer = {
    announce: (message: string): Promise<void> => {
      said.push(message);
      return Promise.resolve();
    },
  };
  return { said, provider: { provide: LiveAnnouncer, useValue: announcer } };
}

/** Loads the state from the mock, as the app does before it renders. Resolves with the tab a page is shown in. */
export async function loadState(): Promise<TabState> {
  const state = TestBed.inject(BrowserState);
  await state.load();
  const [tab] = state.tabs();
  if (!tab) {
    throw new Error('The mock starts with one tab');
  }
  return tab;
}

/**
 * Lets requests to the mock, and what a page does with their answers, run their course. Give it the fixture, or
 * the `ApplicationRef` when what is under test is a dialog.
 */
export async function settle(app: { whenStable(): Promise<unknown> }): Promise<void> {
  await app.whenStable();
  await new Promise((resolve) => setTimeout(resolve));
  await app.whenStable();
}

/** Waits for longer than a search field holds its text back before the result is announced. */
export function pauseTyping(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 800));
}

/**
 * Makes the mock's main process refuse one kind of request, as the real one may. Returns a function that makes
 * it accept them again.
 */
export function refuse(channel: InvokeChannel): () => void {
  const bridge = mockBridge();
  const accept = bridge.invoke;
  const invoke = accept.bind(bridge) as (name: InvokeChannel, arg?: unknown) => Promise<unknown>;
  bridge.invoke = ((name: InvokeChannel, arg?: unknown) =>
    name === channel
      ? Promise.reject(new Error(`${channel}: refused`))
      : invoke(name, arg)) as typeof bridge.invoke;
  return () => {
    bridge.invoke = accept;
  };
}

/** What was sent with every request on one channel, oldest first. */
export function sent(channel: InvokeChannel): readonly unknown[] {
  return mockBridge()
    .calls.filter((call) => call.channel === channel)
    .map((call) => call.arg);
}

/** The words of an element as a person reads them: trimmed, with runs of white space as one space. */
export function textOf(element: Element | null | undefined): string {
  return (element?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

/** The name a control goes by: its `aria-label`, or else its words. */
export function nameOf(control: Element): string {
  return control.getAttribute('aria-label') ?? textOf(control);
}

/** The control matching `selector` that goes by `name`. Fails the spec when there is none. */
export function named(root: ParentNode, selector: string, name: string): HTMLElement {
  const controls = [...root.querySelectorAll<HTMLElement>(selector)];
  const found = controls.find((control) => nameOf(control) === name);
  if (!found) {
    const names = controls.map((control) => `"${nameOf(control)}"`).join(', ');
    throw new Error(`Nothing matching ${selector} is named "${name}". There is: ${names}`);
  }
  return found;
}

/** The text field with this label. Fails the spec when there is none. */
export function field(root: ParentNode, label: string): HTMLInputElement {
  const found = [...root.querySelectorAll('input')].find(
    (input) => textOf(input.labels?.[0]) === label,
  );
  if (!found) {
    throw new Error(`There is no field labelled "${label}"`);
  }
  return found;
}

/** Types into a field the way a person does, as far as the page can tell: the value, then the event. */
export function type(input: HTMLInputElement, text: string): void {
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

/** The menu that is open, with its items. Fails the spec when none is. */
export function openMenu(): HTMLElement {
  const menus = document.querySelectorAll<HTMLElement>('.mat-mdc-menu-panel');
  const menu = menus[menus.length - 1];
  if (!menu) {
    throw new Error('No menu is open');
  }
  return menu;
}

/** The dialog that is open. Fails the spec when none is. */
export function openDialog(): HTMLElement {
  const dialog = document.querySelector<HTMLElement>('mat-dialog-container');
  if (!dialog) {
    throw new Error('No dialog is open');
  }
  return dialog;
}

/** The words a control is described by (`aria-describedby`), such as its tooltip. */
export function descriptionOf(control: Element): string {
  return (control.getAttribute('aria-describedby') ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => textOf(document.getElementById(id)))
    .join(' ');
}
