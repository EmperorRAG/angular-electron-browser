import { quotableFileName } from '@oriel/contract';

/**
 * The words of the question the browser asks before it opens a downloaded file of a kind that can run programs
 * or change how the computer is set up (`isRiskyFileType`). Pure: the window turns this into a message box.
 *
 * The main process asks, in a dialog of the system's own. Opening such a file is the one thing a download does
 * to the computer, so nothing the window UI does or leaves out decides whether the person is asked.
 */
export interface OpenQuestion {
  readonly message: string;
  readonly detail: string;
  /** The first button opens the file. The second does not, and is the one Enter and Escape choose. */
  readonly buttons: readonly [open: string, cancel: string];
}

/** The button that opens the file; any other answer leaves it closed. */
export const OPEN_BUTTON = 0;
/** The button that opens nothing: the default, so that a key pressed in haste runs nothing. */
export const CANCEL_BUTTON = 1;

export function openQuestion(fileName: string): OpenQuestion {
  // A server chose the name. Between quotation marks and on one line it is a name and nothing else, and its
  // end, which says what opening the file does, is always in sight.
  const name = quotableFileName(fileName);
  return {
    message: name ? `Open “${name}”?` : 'Open this file?',
    detail:
      'Files of this kind can run programs on your computer or change how it is set up. Open it only if you trust where it came from.',
    buttons: ['Open', 'Cancel'],
  };
}
