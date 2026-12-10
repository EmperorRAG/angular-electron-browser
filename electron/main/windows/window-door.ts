/**
 * The window's seam for automation (plan A.7), pure: the `WindowDoor` a window that is not private hands the
 * automation service, built from plain functions the window gives; what the window's question in a box of the
 * system's is made of; and the decision of the key path, which Stop is never refused by. `window.ts` joins them to
 * Electron.
 */
import { type CommandId, type ControlState, NO_CONTROL } from '@oriel/contract';
import type { Automation } from '../automation/automation';
import type {
  AreaAccount,
  CommandOutcome,
  UiMethod,
  ViewDoor,
  WindowDoor,
} from '../automation/doors';
import { AUTOMATION_LIMITS } from '../../extension-host/api-automation';
import type { KeyInput } from '../commands/key-match';
import type { Ask, Question } from '../extensions/types';
import { isEscapeDown } from './fullscreen-notice';
import type { Size } from './layout';

/** What the window manager and each window read of the automation service. */
export type WindowControl = Pick<
  Automation,
  'windowOpened' | 'windowGone' | 'control' | 'subscribe' | 'stop'
> & {
  /** A seeded run (`ORIEL_AUTOMATION_SEED`, unpackaged only). */
  readonly seeded: boolean;
};

/**
 * Whether closing tab `id` leaves the window without a tab, which closes the window (the tab controller's
 * `onEmpty`): while an extension controls the window, that close is vouched as the command "Close window" is.
 */
export function closesWindow(
  tabs: { state(): { readonly tabs: readonly { readonly id: string }[] } },
  id: string,
): boolean {
  const list = tabs.state().tabs;
  return list.length === 1 && list[0]?.id === id;
}

/** Controls nothing: what a window manager that is given no automation service uses. */
export const NO_WINDOW_CONTROL: WindowControl = {
  seeded: false,
  windowOpened: () => undefined,
  windowGone: () => undefined,
  control: (): ControlState => NO_CONTROL,
  subscribe: () => () => undefined,
  stop: () => undefined,
};

/**
 * The automation service as the windows read it, for a run that is seeded or not: what the window manager uses
 * when it is given no `control`, over the services' own automation service, so that Stop always reaches it and
 * the gate, `WindowState.control` and the Extensions page read one source. `main.ts` passes the run's `seeded`.
 */
export function controlOf(
  automation: Pick<Automation, 'windowOpened' | 'windowGone' | 'control' | 'subscribe' | 'stop'>,
  seeded: boolean,
): WindowControl {
  return {
    seeded,
    windowOpened: (door) => automation.windowOpened(door),
    windowGone: (windowId) => automation.windowGone(windowId),
    control: (windowId) => automation.control(windowId),
    subscribe: (listener) => automation.subscribe(listener),
    stop: (extensionId) => automation.stop(extensionId),
  };
}

/**
 * A command's wish for the window UI's keyboard (`sendCommand`), held back while the window is behind others
 * (AM-6: focusing a view there brings Oriel and the window to the front). The window hands it on at its `focus`,
 * after the keyboard's own `settle`, and only while it is still the last word on the keyboard. It is one hold with
 * the tab controller's keyboard (`tabs/keyboard.ts`), which holds a page's wish back in the same way, and the later
 * of the two wishes wins:
 *
 * - a wish held back names the window UI in the keyboard's bookkeeping (`claim`), which drops a page the keyboard
 *   held back for its own `settle`;
 * - a page wished the keyboard after it (or one that takes it, a press that hands it to the page) names that page
 *   there, and the wish is not handed on (`uiHolds`); the UI that already has the keyboard drops it too.
 */
export interface UiFocusHold {
  /** A command wants the UI's keyboard: given at once in the window the person works in, else held. */
  want(): void;
  /** The keyboard went elsewhere, or the UI has it already: what was held is dropped. */
  drop(): void;
  /** The window is the one the person works in now: hands on what was held. */
  settle(): void;
  /** A wish is held. */
  held(): boolean;
}

export interface UiFocusHoldDeps {
  readonly windowFocused: () => boolean;
  readonly focusUi: () => void;
  /**
   * A wish held back: the keyboard's bookkeeping names the window UI from now (`TabController.keyboardWantsUi`,
   * which drops the page the keyboard held back). Focuses nothing.
   */
  readonly claim: () => void;
  /** The keyboard's bookkeeping still names the window UI: no page was wished the keyboard, or took it, since. */
  readonly uiHolds: () => boolean;
}

export function createUiFocusHold(deps: UiFocusHoldDeps): UiFocusHold {
  let owed = false;
  return {
    want() {
      if (deps.windowFocused()) {
        owed = false;
        deps.focusUi();
      } else {
        owed = true;
        deps.claim();
      }
    },
    drop() {
      owed = false;
    },
    settle() {
      if (owed && deps.windowFocused()) {
        owed = false;
        // A page wished the keyboard later: the keyboard's own `settle` has handed it on already.
        if (deps.uiHolds()) {
          deps.focusUi();
        }
      }
    },
    held: () => owed,
  };
}

/** Who keeps the keyboard, as `WindowDoor.keyboard()` and the command runner name it. */
export type KeyboardHolder = 'ui' | 'page';

export interface WindowDoorDeps {
  readonly windowId: string;
  readonly ui: ViewDoor<UiMethod>;
  account(): AreaAccount;
  activeTab(): string | null;
  /** Who holds the keyboard by Oriel's own bookkeeping (`TabController.keyboardHolder()`). */
  keyboard(): KeyboardHolder;
  /** A menu or a dialog of the window UI has the keyboard (the window's `modal` flag). */
  isModal(): boolean;
  /** A box of the system's is open on the window. */
  asking(): boolean;
  /** The command runner, with who holds the keyboard as where it came from. */
  runCommand(id: CommandId, from: KeyboardHolder): CommandOutcome;
  /** The window's content size, in DIP. */
  contentSize(): Size;
  /** The work area of the display the window is on, in DIP. */
  workArea(): Size;
  isFullScreen(): boolean;
  setContentSize(size: Size): void;
  readonly ask: Ask;
}

/** One side within the limits and the work area. A side that is not a number keeps what the window has. */
function side(wanted: number, now: number, min: number, max: number, room: number): number {
  if (!Number.isFinite(wanted)) {
    return now;
  }
  const most = Math.min(max, Number.isFinite(room) && room > 0 ? Math.floor(room) : max);
  return Math.max(min, Math.min(most, Math.round(wanted)));
}

/** The size a window is given for `wanted`: each side within `AUTOMATION_LIMITS.window` and the work area. */
export function fittedSize(wanted: Size, now: Size, room: Size): Size {
  const { min, max } = AUTOMATION_LIMITS.window;
  return {
    width: side(wanted.width, now.width, min.width, max.width, room.width),
    height: side(wanted.height, now.height, min.height, max.height, room.height),
  };
}

export function createWindowDoor(deps: WindowDoorDeps): WindowDoor {
  return {
    windowId: deps.windowId,
    ui: deps.ui,
    account: () => deps.account(),
    activeTab: () => deps.activeTab(),
    keyboard: () => deps.keyboard(),
    isModal: () => deps.isModal(),
    asking: () => deps.asking(),
    // As the application menu's row runs it: through the runner, which asks for a vouched command. The automation
    // service never asks a second time.
    runCommand: (id: CommandId) => deps.runCommand(id, deps.keyboard()),
    contentSize: () => deps.contentSize(),
    resize(size) {
      // A window in full screen keeps the screen's size: leaving it would move the person's Space.
      if (!deps.isFullScreen()) {
        deps.setContentSize(fittedSize(size, deps.contentSize(), deps.workArea()));
      }
      return deps.contentSize();
    },
    ask: deps.ask,
  };
}

/** The buttons of the window's question: the first is yes, the second no, and the default. */
export const YES_BUTTON = 0;
export const NO_BUTTON = 1;

/**
 * The options of the box of the system's the window asks with (`dialog.showMessageBox`, with the window as its
 * parent: `signal` does not work on macOS without one). No is the default and what Escape chooses; a box asked
 * without a checkbox shows none.
 */
export function questionBox(question: Question, signal?: AbortSignal) {
  return {
    type: 'question' as const,
    message: question.message,
    detail: question.detail,
    buttons: [question.yes, question.no],
    defaultId: NO_BUTTON,
    cancelId: NO_BUTTON,
    noLink: true,
    ...(question.checkbox === undefined
      ? {}
      : { checkboxLabel: question.checkbox, checkboxChecked: false }),
    ...(signal === undefined ? {} : { signal }),
  };
}

/** The person's answer to the box, or `null` when it was taken away (the signal aborted, before or during). */
export function answerOf(
  result: { readonly response: number; readonly checkboxChecked: boolean },
  signal?: AbortSignal,
): { readonly yes: boolean; readonly checked: boolean } | null {
  if (signal?.aborted === true) {
    return null;
  }
  return { yes: result.response === YES_BUTTON, checked: result.checkboxChecked };
}

/** What the window's state says about a key, for `keyAction`. */
export interface KeyState {
  /** The reserved command the key stands for (`createReservedMatcher`), if any. */
  readonly reserved: (input: KeyInput) => CommandId | undefined;
  /** A menu or a dialog of the UI, or a box of the system's, has the keyboard. */
  readonly blocked: boolean;
  /** The key reached the window UI's view while a page has the whole screen. */
  readonly fullscreenInUi: boolean;
}

export type KeyAction =
  | { readonly kind: 'run'; readonly id: CommandId }
  | { readonly kind: 'leave-fullscreen' }
  | { readonly kind: 'none' };

/**
 * What the window does with a key before the page or the UI sees it. A key being composed is the input method's,
 * always. Stop (`control.stop`) runs whatever is open, and before the full-screen notice's Escape, so that
 * Shift+Escape stops rather than only giving the screen back (`isEscapeDown` reads no modifier). Escape in the
 * UI's view gives back the screen a page has. Any other reserved command waits while something has the keyboard.
 */
export function keyAction(
  input: KeyInput & { readonly isComposing?: boolean },
  state: KeyState,
): KeyAction {
  if (input.isComposing === true) {
    return { kind: 'none' };
  }
  const id = state.reserved(input);
  if (id === 'control.stop') {
    return { kind: 'run', id };
  }
  if (state.fullscreenInUi && isEscapeDown(input)) {
    return { kind: 'leave-fullscreen' };
  }
  if (state.blocked || id === undefined) {
    return { kind: 'none' };
  }
  return { kind: 'run', id };
}
