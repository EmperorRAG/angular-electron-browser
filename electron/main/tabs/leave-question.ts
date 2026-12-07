/**
 * The words of the one question the browser asks in a native dialog: a page holds work that is not saved
 * (`beforeunload`) and is about to be left or closed. Pure: the window turns this into a message box.
 */
export interface LeaveQuestion {
  readonly message: string;
  readonly detail: string;
  /** The first button lets the page go. The second keeps it, and is the one Enter and Escape choose. */
  readonly buttons: readonly [leave: string, stay: string];
}

/** The button that lets the page go; any other answer keeps it. */
export const LEAVE_BUTTON = 0;
/** The button that keeps the page: the default, so that a key pressed in haste loses nothing. */
export const STAY_BUTTON = 1;

const NAME_LENGTH = 60;
// Line breaks and other control characters, and the marks that turn the direction of text around.
const UNSAFE = /[\p{Cc}\p{Zl}\p{Zp}\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]+/gu;

export function leaveQuestion(page: {
  readonly title: string;
  readonly closing: boolean;
}): LeaveQuestion {
  const name = pageName(page.title);
  return {
    message: page.closing ? 'Close this tab?' : 'Leave this page?',
    detail: name
      ? `Changes you made on “${name}” may not be saved.`
      : 'Changes you made on this page may not be saved.',
    buttons: page.closing ? ['Close tab', 'Keep tab open'] : ['Leave page', 'Stay on page'],
  };
}

/** A page's title as one short line. A page chooses its title; it must not get to rewrite the question with it. */
function pageName(title: string): string {
  const line = title.replace(UNSAFE, ' ').replace(/\s+/gu, ' ').trim();
  const characters = [...line];
  return characters.length > NAME_LENGTH
    ? `${characters.slice(0, NAME_LENGTH).join('').trimEnd()}…`
    : line;
}
