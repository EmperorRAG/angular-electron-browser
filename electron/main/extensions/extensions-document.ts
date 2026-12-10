/**
 * The document `extensions` (`<userData>/oriel/extensions.json`, plan A.3), after `translation-document.ts`: what
 * the person allowed each extension, read as if a stranger wrote it and written whole. Pure: the document comes
 * in as a `JsonFile`.
 *
 *   installed   one record an extension: its id, where it came from, its version, whether it is on, the
 *               permissions granted, the switches on, the sites the person answered for it alone, and for an
 *               extension of a folder each file's pin (`[]` for a built-in)
 *
 * Only what this module could have written survives a read. A site's answer is kept by (extension, site), here,
 * and never among the site permissions of `contract/kinds.ts` (the red team's finding 24).
 */
import { types } from 'node:util';
import {
  EXTENSION_PERMISSIONS,
  EXTENSION_SWITCHES,
  isExtensionId,
  type ExtensionPermission,
  type ExtensionSwitch,
} from '@oriel/contract';
import { permissionOrigin } from '../permissions/origin';
import type { JsonFile } from '../services';
import { FILE_NAME, MANIFEST_LIMITS, VERSION, ownFields, ownList } from './manifest';
import type { PinnedFile } from './types';

export type { PinnedFile };

/** Sites kept for one extension, at most. */
export const MAX_SITES = 200;
/** More records than Oriel ever writes: a document with more was not written by Oriel, and is dropped whole. */
export const MAX_RECORDS = 48;
/** A list of permissions or switches longer than this was not written by Oriel: the record is dropped. */
const MAX_NAMES = 16;
/** The name every extension's folder holds besides its scripts. */
export const MANIFEST_FILE = 'manifest.json';
const SHA256 = /^[0-9a-f]{64}$/;

/** What Oriel keeps of one extension. */
export interface InstalledRecord {
  readonly id: string;
  readonly origin: 'built-in' | 'folder';
  readonly version: string;
  readonly enabled: boolean;
  readonly granted: readonly ExtensionPermission[];
  readonly switches: readonly ExtensionSwitch[];
  /** The sites the person answered for this extension alone, by origin, in the order they were kept. */
  readonly sites: Readonly<Record<string, 'allow' | 'block'>>;
  /** `[]` for a built-in. */
  readonly files: readonly PinnedFile[];
}

export interface ExtensionsDocument {
  readonly installed: readonly InstalledRecord[];
}

export const NO_EXTENSIONS_DOCUMENT: ExtensionsDocument = { installed: [] };

const RECORD_KEYS = [
  'id',
  'origin',
  'version',
  'enabled',
  'granted',
  'switches',
  'sites',
  'files',
] as const;

/** The permission a switch is shown for, and kept with: never a switch without it. */
export const SWITCH_NEEDS: { readonly [S in ExtensionSwitch]: ExtensionPermission } = {
  interface: 'interface',
  'every-site': 'automation',
};

const isPermission = (value: unknown): value is ExtensionPermission =>
  (EXTENSION_PERMISSIONS as readonly unknown[]).includes(value);

const isSwitch = (value: unknown): value is ExtensionSwitch =>
  (EXTENSION_SWITCHES as readonly unknown[]).includes(value);

/** A web origin as Oriel stores one: what `permissionOrigin` writes, over `http:` or `https:` alone. */
export function isStoredSite(origin: string): boolean {
  return (
    (origin.startsWith('https://') || origin.startsWith('http://')) &&
    permissionOrigin(origin) === origin
  );
}

const isSetting = (value: unknown): value is 'allow' | 'block' =>
  value === 'allow' || value === 'block';

/** Each name once, in its first place, and only names `isName` knows. */
function namesOf<T>(items: readonly unknown[], isName: (item: unknown) => item is T): T[] {
  const names: T[] = [];
  for (const item of items) {
    if (isName(item) && !names.includes(item)) {
      names.push(item);
    }
  }
  return names;
}

/** The switches whose permission is granted, in the order of `EXTENSION_SWITCHES`. */
function switchesFor(
  switches: readonly ExtensionSwitch[],
  granted: readonly ExtensionPermission[],
): ExtensionSwitch[] {
  return EXTENSION_SWITCHES.filter(
    (name) => switches.includes(name) && granted.includes(SWITCH_NEEDS[name]),
  );
}

/** A fresh map of sites, with no prototype, so that no key of it is ever an inherited one. */
function emptySites(): Record<string, 'allow' | 'block'> {
  return Object.create(null) as Record<string, 'allow' | 'block'>;
}

/**
 * More keys in a record's `sites` than this, and the record was not written by Oriel (which keeps 200 at most): it
 * is dropped before any key is looked at, so that a stranger's map of a million keys costs one count.
 */
export const MAX_SITE_KEYS = 4 * MAX_SITES;

/**
 * The sites of a saved record: web origins as Oriel stores them, each `allow` or `block`, the first 200 of them in
 * the document's order. `null`, which drops the record, for anything but a plain object of at most
 * `MAX_SITE_KEYS` string keys, each an own data property. Each key is looked at once: no proxy is asked anything
 * and no getter runs.
 */
function readSites(value: unknown): Record<string, 'allow' | 'block'> | null {
  if (typeof value !== 'object' || value === null || types.isProxy(value) || Array.isArray(value)) {
    return null;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return null;
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length > MAX_SITE_KEYS) {
    return null;
  }
  const sites = emptySites();
  let kept = 0;
  for (const key of keys) {
    if (typeof key !== 'string') {
      return null;
    }
    const property = Object.getOwnPropertyDescriptor(value, key);
    if (property === undefined || !('value' in property)) {
      return null;
    }
    const setting: unknown = property.value;
    if (kept < MAX_SITES && isSetting(setting) && isStoredSite(key)) {
      sites[key] = setting;
      kept++;
    }
  }
  return sites;
}

/**
 * The pinned files of an extension's folder, as Oriel writes them: 2 to 33, each `{ name, size, sha256 }` once by
 * its name, `manifest.json` among them and every other name a script's (`FILE_NAME`), each size from 1 byte to
 * its limit (the manifest's `MANIFEST_LIMITS.bytes`, a script's `fileBytes`), all of them together within
 * `totalBytes` and the manifest's bytes, each hash 64 lower-case hex digits. `null` for anything else. The build's
 * index of the built-ins (`built-ins.ts`) holds its files to the same rules.
 */
export function readPinnedFiles(value: unknown): PinnedFile[] | null {
  const list = ownList(value, MANIFEST_LIMITS.files + 1);
  if (!list || list.length < 2) {
    return null;
  }
  const files: PinnedFile[] = [];
  let total = 0;
  for (const item of list) {
    const file = ownFields(item, ['name', 'size', 'sha256']);
    if (!file) {
      return null;
    }
    const { name, size, sha256 } = file;
    const isManifest = name === MANIFEST_FILE;
    if (
      typeof name !== 'string' ||
      !(isManifest || FILE_NAME.test(name)) ||
      files.some((known) => known.name === name) ||
      typeof size !== 'number' ||
      !Number.isSafeInteger(size) ||
      size < 1 ||
      size > (isManifest ? MANIFEST_LIMITS.bytes : MANIFEST_LIMITS.fileBytes) ||
      typeof sha256 !== 'string' ||
      !SHA256.test(sha256)
    ) {
      return null;
    }
    total += size;
    files.push(Object.freeze({ name, size, sha256 }));
  }
  if (
    !files.some((file) => file.name === MANIFEST_FILE) ||
    total > MANIFEST_LIMITS.totalBytes + MANIFEST_LIMITS.bytes
  ) {
    return null;
  }
  return files;
}

/** One saved record, or `null` when any field of it is not as this module writes it. */
function readRecord(value: unknown): InstalledRecord | null {
  const fields = ownFields(value, RECORD_KEYS);
  if (!fields) {
    return null;
  }
  const { id, origin, version, enabled } = fields;
  if (
    !isExtensionId(id) ||
    (origin !== 'built-in' && origin !== 'folder') ||
    typeof version !== 'string' ||
    !VERSION.test(version) ||
    typeof enabled !== 'boolean'
  ) {
    return null;
  }
  const grantedList = ownList(fields.granted, MAX_NAMES);
  const switchList = ownList(fields.switches, MAX_NAMES);
  const sites = readSites(fields.sites);
  if (!grantedList || !switchList || !sites) {
    return null;
  }
  const granted = namesOf(grantedList, isPermission);
  const switches = switchesFor(namesOf(switchList, isSwitch), granted);
  let files: PinnedFile[] | null;
  if (origin === 'built-in') {
    const list = ownList(fields.files, 0);
    files = list ? [] : null;
  } else {
    files = readPinnedFiles(fields.files);
  }
  if (!files) {
    return null;
  }
  return { id, origin, version, enabled, granted, switches, sites, files };
}

/** The raw id of a saved record, read without running anything, to find an id that is there twice. */
function rawId(value: unknown): string | null {
  if (typeof value !== 'object' || value === null || types.isProxy(value) || Array.isArray(value)) {
    return null;
  }
  const property = Reflect.getOwnPropertyDescriptor(value, 'id');
  return property && 'value' in property && typeof property.value === 'string'
    ? property.value
    : null;
}

/**
 * What a saved document holds. Not a document of exactly `{ installed: [...] }`, or more than 48 records: nothing.
 * A record that is not as this module writes it is dropped, and so is every record of an id that is there twice.
 */
export function readExtensionsDocument(saved: unknown): ExtensionsDocument {
  const document = ownFields(saved, ['installed']);
  const list = document && ownList(document.installed, MAX_RECORDS);
  if (!list) {
    return NO_EXTENSIONS_DOCUMENT;
  }
  const seen = new Map<string, number>();
  for (const item of list) {
    const id = rawId(item);
    if (id !== null) {
      seen.set(id, (seen.get(id) ?? 0) + 1);
    }
  }
  const installed: InstalledRecord[] = [];
  for (const item of list) {
    const record = readRecord(item);
    if (record && seen.get(record.id) === 1) {
      installed.push(record);
    }
  }
  return installed.length ? { installed } : NO_EXTENSIONS_DOCUMENT;
}

/** What is written: `undefined` when nothing is installed. */
export function savedExtensionsDocument(document: ExtensionsDocument): unknown {
  if (!document.installed.length) {
    return undefined;
  }
  return {
    installed: document.installed.map((record) => ({
      id: record.id,
      origin: record.origin,
      version: record.version,
      enabled: record.enabled,
      granted: [...record.granted],
      switches: [...record.switches],
      sites: { ...record.sites },
      files: record.files.map(({ name, size, sha256 }) => ({ name, size, sha256 })),
    })),
  };
}

/**
 * Changes the document in `file`. It is read anew, since it may have changed since, and written back whole when
 * `change` gives another document than it was given.
 */
export function changeExtensionsDocument(
  file: JsonFile,
  change: (now: ExtensionsDocument) => ExtensionsDocument,
): void {
  const now = readExtensionsDocument(file.read());
  const next = change(now);
  if (next !== now) {
    file.write(savedExtensionsDocument(next));
  }
}

/** Off, nothing granted, no switch, no site, no files. */
export function newRecord(
  id: string,
  origin: InstalledRecord['origin'],
  version: string,
): InstalledRecord {
  return {
    id,
    origin,
    version,
    enabled: false,
    granted: [],
    switches: [],
    sites: emptySites(),
    files: [],
  };
}

const sameList = <T>(a: readonly T[], b: readonly T[]): boolean =>
  a.length === b.length && a.every((item, at) => b[at] === item);

/** `record` with `granted` and `switches`, or `record` itself when neither differs. */
function withLists(
  record: InstalledRecord,
  granted: readonly ExtensionPermission[],
  switches: readonly ExtensionSwitch[],
): InstalledRecord {
  return sameList(granted, record.granted) && sameList(switches, record.switches)
    ? record
    : { ...record, granted, switches };
}

/** `granted` cut to the manifest's own permissions, then `switches` cut to what is granted. */
export function fitRecord(
  record: InstalledRecord,
  manifest: { readonly permissions: readonly ExtensionPermission[] },
): InstalledRecord {
  const granted = record.granted.filter((name) => manifest.permissions.includes(name));
  return withLists(record, granted, switchesFor(record.switches, granted));
}

/**
 * Keeps one site's answer. The site goes last, as the latest answered; past 200, the oldest goes. An origin that
 * is not a web origin as Oriel stores one is never kept, as a read would drop it.
 */
export function keepSite(
  record: InstalledRecord,
  origin: string,
  setting: 'allow' | 'block',
): InstalledRecord {
  if (!isStoredSite(origin) || !isSetting(setting) || record.sites[origin] === setting) {
    return record;
  }
  const entries = Object.entries(record.sites).filter(([site]) => site !== origin);
  entries.push([origin, setting]);
  const sites = emptySites();
  for (const [site, answer] of entries.slice(-MAX_SITES)) {
    sites[site] = answer;
  }
  return { ...record, sites };
}

/** No sites. */
export function forgetSites(record: InstalledRecord): InstalledRecord {
  return Object.keys(record.sites).length ? { ...record, sites: emptySites() } : record;
}

/** The permissions granted, each once; the switches whose permission is no longer granted go. */
export function withGranted(
  record: InstalledRecord,
  granted: readonly ExtensionPermission[],
): InstalledRecord {
  const names = namesOf(granted, isPermission);
  return withLists(record, names, switchesFor(record.switches, names));
}

/** A switch is never kept without its permission: turning one on that lacks it changes nothing. */
export function withSwitch(
  record: InstalledRecord,
  name: ExtensionSwitch,
  on: boolean,
): InstalledRecord {
  const others = record.switches.filter((known) => known !== name);
  return withLists(
    record,
    record.granted,
    switchesFor(on ? [...others, name] : others, record.granted),
  );
}

export function withEnabled(record: InstalledRecord, on: boolean): InstalledRecord {
  return record.enabled === on ? record : { ...record, enabled: on };
}
