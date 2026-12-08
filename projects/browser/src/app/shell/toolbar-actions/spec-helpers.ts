/** What the specs of the toolbar's actions share. Only specs import this file. */
import type { Provider } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MATERIAL_ANIMATIONS } from '@angular/material/core';
import type { TabState } from '@oriel/contract';
import { mockBridge } from '../../../testing/mock';
import { BrowserState } from '../../state/browser-state';
import { ToolbarActions } from './toolbar-actions';

/** The one tab a spec starts with. It shows the New tab page. */
export const TAB = 'mock-1';
/** A web page that has no bookmark. */
export const PAGE = 'https://example.com/page';

/**
 * For specs that close a Material menu. A menu leaves the document when its closing animation ends, and this
 * document runs no animations, so without this it would never leave.
 */
export const NO_ANIMATIONS: Provider = {
  provide: MATERIAL_ANIMATIONS,
  useValue: { animationsDisabled: true },
};

/** Renders the actions against the mock's first snapshot. The actions need the toolbar around them. */
export async function renderActions(): Promise<ComponentFixture<ToolbarActions>> {
  await TestBed.inject(BrowserState).load();
  const fixture = TestBed.createComponent(ToolbarActions);
  await fixture.whenStable();
  return fixture;
}

/**
 * Waits until the mock has answered what the UI asked and the UI has rendered the answer. An answer arrives a
 * few promise turns after the request, so one turn of the event loop lets all of them through.
 */
export async function settle(fixture: ComponentFixture<unknown>): Promise<void> {
  await fixture.whenStable();
  await new Promise<void>((resolve) => setTimeout(resolve));
  await fixture.whenStable();
}

/** Puts a web page in the spec's tab. */
export async function showWebPage(fixture: ComponentFixture<unknown>, url = PAGE): Promise<void> {
  await mockBridge().invoke('nav:go', { id: TAB, url });
  await settle(fixture);
}

export async function patchTab(
  fixture: ComponentFixture<unknown>,
  patch: Partial<TabState>,
): Promise<void> {
  mockBridge().patchTab(TAB, patch);
  await settle(fixture);
}

/** The names of the toolbar's buttons, in the order they are drawn. */
export function actionNames(fixture: ComponentFixture<ToolbarActions>): (string | null)[] {
  const host: HTMLElement = fixture.nativeElement;
  return [...host.querySelectorAll('button')].map((button) => button.getAttribute('aria-label'));
}

/** The toolbar's button with this exact name. */
export function action(fixture: ComponentFixture<ToolbarActions>, name: string): HTMLButtonElement {
  const host: HTMLElement = fixture.nativeElement;
  const found = [...host.querySelectorAll('button')].find(
    (button) => button.getAttribute('aria-label') === name,
  );
  if (!found) {
    throw new Error(`No action named "${name}". There are: ${actionNames(fixture).join(', ')}`);
  }
  return found;
}

/** What is open over the window: the one element that matches, or `null`. Overlays are drawn in the body. */
export function overlay<E extends Element = HTMLElement>(selector: string): E | null {
  return document.querySelector<E>(`.cdk-overlay-container ${selector}`);
}

/** The button or menu item in an overlay whose text or name is exactly this. */
export function overlayButton(text: string): HTMLButtonElement {
  const buttons = [
    ...document.querySelectorAll<HTMLButtonElement>('.cdk-overlay-container button'),
  ];
  const found = buttons.find(
    (button) => button.getAttribute('aria-label') === text || button.textContent?.trim() === text,
  );
  if (!found) {
    throw new Error(`Nothing open has a button "${text}".`);
  }
  return found;
}

/** Presses Escape where a person's key press goes: on what has focus, from where it bubbles to the document. */
export function pressEscape(): void {
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true }),
  );
}

/** The channels the UI has asked the main process on, oldest first, with what it sent. */
export function callsTo(channel: string): unknown[] {
  return mockBridge()
    .calls.filter((call) => call.channel === channel)
    .map((call) => call.arg);
}
