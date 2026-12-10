/**
 * The lines of the toolbar popup's view (`action.setView`): which programs are connected. Set when a program
 * connects or goes, never at load.
 *
 * Pure: imports only its own folder.
 */
import { clean, cutTo } from './page-content';

/** A.2's `ACTION_LIMITS`: lines a view holds, and characters a line holds. */
const VIEW_LIMITS = { lines: 12, line: 200 } as const;

export interface ViewLine {
  readonly text: string;
  readonly tone: 'normal' | 'muted' | 'warning';
}

/** What `action.setView` takes (`ViewRequest` of `api-core.ts`). */
export interface ClaudeView {
  readonly lines: readonly ViewLine[];
  readonly buttons: readonly { readonly command: string }[];
  readonly badge: string | null;
}

/** A program connected now: its name and version as main cleaned them. */
export interface ConnectedProgram {
  readonly name: string;
  readonly version: string;
}

export const NO_PROGRAM = 'No program is connected.';

/** The view for the programs connected now, in the order they connected. */
export function viewOf(programs: readonly ConnectedProgram[]): ClaudeView {
  if (programs.length === 0) {
    return { lines: [{ text: NO_PROGRAM, tone: 'muted' }], buttons: [], badge: null };
  }
  const lines = programs.slice(0, VIEW_LIMITS.lines).map((program): ViewLine => ({
    text: cutTo(
      clean(`${program.name} ${program.version} is connected.`).replace(/\s+/g, ' '),
      VIEW_LIMITS.line,
    ),
    tone: 'normal',
  }));
  return { lines, buttons: [], badge: String(programs.length) };
}
