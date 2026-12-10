import { NO_CONTROL } from '@oriel/contract';
import { describe, expect, it, vi } from 'vitest';
import type { AreaAccount, UiMethod, ViewDoor } from '../automation/doors';
import { createReservedMatcher } from '../commands/shortcuts';
import type { Question } from '../extensions/types';
import { createKeyboard } from '../tabs/keyboard';
import type { Size } from './layout';
import {
  answerOf,
  controlOf,
  createUiFocusHold,
  createWindowDoor,
  fittedSize,
  keyAction,
  type KeyState,
  NO_BUTTON,
  NO_WINDOW_CONTROL,
  questionBox,
  type WindowDoorDeps,
  YES_BUTTON,
} from './window-door';

const ACCOUNT: AreaAccount = {
  size: { width: 1280, height: 800 },
  ui: { x: 0, y: 0, width: 1280, height: 800 },
  page: { x: 0, y: 100, width: 1280, height: 700 },
  top: 'page',
  raised: false,
  notice: false,
  owed: false,
};

/** A UI view door that reaches nothing: the door's own rules are what this spec tries. */
function quietUi(): ViewDoor<UiMethod> {
  return {
    protocol: {
      attach: () => 'gone',
      detach: () => undefined,
      attached: false,
      send: () => Promise.reject(new Error('Not in this spec.')),
      onEvent: () => () => undefined,
      onDetached: () => () => undefined,
    },
    size: () => null,
    zoom: () => 1,
    capture: () => Promise.resolve(null),
    input: () => false,
  };
}

/** A window of 1280 by 800 on a work area of 1920 by 1050, with questions that open and close. */
function fakeWindow(options: { fullscreen?: boolean; workArea?: Size } = {}) {
  let size: Size = { width: 1280, height: 800 };
  const questions = new Set<string>();
  let keyboard: 'ui' | 'page' = 'page';
  let modal = false;
  const runCommand = vi.fn();
  const setContentSize = vi.fn((next: Size) => {
    size = next;
  });
  const ask = vi.fn(() => Promise.resolve(null));
  const deps: WindowDoorDeps = {
    windowId: '7',
    ui: quietUi(),
    account: () => ACCOUNT,
    activeTab: () => 'tab-3',
    keyboard: () => keyboard,
    isModal: () => modal,
    asking: () => questions.size > 0,
    runCommand,
    contentSize: () => size,
    workArea: () => options.workArea ?? { width: 1920, height: 1050 },
    isFullScreen: () => options.fullscreen ?? false,
    setContentSize,
    ask,
  };
  return {
    door: createWindowDoor(deps),
    deps,
    questions,
    runCommand,
    setContentSize,
    ask,
    hold(next: 'ui' | 'page') {
      keyboard = next;
    },
    setModal(next: boolean) {
      modal = next;
    },
  };
}

describe('createWindowDoor', () => {
  it('names the window and passes the window’s own answers through', () => {
    const { door, deps, ask } = fakeWindow();
    expect(door.windowId).toBe('7');
    expect(door.ui).toBe(deps.ui);
    expect(door.account()).toBe(ACCOUNT);
    expect(door.activeTab()).toBe('tab-3');
    expect(door.contentSize()).toEqual({ width: 1280, height: 800 });
    expect(door.ask).toBe(ask);
  });

  it('says whether a box of the system’s is open, from the moment it opens until it closes', () => {
    const { door, questions } = fakeWindow();
    expect(door.asking()).toBe(false);
    questions.add('vouched');
    expect(door.asking()).toBe(true);
    questions.add('download');
    questions.delete('vouched');
    expect(door.asking()).toBe(true);
    questions.delete('download');
    expect(door.asking()).toBe(false);
  });

  it('says whether the window UI has something modal open, apart from the boxes', () => {
    const { door, setModal, questions } = fakeWindow();
    questions.add('box');
    expect(door.isModal()).toBe(false);
    setModal(true);
    expect(door.isModal()).toBe(true);
  });

  it('runs a command through the runner, from whoever holds the keyboard', () => {
    const { door, runCommand, hold } = fakeWindow();
    hold('page');
    expect(door.keyboard()).toBe('page');
    door.runCommand('find.open');
    hold('ui');
    door.runCommand('app.quit');
    expect(runCommand.mock.calls).toEqual([
      ['find.open', 'page'],
      ['app.quit', 'ui'],
    ]);
  });

  it('resizes the window and answers the size it has afterwards', () => {
    const { door, setContentSize } = fakeWindow();
    expect(door.resize({ width: 1024, height: 768 })).toEqual({ width: 1024, height: 768 });
    expect(setContentSize).toHaveBeenCalledExactlyOnceWith({ width: 1024, height: 768 });
  });

  it('clamps each side to the limits', () => {
    const { door } = fakeWindow({ workArea: { width: 5000, height: 3000 } });
    expect(door.resize({ width: 100, height: 100 })).toEqual({ width: 480, height: 360 });
    expect(door.resize({ width: 9000, height: 9000 })).toEqual({ width: 3840, height: 2160 });
  });

  it('clamps each side to the display’s work area', () => {
    const { door } = fakeWindow({ workArea: { width: 1440, height: 875 } });
    expect(door.resize({ width: 3000, height: 2000 })).toEqual({ width: 1440, height: 875 });
    expect(door.resize({ width: 1000, height: 2000 })).toEqual({ width: 1000, height: 875 });
  });

  it('leaves a window in full screen as it is', () => {
    const { door, setContentSize } = fakeWindow({ fullscreen: true });
    expect(door.resize({ width: 800, height: 600 })).toEqual({ width: 1280, height: 800 });
    expect(setContentSize).not.toHaveBeenCalled();
  });
});

describe('fittedSize', () => {
  const NOW = { width: 1280, height: 800 };
  const ROOM = { width: 1920, height: 1050 };

  it('rounds a side to whole DIP', () => {
    expect(fittedSize({ width: 1000.4, height: 700.6 }, NOW, ROOM)).toEqual({
      width: 1000,
      height: 701,
    });
  });

  it('keeps the side the window has for one that is not a number', () => {
    expect(fittedSize({ width: Number.NaN, height: Number.POSITIVE_INFINITY }, NOW, ROOM)).toEqual(
      NOW,
    );
  });

  it('keeps to the limits when the work area says nothing of use', () => {
    expect(
      fittedSize({ width: 9000, height: 9000 }, NOW, { width: 0, height: Number.NaN }),
    ).toEqual({
      width: 3840,
      height: 2160,
    });
  });

  it('gives the least size even on a work area smaller than it', () => {
    expect(fittedSize({ width: 400, height: 300 }, NOW, { width: 320, height: 240 })).toEqual({
      width: 480,
      height: 360,
    });
  });
});

describe('the window’s question', () => {
  const QUESTION: Question = {
    message: 'Claude controls this window. Clear browsing data?',
    detail: 'An extension may have pressed this. It happens only if you say so.',
    yes: 'Clear',
    no: 'Cancel',
  };

  it('is a question with yes first and no as the default and as Escape', () => {
    expect(questionBox(QUESTION)).toEqual({
      type: 'question',
      message: QUESTION.message,
      detail: QUESTION.detail,
      buttons: ['Clear', 'Cancel'],
      defaultId: NO_BUTTON,
      cancelId: NO_BUTTON,
      noLink: true,
    });
    expect(YES_BUTTON).toBe(0);
    expect(NO_BUTTON).toBe(1);
  });

  it('has a checkbox, unticked, only when the question has one, and carries the signal', () => {
    const signal = new AbortController().signal;
    expect(questionBox({ ...QUESTION, checkbox: 'Remember for this site' }, signal)).toMatchObject({
      checkboxLabel: 'Remember for this site',
      checkboxChecked: false,
      signal,
    });
    expect(questionBox(QUESTION)).not.toHaveProperty('checkboxLabel');
    expect(questionBox(QUESTION)).not.toHaveProperty('signal');
  });

  it('answers yes for the first button alone, with the checkbox as it was left', () => {
    expect(answerOf({ response: 0, checkboxChecked: true })).toEqual({ yes: true, checked: true });
    expect(answerOf({ response: 1, checkboxChecked: false })).toEqual({
      yes: false,
      checked: false,
    });
    expect(answerOf({ response: 2, checkboxChecked: false })).toEqual({
      yes: false,
      checked: false,
    });
  });

  it('answers nothing for a box the signal took away', () => {
    const controller = new AbortController();
    expect(answerOf({ response: 0, checkboxChecked: false }, controller.signal)).toEqual({
      yes: true,
      checked: false,
    });
    controller.abort();
    expect(answerOf({ response: 1, checkboxChecked: false }, controller.signal)).toBeNull();
    expect(answerOf({ response: 0, checkboxChecked: false }, controller.signal)).toBeNull();
  });
});

describe('keyAction', () => {
  const reserved = createReservedMatcher('mac');
  const key = (over: Partial<Parameters<typeof keyAction>[0]> = {}) => ({
    type: 'keyDown',
    key: 'Escape',
    code: 'Escape',
    shift: false,
    control: false,
    alt: false,
    meta: false,
    ...over,
  });
  const SHIFT_ESCAPE = key({ shift: true });
  const ESCAPE = key();
  const NEW_TAB = key({ key: 't', code: 'KeyT', meta: true });
  const state = (over: Partial<KeyState> = {}): KeyState => ({
    reserved,
    blocked: false,
    fullscreenInUi: false,
    ...over,
  });

  it('stops on Shift+Escape whatever has the keyboard', () => {
    for (const blocked of [false, true]) {
      for (const fullscreenInUi of [false, true]) {
        expect(keyAction(SHIFT_ESCAPE, state({ blocked, fullscreenInUi }))).toEqual({
          kind: 'run',
          id: 'control.stop',
        });
      }
    }
  });

  it('stops on Shift+Escape rather than only give the screen back, while a page has the whole screen', () => {
    expect(keyAction(SHIFT_ESCAPE, state({ fullscreenInUi: true }))).toEqual({
      kind: 'run',
      id: 'control.stop',
    });
  });

  it('gives the screen back on plain Escape in the UI’s view while a page has the whole screen, modal or not', () => {
    expect(keyAction(ESCAPE, state({ fullscreenInUi: true }))).toEqual({
      kind: 'leave-fullscreen',
    });
    expect(keyAction(ESCAPE, state({ fullscreenInUi: true, blocked: true }))).toEqual({
      kind: 'leave-fullscreen',
    });
    expect(keyAction(ESCAPE, state())).toEqual({ kind: 'none' });
  });

  it('runs another reserved command only while nothing has the keyboard', () => {
    expect(keyAction(NEW_TAB, state())).toEqual({ kind: 'run', id: 'tab.new' });
    expect(keyAction(NEW_TAB, state({ blocked: true }))).toEqual({ kind: 'none' });
  });

  it('does nothing with a key being composed: it is the input method’s', () => {
    expect(keyAction({ ...SHIFT_ESCAPE, isComposing: true }, state())).toEqual({ kind: 'none' });
    expect(keyAction({ ...ESCAPE, isComposing: true }, state({ fullscreenInUi: true }))).toEqual({
      kind: 'none',
    });
    expect(keyAction({ ...NEW_TAB, isComposing: true }, state())).toEqual({ kind: 'none' });
  });

  it('does nothing with a key that is no reserved command', () => {
    expect(keyAction(key({ key: 'a', code: 'KeyA' }), state())).toEqual({ kind: 'none' });
    expect(keyAction(key({ type: 'keyUp', shift: true }), state())).toEqual({ kind: 'none' });
  });
});

describe('a window manager given no automation service', () => {
  it('controls nothing', () => {
    expect(NO_WINDOW_CONTROL.seeded).toBe(false);
    expect(NO_WINDOW_CONTROL.control('1')).toBe(NO_CONTROL);
    const unsubscribe = NO_WINDOW_CONTROL.subscribe(() => undefined);
    expect(unsubscribe()).toBeUndefined();
  });
});

describe('the UI’s held-back focus (AM-6)', () => {
  function setUp(focusedAtFirst: boolean) {
    let focused = focusedAtFirst;
    const focusUi = vi.fn();
    const claim = vi.fn();
    const hold = createUiFocusHold({
      windowFocused: () => focused,
      focusUi,
      claim,
      uiHolds: () => true,
    });
    return {
      hold,
      focusUi,
      claim,
      focus: () => {
        focused = true;
        hold.settle();
      },
      blur: () => {
        focused = false;
      },
    };
  }

  it('focuses the UI at once in the window the person works in, and holds nothing', () => {
    const { hold, focusUi, claim } = setUp(true);
    hold.want();
    expect(focusUi).toHaveBeenCalledOnce();
    expect(hold.held()).toBe(false);
    expect(claim).not.toHaveBeenCalled();
  });

  it('focuses nothing while the window is behind, and the UI at the window’s focus, once', () => {
    const { hold, focusUi, claim, focus, blur } = setUp(false);
    hold.want();
    expect(focusUi).not.toHaveBeenCalled();
    expect(hold.held()).toBe(true);
    // The keyboard's bookkeeping is told that the UI is the last wish.
    expect(claim).toHaveBeenCalledOnce();
    focus();
    expect(focusUi).toHaveBeenCalledOnce();
    blur();
    focus();
    expect(focusUi).toHaveBeenCalledOnce();
  });

  it('drops the wish when a page takes the keyboard before the window is focused', () => {
    const { hold, focusUi, focus } = setUp(false);
    hold.want();
    // The page took the keyboard (`onKeyboardEntered`), or a press handed it to the page.
    hold.drop();
    focus();
    expect(focusUi).not.toHaveBeenCalled();
  });

  it('holds no stale wish after a command that focused at once', () => {
    const { hold, focusUi, focus, blur } = setUp(false);
    hold.want();
    focus();
    expect(focusUi).toHaveBeenCalledOnce();
    hold.want();
    expect(focusUi).toHaveBeenCalledTimes(2);
    blur();
    focus();
    expect(focusUi).toHaveBeenCalledTimes(2);
  });

  it('settles nothing while the window is still behind', () => {
    const { hold, focusUi } = setUp(false);
    hold.want();
    hold.settle();
    expect(focusUi).not.toHaveBeenCalled();
    expect(hold.held()).toBe(true);
  });
});

describe('a command’s wish and a page’s, one hold with the keyboard (AM-6)', () => {
  /** A window whose page `a` had the keyboard before it went behind others; wired as `window.ts` wires them. */
  function setUp() {
    const window = { focused: true };
    /** Every view focused, in order: a page's name, or `ui`. */
    const focused: string[] = [];
    const keyboard = createKeyboard<string>({
      windowFocused: () => window.focused,
      focusPage: (page) => focused.push(page),
      // The tab controller hands the keyboard to the UI later, through `onKeyboardLeft`.
      focusUi: () => focused.push('ui (left)'),
      afterThisMoment: () => undefined,
    });
    const hold = createUiFocusHold({
      windowFocused: () => window.focused,
      focusUi: () => focused.push('ui'),
      claim: () => keyboard.wantUi(),
      uiHolds: () => keyboard.held() === null,
    });
    keyboard.shown('a');
    keyboard.pageFocused('a');
    window.focused = false;
    return {
      keyboard,
      hold,
      focused,
      /** The window comes forward: as its `focus` does, the keyboard's own settle, then the hold's. */
      focus: () => {
        window.focused = true;
        keyboard.settle();
        hold.settle();
      },
    };
  }

  it('a command, then a page: nothing is focused while the window is behind, then the page', () => {
    const { keyboard, hold, focused, focus } = setUp();
    hold.want();
    keyboard.focus('a');
    expect(focused).toEqual([]);
    focus();
    expect(focused).toEqual(['a']);
    expect(keyboard.held()).toBe('a');
    expect(hold.held()).toBe(false);
  });

  it('a page, then a command: nothing is focused while the window is behind, then the UI', () => {
    const { keyboard, hold, focused, focus } = setUp();
    keyboard.focus('a');
    hold.want();
    expect(focused).toEqual([]);
    focus();
    expect(focused).toEqual(['ui']);
    expect(keyboard.held()).toBeNull();
    expect(hold.held()).toBe(false);
  });

  it('a command, a page, then a command again: the UI', () => {
    const { keyboard, hold, focused, focus } = setUp();
    hold.want();
    keyboard.focus('a');
    hold.want();
    expect(focused).toEqual([]);
    focus();
    expect(focused).toEqual(['ui']);
  });

  it('a page, a command, then another page on show: that page', () => {
    const { keyboard, hold, focused, focus } = setUp();
    keyboard.focus('a');
    hold.want();
    keyboard.shown('b');
    keyboard.focus('b');
    expect(focused).toEqual([]);
    focus();
    expect(focused).toEqual(['b']);
  });

  it('a page, then the system hands the UI the keyboard (a view destroyed): the page, and no command was wished', () => {
    const { keyboard, hold, focused, focus } = setUp();
    keyboard.focus('a');
    // The window's `ui.webContents.on('focus')`, through `keyboardInUi`: the system's report, no wish.
    keyboard.uiFocused();
    expect(focused).toEqual([]);
    focus();
    expect(focused).toEqual(['a']);
    expect(hold.held()).toBe(false);
  });

  it('hands nothing on twice: a second focus of the window focuses nothing more', () => {
    const { keyboard, hold, focused, focus } = setUp();
    keyboard.focus('a');
    hold.want();
    focus();
    focus();
    expect(focused).toEqual(['ui']);
  });

  it('in the window the person works in, each wish is carried out at once, in order', () => {
    const { keyboard, hold, focused, focus } = setUp();
    focus();
    hold.want();
    keyboard.focus('a');
    hold.want();
    expect(focused).toEqual(['ui', 'a', 'ui']);
  });
});

describe('controlOf', () => {
  it('reads the automation service it is given, with the run’s seeded', () => {
    const automation = {
      windowOpened: vi.fn(),
      windowGone: vi.fn(),
      control: vi.fn(() => NO_CONTROL),
      subscribe: vi.fn(() => () => undefined),
      stop: vi.fn(),
    };
    const control = controlOf(automation, true);
    expect(control.seeded).toBe(true);
    expect(controlOf(automation, false).seeded).toBe(false);
    const door = { windowId: '7' } as Parameters<typeof control.windowOpened>[0];
    control.windowOpened(door);
    expect(automation.windowOpened).toHaveBeenCalledWith(door);
    control.windowGone('7');
    expect(automation.windowGone).toHaveBeenCalledWith('7');
    expect(control.control('7')).toBe(NO_CONTROL);
    const listener = (): void => undefined;
    control.subscribe(listener);
    expect(automation.subscribe).toHaveBeenCalledWith(listener);
    control.stop();
    expect(automation.stop).toHaveBeenCalledWith(undefined);
    control.stop('ext');
    expect(automation.stop).toHaveBeenCalledWith('ext');
  });
});
