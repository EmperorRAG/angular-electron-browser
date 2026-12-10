/**
 * Extensions as the window UI sees them: the `extensions` slice, what an extension's toolbar action shows, and
 * the names and limits both sides hold an extension to. An extension runs in a hidden view of its own in the main
 * process's care; the window UI only draws what main publishes here and sends the person's intents back.
 */

/** An extension's id: what names it in `extensions.json`, in its host's session and in every request about it. */
export const EXTENSION_ID = /^[a-z][a-z0-9-]{1,31}$/;
/** The id of a command an extension's manifest declares. */
export const EXTENSION_COMMAND = /^[a-z][a-z0-9-]{0,31}$/;

/** `electron/extension-host/api-types.ts` holds the same list (a spec holds the two equal). C adds 'storage'. */
export const EXTENSION_PERMISSIONS = ['automation', 'interface', 'endpoint', 'storage'] as const;
export type ExtensionPermission = (typeof EXTENSION_PERMISSIONS)[number];

/**
 * Off until the person turns each on after main's question, never by turning the extension on. `interface` is
 * shown for an extension that holds `interface`; `every-site` for one that holds `automation`.
 */
export const EXTENSION_SWITCHES = ['interface', 'every-site'] as const;
export type ExtensionSwitch = (typeof EXTENSION_SWITCHES)[number];

/** The icons an extension's toolbar action may name: names from Oriel's own icon set, never a picture of its own. */
export const ACTION_ICONS = [
  'extension',
  'neurology',
  'public',
  'search',
  'translate',
  'bookmark',
  'star',
  'description',
  'image',
  'keyboard',
  'computer',
  'tune',
] as const;
export type ActionIcon = (typeof ACTION_ICONS)[number];

export const ACTION_LIMITS = { title: 40, lines: 12, line: 200, buttons: 6, badge: 4 } as const;

export interface ActionLine {
  readonly text: string;
  readonly tone: 'normal' | 'muted' | 'warning';
}

/** Runs a command the manifest declares, under the manifest's title for it: never words of the view's. */
export interface ActionButton {
  readonly command: string;
  readonly label: string;
}

/** What an extension's toolbar popup shows: lines of text and buttons, which Oriel draws under a heading of its own. */
export interface ActionView {
  readonly lines: readonly ActionLine[];
  readonly buttons: readonly ActionButton[];
  readonly badge: string | null;
}

/**
 * Why main ended an extension's host for the rest of the run:
 * - `message`: it sent a shape no extension may send, a call out of order, or a `done` for no event;
 * - `flood`: more than 200 messages a second, or 32 calls open;
 * - `start`: it did not say `ready` in time;
 * - `script`: its background module threw as it loaded.
 */
export type ExtensionBreach = 'message' | 'flood' | 'start' | 'script';

export type ExtensionStatus =
  | { readonly kind: 'off' }
  | { readonly kind: 'idle' }
  | { readonly kind: 'starting' }
  | { readonly kind: 'running' }
  /** Its host died; the next event after the delay starts another. */
  | { readonly kind: 'waiting' }
  | { readonly kind: 'stopped'; readonly deaths: number }
  | { readonly kind: 'broken'; readonly why: ExtensionBreach }
  /** Its files are not as Oriel pinned them when it copied them: it is never started. */
  | { readonly kind: 'damaged' };

export interface ExtensionItem {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly author: string;
  readonly description: string;
  /** Built into Oriel, or loaded by the person from a folder ("Load from folder…"). */
  readonly origin: 'built-in' | 'folder';
  readonly permissions: readonly ExtensionPermission[];
  readonly enabled: boolean;
  readonly switches: readonly { readonly name: ExtensionSwitch; readonly on: boolean }[];
  /** Sites the person asked Oriel to remember for it, allowed or not. */
  readonly sites: number;
  readonly status: ExtensionStatus;
  readonly action: {
    readonly title: string;
    readonly icon: ActionIcon;
    readonly view: ActionView;
  } | null;
}

export interface ExtensionsState {
  readonly items: readonly ExtensionItem[];
  /** Why this window may change nothing: it is private, or an extension controls it. */
  readonly locked: 'private' | 'controlled' | null;
}

/** What became of a request that main asks the person about: they said yes and it is done, or it was not. */
export type ExtensionAnswer = 'done' | 'cancelled';

export const NO_EXTENSIONS: ExtensionsState = { items: [], locked: null };

export function isExtensionId(value: unknown): value is string {
  return typeof value === 'string' && EXTENSION_ID.test(value);
}

export function isExtensionCommand(value: unknown): value is string {
  return typeof value === 'string' && EXTENSION_COMMAND.test(value);
}

// Part C: extensions the person loads from a folder.

/** How many extensions loaded from a folder Oriel keeps at once. */
export const LOADED_EXTENSIONS_MAX = 16;

/** The permission `storage` in words, for main's questions and the Extensions page alike. */
export const STORAGE_PERMISSION_WORDS = 'Keep data of its own on this computer, 1 MB at most';

/**
 * Why "Load from folder…" loaded nothing:
 * - `busy`: another load is under way, in any window;
 * - `no-manifest`: the folder holds no manifest.json, or what was picked is no folder;
 * - `manifest`: manifest.json is empty, not UTF-8, not JSON, or refused by the manifest's reader;
 * - `files`: a file the manifest names (or manifest.json itself) is missing, a link, not a regular file, a file
 *   with a second name (a hard link), empty, or not UTF-8;
 * - `too-large`: manifest.json over 64 KiB, a file over 1 MiB, or all of them together over 4 MiB;
 * - `built-in`: its id is a built-in extension's;
 * - `full`: `LOADED_EXTENSIONS_MAX` are loaded, and this one is not one of them;
 * - `disk`: Oriel keeps nothing on disk now, or its copy could not be written.
 */
export const EXTENSION_LOAD_REFUSALS = [
  'busy',
  'no-manifest',
  'manifest',
  'files',
  'too-large',
  'built-in',
  'full',
  'disk',
] as const;
export type ExtensionLoadRefusal = (typeof EXTENSION_LOAD_REFUSALS)[number];

/** What became of "Load from folder…". The folder's path never crosses to the window UI. */
export type ExtensionLoadResult =
  | { readonly kind: 'loaded'; readonly id: string; readonly replaced: boolean }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'refused'; readonly reason: ExtensionLoadRefusal };
