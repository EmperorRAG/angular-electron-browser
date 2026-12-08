import { quotable } from '@oriel/contract';

/**
 * The words of the question the browser asks, in a native dialog, when a page holds work that is not saved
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

/** A page chooses its title, and the question quotes it: this much of it, as `quotable` gives it. */
const NAME_LENGTH = 60;

export function leaveQuestion(page: {
  readonly title: string;
  readonly closing: boolean;
}): LeaveQuestion {
  // On one line, without the marks that turn text around or end a quotation: the page must not get to rewrite
  // the question with its title.
  const name = quotable(page.title, NAME_LENGTH);
  return {
    message: page.closing ? 'Close this tab?' : 'Leave this page?',
    detail: name
      ? `Changes you made on “${name}” may not be saved.`
      : 'Changes you made on this page may not be saved.',
    buttons: page.closing ? ['Close tab', 'Keep tab open'] : ['Leave page', 'Stay on page'],
  };
}
