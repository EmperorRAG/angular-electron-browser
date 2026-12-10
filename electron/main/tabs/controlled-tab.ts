/**
 * The tab controller's decisions about a tab that automation may control (plan A.7), as pure functions: whose
 * input arrived, whose press lets a page open a window and how that window opens, whether a page is left without
 * its leave question, and whether a page keeps the whole screen. The controller calls them; they are tested
 * without Electron.
 *
 * Pure: plain values in, plain values out.
 */
import type { ControlState, FindState } from '@oriel/contract';

/** Whose press let a page open a window: the person's, automation's, or nobody's within the grace. */
export type PopupVerdict = 'person' | 'agent' | 'blocked';

/**
 * Whose press, within `grace` of `now`, lets a page open a window. When both pressed within it, the later press
 * decides, and the person's when they pressed at the same moment: a window the person may have asked for is
 * never handed to an extension.
 */
export function popupFrom(times: {
  readonly now: number;
  /** When the person last pressed in the page. */
  readonly lastInputAt: number;
  /** When automation last pressed in the page. */
  readonly agentInputAt: number;
  readonly grace: number;
}): PopupVerdict {
  const { now, lastInputAt, agentInputAt, grace } = times;
  const person = now - lastInputAt <= grace;
  const agent = now - agentInputAt <= grace;
  if (agent && (!person || agentInputAt > lastInputAt)) {
    return 'agent';
  }
  return person ? 'person' : 'blocked';
}

/** How a window that a page opens comes in, and to whom it is handed. */
export interface PopupPlacement {
  /** Opened behind the tab on show. */
  readonly background: boolean;
  /** Its page takes the keyboard once it shows. */
  readonly focus: boolean;
  /** The tab whose automation's press opened it (that extension's tab), or `null`: an ordinary tab. */
  readonly opener: string | null;
}

/**
 * After automation's press the window opens in the background, without the keyboard, so that the person's tab on
 * show does not change, and goes to the extension of the tab that pressed. After the person's press it opens as
 * the page asked, and is an ordinary tab.
 */
export function popupPlacement(
  verdict: Exclude<PopupVerdict, 'blocked'>,
  page: { readonly tabId: string; readonly disposition: string },
): PopupPlacement {
  if (verdict === 'agent') {
    return { background: true, focus: false, opener: page.tabId };
  }
  const background = page.disposition === 'background-tab';
  return { background, focus: !background, opener: null };
}

/**
 * How an extension holds a tab of the window (`ControlState.tabs`), read with `Object.hasOwn`; `null`: it holds
 * none.
 */
export function heldAs(control: ControlState, tabId: string): 'opened' | 'handed' | null {
  return Object.hasOwn(control.tabs, tabId) ? (control.tabs[tabId]?.how ?? null) : null;
}

/**
 * A page is left without its leave question in a seeded run, which asks nobody, and in a tab the extension
 * opened itself. A tab the person handed over, and every other, asks the person as before.
 */
export function leaveWithoutAsking(page: {
  readonly seeded: boolean;
  readonly how: 'opened' | 'handed' | null;
}): boolean {
  return page.seeded || page.how === 'opened';
}

/**
 * What becomes of a page that took the whole screen. A page under control is given the screen back at once:
 * nothing it does may take the person's screen, or on macOS move them to another Space.
 */
export function fullscreenVerdict(underControl: boolean): 'keep' | 'give-back' {
  return underControl ? 'give-back' : 'keep';
}

/**
 * A page that was given the whole screen back is on its way out of it until `wait` has passed: it is not shown as
 * having the screen meanwhile. After that, a page that still has it is shown so, with the notice.
 */
export function givingBack(page: {
  /** When it was given the screen back; `null`: it was not. */
  readonly givenBackAt: number | null;
  readonly now: number;
  readonly wait: number;
}): boolean {
  return page.givenBackAt !== null && page.now - page.givenBackAt < page.wait;
}

/**
 * Whether an event the page received is a press, in the sense that lets a page open a window or ask for another
 * app: a button or a finger coming down, or a key going down. Escape does not count: it is how a person, or the
 * browser for them, takes the screen back from a page.
 */
export function isPagePress(input: { readonly type: string; readonly key?: string }): boolean {
  const key = input.type === 'rawKeyDown' || input.type === 'keyDown';
  return input.type === 'mouseDown' || input.type === 'touchEnd' || (key && input.key !== 'Escape');
}

/**
 * Which clock a press moves: automation's own (`agentInputAt`), never the person's (`lastInputAt`), so that an
 * automation press opens no question for another app and takes no full-screen notice away.
 */
export function pressOf(input: {
  readonly type: string;
  readonly key?: string;
  readonly agent: boolean;
}): 'person' | 'agent' | null {
  if (!isPagePress(input)) {
    return null;
  }
  return input.agent ? 'agent' : 'person';
}

/**
 * What becomes of a window whose last tab has gone. Closing a window asks the person while an extension controls it
 * (the command `window.close` is vouched), and a page that closed itself (`window.close()`, which a caller's script
 * can run too) while an extension held its tab or controlled its window asked nobody: the window stays, with a new
 * tab. A tab Oriel closed (`closing`) went through the classes already, and the window closes after it.
 */
export function emptiedWindow(gone: {
  /** Oriel closed the tab: the person's press, a command, or an extension's own tab through its door. */
  readonly closing: boolean;
  /** An extension held the tab, or controlled the window that showed it, when its page went. */
  readonly underControl: boolean;
}): 'close' | 'keep' {
  return !gone.closing && gone.underControl ? 'keep' : 'close';
}

/** A tab gets a door for automation only in a window that is not private, and only where the service is given. */
export function getsDoor(window: {
  readonly private: boolean;
  readonly automation: boolean;
}): boolean {
  return !window.private && window.automation;
}

/**
 * What a seeded run adds to a page's web preferences, at its creation and for every window it opens: its
 * dialogs return at once (`alert`) or say no (`confirm`), and nothing comes to the front (AM-2).
 */
export function dialogPreferences(seeded: boolean): { readonly disableDialogs?: true } {
  return seeded ? { disableDialogs: true } : {};
}

/**
 * The find bar of a page that the extension controlling its window may not see: no count at all, as for a page
 * not searched yet (`searching: 'page'`, which shows nothing), so that neither "1 of 3" nor "No matches" tells it
 * what the page holds. `null`: the page is not hidden, and is searched as ever.
 */
export function hiddenFind(find: FindState, hidden: boolean): FindState | null {
  return hidden ? { query: find.query, activeMatch: 0, totalMatches: 0, searching: 'page' } : null;
}
