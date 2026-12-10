import { describe, expect, it } from 'vitest';
import { type ControlState, NO_CONTROL } from '@oriel/contract';
import {
  dialogPreferences,
  emptiedWindow,
  fullscreenVerdict,
  getsDoor,
  givingBack,
  heldAs,
  hiddenFind,
  isPagePress,
  leaveWithoutAsking,
  popupFrom,
  popupPlacement,
  pressOf,
} from './controlled-tab';

const GRACE = 5_000;
const NOW = 1_000_000;

describe("automation's input apart from the person's", () => {
  it.each([
    ['the person pressed', NOW - 100, 0, 'person'],
    ['automation pressed', 0, NOW - 100, 'agent'],
    ['both, automation later', NOW - 300, NOW - 100, 'agent'],
    ['both, the person later', NOW - 100, NOW - 300, 'person'],
    ['both at the same moment', NOW - 100, NOW - 100, 'person'],
    ['neither', 0, 0, 'blocked'],
    ['the person, past the grace', NOW - GRACE - 1, 0, 'blocked'],
    ['automation, past the grace', 0, NOW - GRACE - 1, 'blocked'],
    ['automation past the grace, the person within it', NOW - 10, NOW - GRACE - 1, 'person'],
    ['the person past the grace, automation within it', NOW - GRACE - 1, NOW - 10, 'agent'],
    ['both just at the grace', NOW - GRACE, NOW - GRACE, 'person'],
  ] as const)('lets a page open a window: %s', (_case, lastInputAt, agentInputAt, verdict) => {
    expect(popupFrom({ now: NOW, lastInputAt, agentInputAt, grace: GRACE })).toBe(verdict);
  });

  it("moves the person's clock for the person's press, and automation's for automation's", () => {
    expect(pressOf({ type: 'mouseDown', agent: false })).toBe('person');
    expect(pressOf({ type: 'mouseDown', agent: true })).toBe('agent');
    expect(pressOf({ type: 'rawKeyDown', key: 'a', agent: true })).toBe('agent');
    expect(pressOf({ type: 'keyDown', key: 'Enter', agent: false })).toBe('person');
    expect(pressOf({ type: 'touchEnd', agent: false })).toBe('person');
  });

  it('counts no move, release, wheel or Escape as a press', () => {
    for (const agent of [false, true]) {
      expect(pressOf({ type: 'mouseMove', agent })).toBeNull();
      expect(pressOf({ type: 'mouseUp', agent })).toBeNull();
      expect(pressOf({ type: 'mouseWheel', agent })).toBeNull();
      expect(pressOf({ type: 'keyUp', key: 'a', agent })).toBeNull();
      expect(pressOf({ type: 'char', key: 'a', agent })).toBeNull();
      expect(pressOf({ type: 'rawKeyDown', key: 'Escape', agent })).toBeNull();
    }
    expect(isPagePress({ type: 'rawKeyDown' })).toBe(true);
  });
});

describe('a window opened from a controlled tab', () => {
  it("opens in the background, without the keyboard, as the pressing tab's after automation's press", () => {
    expect(popupPlacement('agent', { tabId: 'tab-3', disposition: 'foreground-tab' })).toEqual({
      background: true,
      focus: false,
      opener: 'tab-3',
    });
    expect(popupPlacement('agent', { tabId: 'tab-3', disposition: 'new-window' })).toEqual({
      background: true,
      focus: false,
      opener: 'tab-3',
    });
  });

  it("opens as the page asked, with the person's focus and no opener, after the person's press", () => {
    expect(popupPlacement('person', { tabId: 'tab-3', disposition: 'foreground-tab' })).toEqual({
      background: false,
      focus: true,
      opener: null,
    });
    expect(popupPlacement('person', { tabId: 'tab-3', disposition: 'background-tab' })).toEqual({
      background: true,
      focus: false,
      opener: null,
    });
  });
});

describe('the leave question', () => {
  const control: ControlState = {
    tabs: {
      'tab-1': { holder: { extensionId: 'x', name: 'X' }, how: 'opened', acting: false },
      'tab-2': { holder: { extensionId: 'x', name: 'X' }, how: 'handed', acting: true },
    },
    window: null,
    stopped: [],
  };

  it('reads how a tab is held, by its own key alone', () => {
    expect(heldAs(control, 'tab-1')).toBe('opened');
    expect(heldAs(control, 'tab-2')).toBe('handed');
    expect(heldAs(control, 'tab-9')).toBeNull();
    expect(heldAs(control, 'toString')).toBeNull();
    expect(heldAs(control, '__proto__')).toBeNull();
    expect(heldAs(NO_CONTROL, 'tab-1')).toBeNull();
  });

  it('is skipped in a seeded run, whatever the tab', () => {
    expect(leaveWithoutAsking({ seeded: true, how: null })).toBe(true);
    expect(leaveWithoutAsking({ seeded: true, how: 'handed' })).toBe(true);
    expect(leaveWithoutAsking({ seeded: true, how: 'opened' })).toBe(true);
  });

  it('is skipped for a tab the extension opened', () => {
    expect(leaveWithoutAsking({ seeded: false, how: heldAs(control, 'tab-1') })).toBe(true);
  });

  it('is asked for a tab the person handed over, and for an ordinary one', () => {
    expect(leaveWithoutAsking({ seeded: false, how: heldAs(control, 'tab-2') })).toBe(false);
    expect(leaveWithoutAsking({ seeded: false, how: heldAs(control, 'tab-9') })).toBe(false);
  });
});

describe('the screen given back', () => {
  it('gives the whole screen back at once for a page under control', () => {
    expect(fullscreenVerdict(true)).toBe('give-back');
  });

  it('lets any other page keep it', () => {
    expect(fullscreenVerdict(false)).toBe('keep');
  });

  it('does not show a page given back as having the screen while it leaves, and shows it so if it stays', () => {
    const wait = 1_000;
    expect(givingBack({ givenBackAt: NOW, now: NOW, wait })).toBe(true);
    expect(givingBack({ givenBackAt: NOW, now: NOW + 999, wait })).toBe(true);
    expect(givingBack({ givenBackAt: NOW, now: NOW + 1_000, wait })).toBe(false);
    // A page that was not given back is shown as it is.
    expect(givingBack({ givenBackAt: null, now: NOW, wait })).toBe(false);
  });
});

describe('doors and dialogs', () => {
  it('makes a door only in a window that is not private, and only where the service is given', () => {
    expect(getsDoor({ private: false, automation: true })).toBe(true);
    expect(getsDoor({ private: true, automation: true })).toBe(false);
    expect(getsDoor({ private: false, automation: false })).toBe(false);
    expect(getsDoor({ private: true, automation: false })).toBe(false);
  });

  it('turns dialogs off in a seeded run alone (AM-2)', () => {
    expect(dialogPreferences(true)).toEqual({ disableDialogs: true });
    expect(dialogPreferences(false)).toEqual({});
  });
});

describe('a window whose last tab has gone', () => {
  it('stays when the page closed itself under an extension’s control', () => {
    expect(emptiedWindow({ closing: false, underControl: true })).toBe('keep');
  });

  it('closes after a tab Oriel closed, which went through the classes, and after a page no extension controlled', () => {
    expect(emptiedWindow({ closing: true, underControl: true })).toBe('close');
    expect(emptiedWindow({ closing: true, underControl: false })).toBe('close');
    expect(emptiedWindow({ closing: false, underControl: false })).toBe('close');
  });
});

describe('hiddenFind (final review, F2)', () => {
  const find = { query: 'plain page', activeMatch: 1, totalMatches: 3, searching: false } as const;

  it('shows no count for a page the controller may not see: neither "1 of 3" nor "No matches"', () => {
    expect(hiddenFind(find, true)).toEqual({
      query: 'plain page',
      activeMatch: 0,
      totalMatches: 0,
      searching: 'page',
    });
    expect(hiddenFind({ ...find, totalMatches: 0, activeMatch: 0 }, true)).toEqual(
      hiddenFind(find, true),
    );
  });

  it('leaves a page that is not hidden to be searched', () => {
    expect(hiddenFind(find, false)).toBeNull();
  });
});
