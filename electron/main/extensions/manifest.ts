/**
 * An extension's `manifest.json` (plan A.3), read as a stranger's file with a limit on every count and length.
 * Pure.
 *
 * The value comes from `JSON.parse`, but nothing here leans on that: a proxy, an accessor, a prototype of its own
 * and a key the manifest does not name are each refused before any of it is read, so nothing of the input runs.
 * Each field is read once, through its own property descriptor, and the answer is a fresh object made of the
 * checked values alone. Whoever read the file held it to `MANIFEST_LIMITS.bytes` before parsing it.
 */
import { types } from 'node:util';
import {
  ACTION_ICONS,
  ACTION_LIMITS,
  EXTENSION_PERMISSIONS,
  isExtensionCommand,
  isExtensionId,
  type ActionIcon,
  type ExtensionPermission,
} from '@oriel/contract';

export const MANIFEST_LIMITS = {
  bytes: 64 * 1024,
  name: 40,
  author: 64,
  description: 200,
  files: 32,
  fileBytes: 1024 * 1024,
  totalBytes: 4 * 1024 * 1024,
  commands: 8,
  commandTitle: 40,
} as const;

/** Flat names, scripts alone. */
export const FILE_NAME = /^[a-z0-9][a-z0-9_-]{0,58}\.js$/;
export const VERSION = /^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/;

export interface ExtensionManifest {
  readonly oriel: 1;
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly author: string;
  readonly description: string;
  readonly permissions: readonly ExtensionPermission[];
  /** An ES module among `files`. */
  readonly background: string;
  readonly files: readonly string[];
  readonly action: { readonly title: string; readonly icon: ActionIcon } | null;
  readonly commands: readonly { readonly id: string; readonly title: string }[];
}

export type ManifestRead =
  | { readonly ok: true; readonly manifest: ExtensionManifest }
  | { readonly ok: false; readonly field: string };

/** The manifest's keys, in the order they are checked. */
const MANIFEST_KEYS = [
  'oriel',
  'id',
  'name',
  'version',
  'author',
  'description',
  'permissions',
  'files',
  'background',
  'action',
  'commands',
] as const;

/** Printable ASCII, U+0020 to U+007E: no look-alike of another script, no control, no direction mark. */
const PRINTABLE_ASCII = /^[\x20-\x7e]+$/;
/**
 * What a text shown as plain text may not hold: controls (Cc), format characters (Cf: every bidi control, the
 * zero-width marks), the line and paragraph separators (Zl, Zp), and a surrogate that is half of no pair (Cs).
 */
const HIDDEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u;

/**
 * A text shown to the person as it is: not empty, `limit` UTF-16 units at most, and none of Cc, Cf, Zl, Zp or an
 * unpaired surrogate.
 */
export function isPlainText(text: unknown, limit: number): text is string {
  return typeof text === 'string' && text.length > 0 && text.length <= limit && !HIDDEN.test(text);
}

/**
 * The words a folder's extension may name itself and its author with: letters, digits, spaces and `- ' & ( ) + _`.
 * No `.`, `!`, `?`, `:`, `;`, `,` or quote: main's questions put the name and the author into sentences of their
 * own ("It says it is by {author}. It may: …"), and a stranger's words must not end one and write the next.
 */
const FOLDER_WORDS = /^[A-Za-z0-9 '&()+_-]+$/;

/**
 * A name as the eye reads it, for comparing names: lower case, the letters and digits that look alike in a box of
 * the system's made one (`I`, `l`, `1` and `i` as `l`, `0` as `o`), and every space and sign left out. Pure.
 */
export function nameKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[il1|]/g, 'l')
    .replace(/0/g, 'o')
    .replace(/[^a-z0-9]/g, '');
}

const ORIEL_KEY = nameKey('oriel');

/** Whether a text of a folder's extension says "Oriel", in any case, spacing or look-alike. */
function saysOriel(text: string): boolean {
  return nameKey(text).includes(ORIEL_KEY);
}

/** A folder's extension's name or author: words alone (`FOLDER_WORDS`), and never "Oriel". */
function isStrangersWords(text: string): boolean {
  return FOLDER_WORDS.test(text) && !saysOriel(text);
}

/**
 * Whether a folder's extension would pass for one of Oriel's own built-ins: its name, or its button's title, reads
 * as a built-in's name or button title (`nameKey`). Main's boxes and the toolbar show the name alone, so such an
 * extension is refused before it is asked about. Pure.
 */
export function posesAsBuiltIn(
  manifest: ExtensionManifest,
  builtIns: readonly ExtensionManifest[],
): boolean {
  const own = [manifest.name, manifest.action?.title].filter(
    (text): text is string => text !== undefined,
  );
  const theirs = new Set(
    builtIns.flatMap((builtIn) =>
      [builtIn.name, builtIn.action?.title]
        .filter((text): text is string => text !== undefined)
        .map(nameKey),
    ),
  );
  return own.some((text) => theirs.has(nameKey(text)));
}

/** A name: printable ASCII, not empty, `limit` units at most, with no space at either end. */
function isAsciiName(text: unknown, limit: number): text is string {
  return (
    typeof text === 'string' &&
    text.length <= limit &&
    PRINTABLE_ASCII.test(text) &&
    text.trim() === text
  );
}

/**
 * The values of exactly `keys`, each an own data property of a plain object (its prototype `Object.prototype`
 * or `null`), copied into a fresh object; `null` for anything else. No proxy is asked anything, no getter runs,
 * and no array is read as a record.
 */
export function ownFields<K extends string>(
  value: unknown,
  keys: readonly K[],
): { readonly [P in K]: unknown } | null {
  if (typeof value !== 'object' || value === null || types.isProxy(value) || Array.isArray(value)) {
    return null;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return null;
  }
  const own = Reflect.ownKeys(value);
  if (
    own.length !== keys.length ||
    !own.every((key) => (keys as readonly unknown[]).includes(key))
  ) {
    return null;
  }
  const fields: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of keys) {
    const property = Object.getOwnPropertyDescriptor(value, key);
    if (property === undefined || !('value' in property)) {
      return null;
    }
    fields[key] = property.value;
  }
  return fields as { readonly [P in K]: unknown };
}

/**
 * The items of a plain array of at most `limit` items, with no hole and no key besides its indices and
 * `length`, copied into a fresh array; `null` for anything else. No proxy is asked anything, no getter runs.
 */
export function ownList(value: unknown, limit: number): unknown[] | null {
  // The proxy first: `Array.isArray` throws for a revoked one, and asks nothing of a live one's traps.
  if (types.isProxy(value) || !Array.isArray(value)) {
    return null;
  }
  if (Object.getPrototypeOf(value) !== Array.prototype) {
    return null;
  }
  const length: unknown = Object.getOwnPropertyDescriptor(value, 'length')?.value;
  if (typeof length !== 'number' || length > limit) {
    return null;
  }
  // The indices and `length`, and nothing else: a hole, a symbol or a named key makes the count differ.
  if (Reflect.ownKeys(value).length !== length + 1) {
    return null;
  }
  const items: unknown[] = [];
  for (let at = 0; at < length; at++) {
    const property = Object.getOwnPropertyDescriptor(value, String(at));
    if (property === undefined || !('value' in property)) {
      return null;
    }
    items.push(property.value);
  }
  return items;
}

/** Each item of `items` passes `isItem`, and none is there twice. */
function distinct<T>(
  items: readonly unknown[],
  isItem: (item: unknown) => item is T,
): items is T[] {
  return items.every((item, at) => isItem(item) && items.indexOf(item) === at);
}

const isPermission = (value: unknown): value is ExtensionPermission =>
  (EXTENSION_PERMISSIONS as readonly unknown[]).includes(value);

const isActionIcon = (value: unknown): value is ActionIcon =>
  (ACTION_ICONS as readonly unknown[]).includes(value);

const isFileName = (value: unknown): value is string =>
  typeof value === 'string' && FILE_NAME.test(value);

function readAction(value: unknown): ExtensionManifest['action'] | undefined {
  if (value === null) {
    return null;
  }
  const action = ownFields(value, ['title', 'icon']);
  if (!action || !isPlainText(action.title, ACTION_LIMITS.title) || !isActionIcon(action.icon)) {
    return undefined;
  }
  return Object.freeze({ title: action.title, icon: action.icon });
}

function readCommands(value: unknown): ExtensionManifest['commands'] | undefined {
  const list = ownList(value, MANIFEST_LIMITS.commands);
  if (!list) {
    return undefined;
  }
  const commands: { readonly id: string; readonly title: string }[] = [];
  for (const item of list) {
    const command = ownFields(item, ['id', 'title']);
    if (
      !command ||
      !isExtensionCommand(command.id) ||
      commands.some((known) => known.id === command.id) ||
      !isPlainText(command.title, MANIFEST_LIMITS.commandTitle)
    ) {
      return undefined;
    }
    commands.push(Object.freeze({ id: command.id, title: command.title }));
  }
  return Object.freeze(commands);
}

/**
 * Refuses: anything but a plain object; a key it does not name or a missing one (`Reflect.ownKeys`); `oriel`
 * other than 1; an id off EXTENSION_ID; a name or author that is not printable ASCII, and for a folder's
 * extension (a built-in is exempt) a name or author of other than `FOLDER_WORDS`, or a name, author or button
 * title that says "oriel" in any case, spacing or look-alike (`nameKey`); a text over its limit, empty where
 * required, or holding a
 * character of Cc, Cf, Zl or Zp; a version off VERSION; a permission not in the list, or twice; a file name
 * off FILE_NAME or twice; a background not among the files; an icon not in ACTION_ICONS; a command id off
 * EXTENSION_COMMAND or twice.
 *
 * The refusal names the first field that failed, in the order of `MANIFEST_KEYS`, or `manifest` when the object
 * itself is not one: not a plain object, a key it does not name (its name, a stranger's text, is never repeated),
 * a symbol. A missing key or an accessor names its key.
 */
export function readManifest(value: unknown, origin: 'built-in' | 'folder'): ManifestRead {
  const refused = (field: string): ManifestRead => ({ ok: false, field });
  if (typeof value !== 'object' || value === null || types.isProxy(value) || Array.isArray(value)) {
    return refused('manifest');
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return refused('manifest');
  }
  const own = Reflect.ownKeys(value);
  if (!own.every((key) => (MANIFEST_KEYS as readonly unknown[]).includes(key))) {
    return refused('manifest');
  }
  const missing = MANIFEST_KEYS.find((key) => {
    const property = Object.getOwnPropertyDescriptor(value, key);
    return property === undefined || !('value' in property);
  });
  if (missing !== undefined) {
    return refused(missing);
  }
  const fields = ownFields(value, MANIFEST_KEYS);
  if (!fields) {
    return refused('manifest');
  }

  if (fields.oriel !== 1) {
    return refused('oriel');
  }
  const id = fields.id;
  if (!isExtensionId(id)) {
    return refused('id');
  }
  const name = fields.name;
  if (
    !isAsciiName(name, MANIFEST_LIMITS.name) ||
    (origin === 'folder' && !isStrangersWords(name))
  ) {
    return refused('name');
  }
  const version = fields.version;
  if (typeof version !== 'string' || !VERSION.test(version)) {
    return refused('version');
  }
  const author = fields.author;
  if (
    !isAsciiName(author, MANIFEST_LIMITS.author) ||
    (origin === 'folder' && !isStrangersWords(author))
  ) {
    return refused('author');
  }
  const description = fields.description;
  if (!isPlainText(description, MANIFEST_LIMITS.description)) {
    return refused('description');
  }
  const permissions = ownList(fields.permissions, EXTENSION_PERMISSIONS.length);
  if (!permissions || !distinct(permissions, isPermission)) {
    return refused('permissions');
  }
  const files = ownList(fields.files, MANIFEST_LIMITS.files);
  if (!files || files.length === 0 || !distinct(files, isFileName)) {
    return refused('files');
  }
  const background = fields.background;
  if (typeof background !== 'string' || !files.includes(background)) {
    return refused('background');
  }
  const action = readAction(fields.action);
  if (action === undefined || (origin === 'folder' && action !== null && saysOriel(action.title))) {
    return refused('action');
  }
  const commands = readCommands(fields.commands);
  if (commands === undefined) {
    return refused('commands');
  }

  return {
    ok: true,
    manifest: Object.freeze({
      oriel: 1,
      id,
      name,
      version,
      author,
      description,
      permissions: Object.freeze([...permissions]),
      background,
      files: Object.freeze([...files]),
      action,
      commands,
    }),
  };
}
