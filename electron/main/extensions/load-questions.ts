/**
 * The questions main puts about extensions loaded from a folder, in boxes of the system's, in the plan's
 * Appendix C words to the letter. The second button, `no`, is the default. Pure.
 *
 * The name, the author and the version come from a manifest that the manifest's reader let through: printable
 * ASCII, without "oriel" in the name. A box of the system's shows plain text, so nothing is escaped or marked up.
 */
import {
  EXTENSION_PERMISSIONS,
  STORAGE_PERMISSION_WORDS,
  type ExtensionPermission,
} from '@oriel/contract';
import type { ExtensionManifest } from './manifest';
import type { Question } from './types';

/** Each permission in words, as the question and the Extensions page say it. */
const PERMISSION_WORDS: Readonly<Record<ExtensionPermission, string>> = {
  automation:
    'Open tabs of its own, and see and control them and the tabs you hand it, asking first for each site',
  interface:
    'See and control Oriel’s own window, its menus and pages included, while its own switch is on',
  endpoint: 'Talk with programs on this computer that you let connect',
  storage: STORAGE_PERMISSION_WORDS,
};

/** What the permissions let an extension do, in words: in the order of `EXTENSION_PERMISSIONS`, joined by "; ". */
export function permissionWords(permissions: readonly ExtensionPermission[]): string {
  return EXTENSION_PERMISSIONS.filter((each) => permissions.includes(each))
    .map((each) => PERMISSION_WORDS[each])
    .join('; ');
}

/** The sentence of a question that says what the extension may do. */
function mayWords(permissions: readonly ExtensionPermission[]): string {
  return permissions.length === 0
    ? 'It may only show a button.'
    : `It may: ${permissionWords(permissions)}.`;
}

/** Before a loaded extension is kept. `previous`: the version it replaces, or null for a new one. */
export function loadQuestion(manifest: ExtensionManifest, previous: string | null): Question {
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
    message: `Replace “${name}” ${previous} with ${version}?`,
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
