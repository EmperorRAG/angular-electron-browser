/**
 * Site icons for one profile: fetched through the profile's own network, kept in memory and (for the normal
 * profile) on disk, and handed to the window UI under a key. Electron is not imported here: the network and the
 * folders are passed in, so the tests run this as it is.
 */
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { JsonFile } from '../services';
import {
  faviconAddress,
  faviconKey,
  iconType,
  isFaviconKey,
  isFaviconSource,
  MAX_FAVICON_BYTES,
  siteOf,
} from './favicon-rules';

export interface FaviconImage {
  readonly bytes: Uint8Array;
  readonly type: string;
}

export interface Favicons {
  /**
   * Gets the icon at `iconUrl`, which the page at `pageUrl` says is its own. Resolves with the address the window
   * UI shows it from, or `null` when there is no usable icon there.
   */
  fetch(pageUrl: string, iconUrl: string): Promise<string | null>;
  /** The address of the icon last seen on the site of `pageUrl`, or `null` when none is known. */
  ofPage(pageUrl: string): string | null;
  /** The icon kept under `key`, for the `oriel://chrome/_favicon/<key>` handler. */
  read(key: string): Promise<FaviconImage | null>;
  /** Calls `listener` when a site got an icon, or all were forgotten: `ofPage` may answer differently. */
  subscribe(listener: () => void): () => void;
  /** Forgets every icon ("Clear browsing data"). */
  clear(): Promise<void>;
}

export interface FaviconsDeps {
  /** Gets an address through the profile's own network: its proxy, its cookies, its certificate decisions. */
  readonly request: (url: string, signal: AbortSignal) => Promise<Response>;
  /** Where icons are kept between runs. `null`: in memory only, as a private profile needs. */
  readonly folder: string | null;
  /** Which site shows which icon, kept between runs. Without it the list lives in memory. */
  readonly sites?: JsonFile;
  readonly now?: () => number;
  readonly timeoutMs?: number;
}

/** Icons held in memory, most recently used last. */
const MEMORY_ICONS = 300;
const SITES_KEPT = 4000;
/** Files on disk before the oldest are removed, and how many are left then. */
const DISK_ICONS = 3000;
const DISK_ICONS_AFTER_PRUNE = 2000;
/** An icon that could not be had is not asked for again this soon. */
const RETRY_AFTER_MS = 5 * 60_000;
const TIMEOUT_MS = 10_000;

/** The list of sites as it is saved: `[site, key]` pairs, oldest first. Anything else is dropped. */
function readSites(saved: unknown): [string, string][] {
  if (!Array.isArray(saved)) {
    return [];
  }
  return saved
    .filter(
      (pair): pair is [string, string] =>
        Array.isArray(pair) &&
        pair.length === 2 &&
        typeof pair[0] === 'string' &&
        pair[0].length <= 2048 &&
        isFaviconKey(pair[1]),
    )
    .slice(-SITES_KEPT);
}

/** Reads a response's body, giving up as soon as it is longer than an icon may be. */
async function bodyOf(response: Response): Promise<Uint8Array | null> {
  if (Number(response.headers.get('content-length') ?? 0) > MAX_FAVICON_BYTES || !response.body) {
    return null;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    length += value.length;
    if (length > MAX_FAVICON_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

export function createFavicons(deps: FaviconsDeps): Favicons {
  const now = deps.now ?? Date.now;
  const memory = new Map<string, FaviconImage>();
  const sites = new Map<string, string>(readSites(deps.sites?.read()));
  const failedAt = new Map<string, number>();
  const loading = new Map<string, Promise<FaviconImage | null>>();
  const listeners = new Set<() => void>();
  let folderMade: Promise<unknown> | null = null;

  const fileOf = (key: string): string | null =>
    deps.folder === null ? null : path.join(deps.folder, key);

  function keep(key: string, image: FaviconImage): void {
    memory.delete(key);
    memory.set(key, image);
    if (memory.size > MEMORY_ICONS) {
      const [oldest] = memory.keys();
      if (oldest !== undefined) {
        memory.delete(oldest);
      }
    }
  }

  async function read(key: string): Promise<FaviconImage | null> {
    if (!isFaviconKey(key)) {
      return null;
    }
    const held = memory.get(key);
    if (held) {
      keep(key, held);
      return held;
    }
    const file = fileOf(key);
    if (!file) {
      return null;
    }
    try {
      const bytes = new Uint8Array(await readFile(file));
      const type = iconType(bytes);
      if (!type) {
        return null;
      }
      const image = { bytes, type };
      keep(key, image);
      return image;
    } catch {
      return null; // never fetched, or removed since
    }
  }

  async function save(key: string, bytes: Uint8Array): Promise<void> {
    const file = fileOf(key);
    if (!file || deps.folder === null) {
      return;
    }
    try {
      folderMade ??= mkdir(deps.folder, { recursive: true });
      await folderMade;
      // Written beside its place, then moved there: a reader never finds half an icon.
      const draft = `${file}.${process.pid}.tmp`;
      await writeFile(draft, bytes);
      await rename(draft, file);
    } catch {
      folderMade = null; // the icon stays in memory; the next one tries the folder again
    }
  }

  async function download(iconUrl: string): Promise<FaviconImage | null> {
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), deps.timeoutMs ?? TIMEOUT_MS);
    try {
      // An icon written into the page needs no network: the address is the image.
      const response = iconUrl.startsWith('data:')
        ? await fetch(iconUrl, { signal: stop.signal })
        : await deps.request(iconUrl, stop.signal);
      if (!response.ok) {
        return null;
      }
      const bytes = await bodyOf(response);
      const type = bytes && iconType(bytes);
      return bytes && type ? { bytes, type } : null;
    } catch {
      return null; // no network, a refused connection, or it took too long
    } finally {
      clearTimeout(timer);
    }
  }

  /** The icon under `key`, from memory, from disk or from where it lives. One request at a time per icon. */
  function load(key: string, iconUrl: string): Promise<FaviconImage | null> {
    const running = loading.get(key);
    if (running) {
      return running;
    }
    const task = (async () => {
      const held = await read(key);
      if (held) {
        return held;
      }
      if (now() - (failedAt.get(key) ?? -Infinity) < RETRY_AFTER_MS) {
        return null;
      }
      const image = await download(iconUrl);
      if (!image) {
        failedAt.set(key, now());
        return null;
      }
      failedAt.delete(key);
      keep(key, image);
      await save(key, image.bytes);
      return image;
    })().finally(() => loading.delete(key));
    loading.set(key, task);
    return task;
  }

  function saveSites(): void {
    deps.sites?.write([...sites]);
    for (const listener of listeners) {
      listener();
    }
  }

  /** Removes the oldest icons once the folder holds too many. Runs once, in the background. */
  async function prune(): Promise<void> {
    if (deps.folder === null) {
      return;
    }
    try {
      const names = (await readdir(deps.folder)).filter(isFaviconKey);
      if (names.length <= DISK_ICONS) {
        return;
      }
      const folder = deps.folder;
      const aged = await Promise.all(
        names.map(async (name) => ({ name, at: (await stat(path.join(folder, name))).mtimeMs })),
      );
      aged.sort((a, b) => a.at - b.at);
      await Promise.all(
        aged
          .slice(0, aged.length - DISK_ICONS_AFTER_PRUNE)
          .map(({ name }) => rm(path.join(folder, name), { force: true })),
      );
    } catch {
      // no folder yet, or it cannot be read: nothing to tidy
    }
  }
  void prune();

  return {
    read,
    async fetch(pageUrl, iconUrl) {
      if (!isFaviconSource(iconUrl)) {
        return null;
      }
      const key = faviconKey(iconUrl);
      if (!(await load(key, iconUrl))) {
        return null;
      }
      const site = siteOf(pageUrl);
      if (site && sites.get(site) !== key) {
        sites.delete(site);
        sites.set(site, key);
        if (sites.size > SITES_KEPT) {
          const [oldest] = sites.keys();
          if (oldest !== undefined) {
            sites.delete(oldest);
          }
        }
        saveSites();
      }
      return faviconAddress(key);
    },
    ofPage(pageUrl) {
      const site = siteOf(pageUrl);
      const key = site === null ? undefined : sites.get(site);
      return key === undefined ? null : faviconAddress(key);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async clear() {
      memory.clear();
      failedAt.clear();
      const had = sites.size > 0;
      sites.clear();
      if (had) {
        saveSites();
      }
      if (deps.folder !== null) {
        folderMade = null;
        await rm(deps.folder, { recursive: true, force: true }).catch(() => undefined);
      }
    },
  };
}
