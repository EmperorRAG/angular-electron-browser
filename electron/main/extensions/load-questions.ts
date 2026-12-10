/**
 * The questions main puts about extensions loaded from a folder, in boxes of the system's, in the plan's
 * Appendix C words to the letter. The second button, `no`, is the default. Pure.
 *
 * Stand-in of part C's lead commit: C2 writes the words.
 */
import type { ExtensionPermission } from '@oriel/contract';
import type { ExtensionManifest } from './manifest';
import type { Question } from './types';

/** Before a loaded extension is kept. `previous`: the version it replaces, or null for a new one. */
export function loadQuestion(manifest: ExtensionManifest, previous: string | null): Question {
  void manifest;
  void previous;
  throw new Error('Not built yet: C2');
}

/** Before a loaded extension is removed, with its copy and the data it kept. */
export function removeQuestion(name: string): Question {
  void name;
  throw new Error('Not built yet: C2');
}

/** What the permissions let an extension do, in words. */
export function permissionWords(permissions: readonly ExtensionPermission[]): string {
  void permissions;
  throw new Error('Not built yet: C2');
}
