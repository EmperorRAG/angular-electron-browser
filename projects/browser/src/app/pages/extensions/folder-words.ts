import {
  type ExtensionItem,
  type ExtensionLoadRefusal,
  LOADED_EXTENSIONS_MAX,
} from '@oriel/contract';

/**
 * The words of the Extensions page for extensions the person loads from a folder: "Load from folder…", Remove,
 * and why main loaded nothing. Main decides every refusal; the page only says it.
 */

/** The button that asks main to load an extension from a folder. Main shows the system's dialog. */
export const LOAD_BUTTON = 'Load from folder…';

/** Why main loaded nothing from the folder the person picked. */
export const LOAD_REFUSED: Readonly<Record<ExtensionLoadRefusal, string>> = {
  busy: 'Another extension is being loaded.',
  'no-manifest': 'That folder holds no manifest.json.',
  manifest: 'Its manifest.json is not one Oriel reads.',
  files: 'A file its manifest names is missing, a link, or not a file.',
  'too-large': 'Its files are larger than Oriel takes (1 MB each, 4 MB together).',
  'built-in': 'An extension built into Oriel has that id.',
  full: `${LOADED_EXTENSIONS_MAX} extensions are loaded. Remove one first.`,
  disk: 'Oriel could not copy its files.',
};

/** The request itself failed: main gave no answer. */
export const LOAD_FAILED = 'The extension was not loaded. Try again.';

/** Said once the extension that was loaded is listed. */
export function loadedNews(name: string): string {
  return `Loaded ${name}. It is off.`;
}

/** Said once the extension that took the place of one of the same id is listed. */
export function replacedNews(name: string): string {
  return `Replaced ${name}. It is off.`;
}

/** The visible words of the button that removes an extension loaded from a folder. */
export const REMOVE_BUTTON = 'Remove';

/** Said once the extension is no longer listed. */
export function removedNews(name: string): string {
  return `Removed ${name}.`;
}

/** The request to remove it failed. */
export function removeFailed(name: string): string {
  return `${name} was not removed. Try again.`;
}

/** Where an extension came from. */
export const ORIGIN_WORDS: Readonly<Record<ExtensionItem['origin'], string>> = {
  'built-in': 'Built into Oriel',
  folder: 'Loaded from a folder',
};

/** The status `damaged`: its files are not as Oriel pinned them when it copied them. */
export const DAMAGED_WORDS =
  'Its files have changed since Oriel copied them. Load it again, or remove it.';

/** An extension that asks for no permission. */
export const NO_PERMISSION_WORDS = 'It may only show a button.';

/** The permission `storage` in words: the contract's, so that main's questions and the page say the same. */
export { STORAGE_PERMISSION_WORDS } from '@oriel/contract';
