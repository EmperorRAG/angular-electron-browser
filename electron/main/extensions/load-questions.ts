/**
 * The questions main puts about extensions loaded from a folder, in boxes of the system's, in the plan's
 * Appendix C words to the letter. The second button, `no`, is the default. Pure.
 *
 * The name, the author and the version come from a manifest that the manifest's reader let through: for a
 * folder's extension, letters, digits, spaces and a few signs that end no sentence, never saying "oriel". A box of
 * the system's shows plain text, so nothing is escaped or marked up.
 */
import type { ExtensionPermission } from '@oriel/contract';
import type { ExtensionManifest } from './manifest';
import { permissionWords } from './questions';
import type { Question } from './types';

// Each permission in words is written once, in `questions.ts`, as the question to turn an extension on says it.
export { permissionWords };

/** The sentence of a question that says what the extension may do. */
function mayWords(permissions: readonly ExtensionPermission[]): string {
  return permissions.length === 0
    ? 'It may only show a button.'
    : `It may: ${permissionWords(permissions)}.`;
}

/**
 * Before a loaded extension is kept. `previous`: the version it replaces, or null for a new one; `replaced`: the
 * name of the one it replaces, as that one's copy says it (by default the new one's), which the question names
 * with its version, since it is that one whose place, and perhaps whose data, the new code takes.
 */
export function loadQuestion(
  manifest: ExtensionManifest,
  previous: string | null,
  replaced: string = manifest.name,
): Question {
  const { name, version, author, permissions } = manifest;
  const may = mayWords(permissions);
  if (previous === null) {
    return {
      message: `Load the extension “${name}” ${version}?`,
      detail:
        `It says it is by ${author}. ${may} Oriel keeps a copy of its files and leaves it off until you turn ` +
        'it on. Nobody but its author has checked its code.',
      yes: 'Load',
      no: 'Cancel',
    };
  }
  return {
    message: `Replace “${replaced}” ${previous} with ${version}?`,
    detail:
      `It says it is by ${author}. ${may} Oriel keeps a copy of its new files and turns it off until you turn ` +
      'it on again. Nobody but its author has checked its code.',
    yes: 'Replace',
    no: 'Cancel',
  };
}

/** Before a loaded extension is removed, with its copy and the data it kept. */
export function removeQuestion(name: string): Question {
  return {
    message: `Remove “${name}”?`,
    detail: 'Its files and the data it kept are deleted.',
    yes: 'Remove',
    no: 'Cancel',
  };
}
