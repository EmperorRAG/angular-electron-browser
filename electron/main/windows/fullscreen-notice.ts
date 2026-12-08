/**
 * The notice a person gets when a page takes the whole screen: whose page it is, and that Escape gives the
 * screen back. Without it nothing on the screen is the browser's, and a page could draw a browser of its own
 * there: an address bar, a padlock, a question.
 *
 * It shows from the moment the page has the screen, and goes at the person's next press in that page, of a key
 * or of a pointer, or at a pointer press on the notice itself. No clock takes it away: someone who looks
 * elsewhere for a minute still finds it.
 *
 * A key that reaches the window UI's view is no such press. The keyboard is there only when it was in the
 * window's own parts as the page took the screen (a page may take it for some seconds after a press, and the
 * person had gone on to the address field): what is typed then was never meant for that page, takes no notice
 * away and hands the page no keyboard. Escape gives the screen back from there too (`isEscapeDown`).
 *
 * Pure: it is told the time, and told of each press.
 */

/**
 * A press this soon after the page took the screen is taken for part of what asked for it: the second press of
 * a double click, a key struck twice. It goes to the page as any other, and the notice stays.
 */
export const NOTICE_GRACE_MS = 500;

/** What of an input event says whether it is a press: Electron's `InputEvent`, as far as it is read here. */
export interface PressInput {
  readonly type: string;
  /** `isautorepeat` among them: a key that is held down sends itself again and again. */
  readonly modifiers?: readonly string[];
}

/** The kinds of input event that are a key going down. Chromium reports one as `rawKeyDown`. */
const KEY_PRESSES: ReadonlySet<string> = new Set(['rawKeyDown', 'keyDown']);

/**
 * The kinds of input event that are the start of a press with a pointer: a button, a finger, a pen. Chromium
 * reports a touch more than once (`touchStart`, then `gestureTapDown`): each alone is enough.
 */
const POINTER_PRESSES: ReadonlySet<string> = new Set([
  'mouseDown',
  'pointerDown',
  'touchStart',
  'gestureTapDown',
]);

/** Whether an input event is a person pressing a button, or putting down a finger or a pen. */
export function isPointerPress(input: PressInput): boolean {
  return POINTER_PRESSES.has(input.type);
}

/**
 * Whether an input event is a person pressing something: not a key coming up, not a pointer that moves, and not
 * a key that repeats because it is still down. The key that asked for the screen may be held long after the
 * first half second, and is one press however long it lasts.
 */
export function isPress(input: PressInput): boolean {
  return (
    isPointerPress(input) ||
    (KEY_PRESSES.has(input.type) && input.modifiers?.includes('isautorepeat') !== true)
  );
}

/** What of a key says whether it is Escape going down: Electron's `Input`, as far as it is read here. */
export interface KeyInput {
  readonly type: string;
  readonly key: string;
  readonly isComposing?: boolean;
}

/**
 * Whether a key is Escape going down, the key the notice names. From a page that has the screen and the
 * keyboard, Chromium takes it and gives the screen back by itself. With the keyboard in the window UI's view
 * nothing would: whoever hears of the key there gives the screen back for it.
 */
export function isEscapeDown(input: KeyInput): boolean {
  return input.type === 'keyDown' && input.key === 'Escape' && input.isComposing !== true;
}

export interface FullscreenNotice {
  /** The page on show took the whole screen at `at`: the notice shows from now. */
  enter(at: number): void;
  /** The page gave the screen back, or is gone: there is nothing to give notice of. */
  leave(): void;
  /**
   * The person pressed a key or a pointer at `at`, in the page or on the notice. `true`: the notice went away
   * with it.
   */
  press(at: number): boolean;
  readonly showing: boolean;
}

/** `at` is a clock that only goes forward (`performance.now()`), in milliseconds. */
export function createFullscreenNotice(): FullscreenNotice {
  let since: number | null = null;
  return {
    get showing() {
      return since !== null;
    },
    enter(at) {
      since = at;
    },
    leave() {
      since = null;
    },
    press(at) {
      if (since === null || at - since < NOTICE_GRACE_MS) {
        return false;
      }
      since = null;
      return true;
    },
  };
}
