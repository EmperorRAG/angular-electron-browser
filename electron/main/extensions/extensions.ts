/**
 * The extensions service (plan B1, A.6): which extensions there are, which are on, what the person allowed each,
 * and their hosts, started at the first event and ended when idle, after a death or a breach. The rest of main
 * asks it through `ExtensionsService`; only `app/services.ts` sees `ExtensionsInside`.
 *
 * - **Every widening is asked**, in a box of the system's (`Ask`), in P1's words (`questions.ts`): turning an
 *   extension on, and each switch. Turning on never turns a switch on. Narrowing asks nothing.
 * - **What is kept** (`extensions.json`) is read once, as a stranger wrote it, and never trusted beyond the
 *   manifest: a grant the manifest does not hold, a switch it does not show and a record of no built-in are
 *   dropped. Sites are kept by extension and site, never by site alone (red team finding 24). The whole
 *   document is written after every change the person makes, never for a change of status, and never in a
 *   seeded run.
 * - **A host** starts at the first event for an extension that is on, with what the extension holds then. A
 *   change of the window switch ends it, so that the next event starts one with the new grant. A host that dies
 *   is started again after 1, 5 and 30 seconds within ten minutes (`restartDelay`), then the extension stops
 *   until the person presses Start again; a host that breaks the protocol leaves it broken for the run. Those
 *   rules are P3's `createHostWatch` (`host-watch.ts`), one for each extension: this service keeps none of its own.
 *
 * - **Extensions loaded from a folder** (part C) are listed beside the built-ins, from their records of origin
 *   `folder`: each from its copy's manifest, read against its pin, and started only from the checked bytes of its
 *   copy (`folder-extensions.ts`, `installed-store.ts`). A copy that is not as pinned is `damaged`: no host starts
 *   for it, and it holds nothing. Loading and Remove are `folder-extensions.ts`'s, over this service's records.
 *
 * Pure: the built-ins, the record, the host's view and client, the clock and the timers come in as `deps`. It
 * never imports `electron`.
 */
import {
  type ActionView,
  type ExtensionAnswer,
  type ExtensionItem,
  type ExtensionPermission,
  type ExtensionStatus,
  type ExtensionSwitch,
  EXTENSION_SWITCHES,
  LOADED_EXTENSIONS_MAX,
} from '@oriel/contract';
import { HOST_LIMITS } from '../../extension-host/ext-protocol';
import type { Timers } from '../ipc/throttle';
import { createStore } from '../store';
import { createApiCalls } from './api-calls';
import type { BuiltIn } from './built-ins';
import { type ExtensionsDocument, type InstalledRecord, MAX_SITES } from './extensions-document';
import { createFolderExtensions } from './folder-extensions';
import type { CheckedFiles, FolderExtensionsDeps, LoadedRecord } from './folder-types';
import { createHostWatch, type HostWatch } from './host-watch';
import type { ExtensionManifest } from './manifest';
import { enableQuestion, switchQuestion } from './questions';
import type {
  ApiHandlers,
  Ask,
  EventName,
  ExtensionsService,
  HostClient,
  HostClientDeps,
  HostLink,
  HostStart,
  JsonValue,
  PinnedFile,
  Question,
  ServedFiles,
} from './types';

export interface ExtensionsDeps {
  /** P1's built-ins, as `built-ins.ts` reads them from the archive's index (and, unpackaged, the tests' folder). */
  readonly builtIns: readonly BuiltIn[];
  /** Where the records are kept: P1's document functions over `storage.file('extensions')`. `null`: nothing is read or written (a seeded run). */
  readonly record: {
    load(): ExtensionsDocument;
    save(document: ExtensionsDocument): void;
  } | null;
  readonly seeded: boolean;
  /**
   * P4's `openExtensionHost`, given the extension's checked bytes: for one loaded from a folder, the bytes of its
   * copy that were just read against its pins (`served`); for a built-in, null, and the bytes its index pins. Rejects
   * when the view does not open.
   */
  open(id: string, served: ServedFiles | null): Promise<HostLink>;
  /**
   * Part C: Oriel's copies of the extensions loaded from a folder (`installed-store.ts`; null: nothing is kept on
   * disk), the folder's reader (`folder-read.ts`) and the deleting of the data one kept (`Storage.remove`). Left
   * out, no record of origin `folder` is listed and "Load from folder…" answers `disk`.
   */
  readonly folders?: Pick<FolderExtensionsDeps, 'store' | 'readFolder' | 'dropData'>;
  /** P3's `createHostClient`. A dependency so that the spec can hand in a fake. */
  client(deps: HostClientDeps): HostClient;
  /** Late: the handlers need this service (P3's action API, U7's automation API, E1's endpoint API). */
  handlers(): ApiHandlers;
  /** An extension's host has ended or the extension went off: `app/services.ts` ends its control (`Automation.ended`), then its programs at the endpoint (`Endpoint.ended`). */
  ended(id: string): void;
  /**
   * The code under an id changed or went (`code`: a folder's extension loaded, replaced or removed), or the person
   * forgot its sites (`sites`): `app/services.ts` has automation forget its site answers for this run, and for
   * `code` the endpoint what the person said of programs, since all of it was said of other code or taken back.
   * Left out, nobody is told.
   */
  forgotten?(id: string, what: 'code' | 'sites'): void;
  /** The hosts' watches read their clock here too (`timers.now`). */
  readonly timers: Timers;
}

/** What only `app/services.ts` uses: the action API's two needs. */
export interface ExtensionsInside {
  /** P3's `createActionApi` calls this, throttled there to ten a second. */
  setView(id: string, view: ActionView): void;
  /** The manifest of an extension Oriel knows, for P3's `createActionApi`. */
  manifestOf(id: string): ExtensionManifest | null;
}

/** The built-in that a seeded run has on, with everything it asks for. */
const SEEDED_EXTENSION = 'claude';
/** What a seeded run grants it, of what its manifest holds. */
const SEEDED_GRANTS: readonly ExtensionPermission[] = ['automation', 'endpoint', 'interface'];

/** The permission that shows each switch: the window switch needs `interface`, every site `automation`. */
const SWITCH_NEEDS: Readonly<Record<ExtensionSwitch, ExtensionPermission>> = {
  interface: 'interface',
  'every-site': 'automation',
};

/** The longest origin kept: the automation service hands in `permissionOrigin`'s answer, never parsed here. */
const MAX_ORIGIN = 2_048;

const EMPTY_VIEW: ActionView = { lines: [], buttons: [], badge: null };
const OFF: ExtensionStatus = { kind: 'off' };
const DAMAGED: ExtensionStatus = { kind: 'damaged' };

/** The longest a removal or a replacement waits for a host to be gone before it goes on. */
const END_WAIT_MS = 10_000;

/** Without part C's deps: no copy is kept, so nothing loaded from a folder is listed, and a load answers `disk`. */
const NO_FOLDERS: Pick<FolderExtensionsDeps, 'store' | 'readFolder' | 'dropData'> = {
  store: null,
  readFolder: () => Promise.resolve({ ok: false, reason: 'files' }),
  dropData: () => Promise.resolve(),
};

/**
 * What stands for the manifest of a copy whose own cannot be read as pinned: its id for a name, its record's
 * version, and nothing it may do or show.
 */
function unreadManifest(id: string, version: string): ExtensionManifest {
  return {
    oriel: 1,
    id,
    name: id,
    version,
    author: '',
    description: '',
    permissions: [],
    background: '',
    files: [],
    action: null,
    commands: [],
  };
}

/** One extension, built in or loaded from a folder, and all the service knows of it. */
interface Entry {
  readonly id: string;
  readonly origin: 'built-in' | 'folder';
  readonly manifest: ExtensionManifest;
  /** The version its record keeps: a built-in's manifest's, a loaded one's as it was loaded. */
  readonly version: string;
  /** A loaded one's files as its record pins them; `[]` for a built-in. */
  readonly files: readonly PinnedFile[];
  /** A loaded one's copy is not as pinned: it is listed `damaged`, no host starts and it holds nothing. */
  damaged: boolean;
  /** When each host opened for it is gone, until it is. */
  readonly gone: Set<Promise<void>>;
  /** Stops publishing its watch's status, once it is dropped or replaced. */
  unsubscribe: () => void;
  enabled: boolean;
  readonly granted: Set<ExtensionPermission>;
  readonly switches: Set<ExtensionSwitch>;
  /** The person's answers for this extension alone, in the order they were kept. */
  readonly sites: Map<string, 'allow' | 'block'>;
  /** Its hosts across their lives: the status, the deaths and their delays, the holds (`host-watch.ts`). */
  readonly watch: HostWatch;
  /** The last view its host set, or `null` before any. */
  view: ActionView | null;
  /** A question of turning it on, or of a switch, is open. */
  asking: boolean;
}

const isOrigin = (origin: unknown): origin is string =>
  typeof origin === 'string' && origin.length >= 1 && origin.length <= MAX_ORIGIN;

/** Whether the manifest shows the switch: it holds the permission the switch needs. */
const shows = (manifest: ExtensionManifest, name: ExtensionSwitch): boolean =>
  manifest.permissions.includes(SWITCH_NEEDS[name]);

/** The three variables only an unpackaged Oriel takes (CLAUDE.md, "What changes in the architecture"). */
export interface ExtensionRun {
  /** The built-in `claude` on with all it asks for, in memory alone: nothing is read or written. */
  readonly seeded: boolean;
  /** Every window the run opens at its start opens without taking the keyboard. */
  readonly behind: boolean;
  /** The tests' folder of further built-ins, read through the same index and rules. */
  readonly fixtures: string | null;
}

/**
 * The three variables only an unpackaged Oriel takes: `ORIEL_AUTOMATION_SEED`, `ORIEL_START_BEHIND` and
 * `ORIEL_EXTENSION_FIXTURES`. A packaged Oriel takes none of them, whatever is set: whoever can set a variable for
 * the app could otherwise have an extension drive the person's windows without a question. A seeded run needs
 * its own profile (`ORIEL_USER_DATA_DIR`) as well, so that it never drives the person's own (red team finding 3).
 */
export function extensionRun(
  packaged: boolean,
  env: Readonly<Record<string, string | undefined>>,
): ExtensionRun {
  if (packaged) {
    return { seeded: false, behind: false, fixtures: null };
  }
  const profile = env['ORIEL_USER_DATA_DIR'];
  const fixtures = env['ORIEL_EXTENSION_FIXTURES'];
  return {
    seeded: env['ORIEL_AUTOMATION_SEED'] === '1' && typeof profile === 'string' && profile !== '',
    behind: env['ORIEL_START_BEHIND'] === '1',
    // An absolute path alone: a relative one would be read against wherever the app was started from.
    fixtures:
      typeof fixtures === 'string' && fixtures !== '' && isAbsolutePath(fixtures) ? fixtures : null,
  };
}

/** Absolute on POSIX (`/…`) and on Windows (`C:\…`, `C:/…`, `\\server\…`). Pure: no `node:path`. */
function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\');
}

/** What `start` tells an extension's host: who it is, from its manifest, and what it holds now. */
export function hostStartOf(
  manifest: ExtensionManifest,
  granted: readonly ExtensionPermission[],
): HostStart {
  return {
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    granted,
    background: manifest.background,
    commands: manifest.commands.map((command) => command.id),
  };
}

export function createExtensions(deps: ExtensionsDeps): ExtensionsService & ExtensionsInside {
  const calls = createApiCalls({ handlers: () => deps.handlers() });
  let closed = false;
  /** The list is made: from now on a change is published. */
  let started = false;

  /** A client for a new host of the extension, with what it holds now: the watch's `client`. */
  function clientFor(
    entry: Entry,
    hooks: { ready(): void; ended: HostClientDeps['ended'] },
  ): HostClient {
    const { manifest, id } = entry;
    const granted = manifest.permissions.filter((permission) => holdsNow(entry, permission));
    return deps.client({
      start: hostStartOf(manifest, granted),
      open: () => openHost(entry),
      call: (call, signal) => calls({ id }, call, signal),
      granted: new Set(granted),
      timers: deps.timers,
      limits: HOST_LIMITS,
      ready: hooks.ready,
      ended: hooks.ended,
    });
  }

  /** A new entry, off, with nothing granted, its status published as its watch changes it. */
  function makeEntry(
    origin: Entry['origin'],
    manifest: ExtensionManifest,
    files: readonly PinnedFile[],
    damaged: boolean,
  ): Entry {
    const entry: Entry = {
      id: manifest.id,
      origin,
      manifest,
      version: manifest.version,
      files,
      damaged,
      gone: new Set(),
      unsubscribe: () => undefined,
      enabled: false,
      granted: new Set(),
      switches: new Set(),
      sites: new Map(),
      watch: createHostWatch({
        timers: deps.timers,
        client: (hooks) => clientFor(entry, hooks),
        // A host that ended by itself (idle, gone, broken): its control and its programs end with it.
        ended: () => deps.ended(entry.id),
      }),
      view: null,
      asking: false,
    };
    entry.unsubscribe = entry.watch.subscribe((status) => {
      // A breach clears the view, and a view of the broken host's never comes back (`setView`).
      if (status.kind === 'broken') {
        entry.view = null;
      }
      publish();
    });
    return entry;
  }

  const folderParts = deps.folders ?? NO_FOLDERS;
  const builtInManifests = deps.builtIns.map(({ manifest }) => manifest);
  const builtInIds = builtInManifests.map(({ id }) => id);

  /**
   * The entry of an extension loaded from a folder, from its copy's manifest read against its record's pin: one
   * whose manifest cannot be read so, or names another id or version, is `damaged`, under its id.
   */
  function folderEntry(record: LoadedRecord): Entry {
    let manifest: ExtensionManifest | null;
    try {
      manifest = folderParts.store?.manifestOf(record.id, record.files) ?? null;
    } catch {
      manifest = null;
    }
    if (manifest === null || manifest.id !== record.id || manifest.version !== record.version) {
      return makeEntry('folder', unreadManifest(record.id, record.version), record.files, true);
    }
    return makeEntry('folder', manifest, record.files, false);
  }

  const entries: Entry[] = [];
  const byId = new Map<string, Entry>();
  /** Takes an entry out: its status is no longer published, and its host and its timers end. */
  const drop = (entry: Entry): void => {
    entry.unsubscribe();
    const had = live(entry);
    entry.watch.close();
    if (had) {
      deps.ended(entry.id);
    }
  };

  /** A record read from disk, cut to the manifest: nothing it holds is trusted beyond that. */
  const take = (entry: Entry, record: InstalledRecord): void => {
    const { manifest } = entry;
    entry.enabled = record.enabled === true;
    if (entry.enabled) {
      for (const permission of record.granted) {
        if (manifest.permissions.includes(permission)) {
          entry.granted.add(permission);
        }
      }
      for (const name of record.switches) {
        if (shows(manifest, name) && entry.granted.has(SWITCH_NEEDS[name])) {
          entry.switches.add(name);
        }
      }
    }
    for (const [origin, setting] of Object.entries(record.sites)) {
      if (entry.sites.size >= MAX_SITES) {
        break;
      }
      if (isOrigin(origin) && (setting === 'allow' || setting === 'block')) {
        entry.sites.set(origin, setting);
      }
    }
    if (entry.enabled) {
      entry.watch.turnOn();
    }
  };

  for (const { manifest } of deps.builtIns) {
    const entry = makeEntry('built-in', manifest, [], false);
    entries.push(entry);
    byId.set(entry.id, entry);
  }

  // A seeded run reads nothing and writes nothing, whatever record it is handed.
  const record = deps.seeded ? null : deps.record;
  if (record !== null) {
    const { installed } = record.load();
    // An id that appears twice is dropped whole: neither record can be trusted to be the one Oriel wrote.
    const seen = new Map<string, number>();
    for (const record of installed) {
      seen.set(record.id, (seen.get(record.id) ?? 0) + 1);
    }
    let loaded = 0;
    for (const record of installed) {
      if (seen.get(record.id) !== 1) {
        continue;
      }
      const entry = byId.get(record.id);
      if (entry !== undefined && record.origin === 'built-in' && entry.origin === 'built-in') {
        take(entry, record);
      } else if (
        entry === undefined &&
        record.origin === 'folder' &&
        !builtInIds.includes(record.id) &&
        loaded < LOADED_EXTENSIONS_MAX
      ) {
        // Listed from its copy, read against its pins: never trusted beyond what that says.
        loaded += 1;
        const fresh = folderEntry(record);
        entries.push(fresh);
        byId.set(fresh.id, fresh);
        take(fresh, record);
      }
    }
  }
  if (deps.seeded) {
    const entry = byId.get(SEEDED_EXTENSION);
    if (entry !== undefined) {
      entry.enabled = true;
      entry.watch.turnOn();
      for (const permission of SEEDED_GRANTS) {
        if (entry.manifest.permissions.includes(permission)) {
          entry.granted.add(permission);
        }
      }
      for (const name of EXTENSION_SWITCHES) {
        if (entry.granted.has(SWITCH_NEEDS[name])) {
          entry.switches.add(name);
        }
      }
    }
  }

  const itemOf = (entry: Entry): ExtensionItem => {
    const { manifest } = entry;
    return {
      id: entry.id,
      name: manifest.name,
      version: manifest.version,
      author: manifest.author,
      description: manifest.description,
      origin: entry.origin,
      permissions: manifest.permissions,
      enabled: entry.enabled,
      switches: EXTENSION_SWITCHES.filter((name) => shows(manifest, name)).map((name) => ({
        name,
        on: entry.switches.has(name),
      })),
      sites: entry.sites.size,
      status: entry.damaged ? DAMAGED : entry.enabled ? entry.watch.get() : OFF,
      action:
        entry.damaged || manifest.action === null
          ? null
          : {
              title: manifest.action.title,
              icon: manifest.action.icon,
              view: entry.view ?? EMPTY_VIEW,
            },
    };
  };

  const items = createStore<readonly ExtensionItem[]>(entries.map(itemOf));
  let shown = JSON.stringify(items.get());
  /** Tells the listeners, only when what `get()` returns has changed. */
  function publish(): void {
    // The entries publish as they are made, before the list is: there is nothing to tell yet.
    if (!started) {
      return;
    }
    const next = entries.map(itemOf);
    const text = JSON.stringify(next);
    if (text !== shown) {
      shown = text;
      items.set(next);
    }
  }
  started = true;

  /**
   * The whole document: every built-in that is on or has a site kept, and every extension loaded from a folder,
   * whose record is what says it is loaded. Nothing in a seeded run.
   */
  const save = (list: readonly Entry[] = entries): void => {
    if (record === null) {
      return;
    }
    const installed: InstalledRecord[] = list
      .filter((entry) => entry.origin === 'folder' || entry.enabled || entry.sites.size > 0)
      .map((entry) => ({
        id: entry.id,
        origin: entry.origin,
        version: entry.version,
        enabled: entry.enabled,
        granted: entry.manifest.permissions.filter((permission) => entry.granted.has(permission)),
        switches: EXTENSION_SWITCHES.filter((name) => entry.switches.has(name)),
        sites: Object.fromEntries(entry.sites),
        files: entry.files,
      }));
    record.save({ installed });
  };

  const holdsNow = (entry: Entry, permission: ExtensionPermission): boolean =>
    !entry.damaged &&
    entry.enabled &&
    entry.granted.has(permission) &&
    (permission !== 'interface' || entry.switches.has('interface'));

  /** A grant changed: the host ends, and the next event starts one with the new grant. Not a death. */
  const regrant = (entry: Entry): void => {
    entry.watch.regrant();
    deps.ended(entry.id);
  };

  /**
   * Off: shown `off`, and no host runs. What its hosts came to is kept for when it is turned on again, as the
   * watch keeps it: broken or stopped until the person presses Start again, waiting until its delay has passed,
   * with its deaths. Turning it off and on is never a way round Start again or a delay.
   */
  const turnOff = (entry: Entry): void => {
    entry.enabled = false;
    entry.granted.clear();
    entry.switches.clear();
    entry.view = null;
    entry.watch.turnOff();
    deps.ended(entry.id);
  };

  /** Puts a question; a box that failed is a question nobody answered. */
  const put = async (ask: Ask, question: Question): Promise<{ readonly yes: boolean } | null> => {
    try {
      return await ask(question);
    } catch {
      return null;
    }
  };

  const known = (id: string, channel: string): Entry => {
    const entry = byId.get(id);
    if (entry === undefined) {
      throw new Error(`extensions:${channel}: there is no such extension`);
    }
    return entry;
  };

  /** An event to an extension that is on, its host started if needed. */
  const deliver = async (
    id: string,
    name: EventName,
    data: JsonValue,
  ): Promise<'sent' | 'busy' | 'off'> => {
    const entry = byId.get(id);
    if (closed || entry === undefined || !entry.enabled || entry.damaged) {
      return 'off';
    }
    return entry.watch.deliver(name, data);
  };

  /** Whether a host of the extension lives now: from its start until it ends or is let go of. */
  const live = (entry: Entry): boolean => {
    const { kind } = entry.watch.get();
    return kind === 'starting' || kind === 'running';
  };

  /**
   * The bytes a host of an extension loaded from a folder is started from: its copy, read now against its pins.
   * A copy that is not as pinned leaves the extension `damaged`, and no host is opened for it.
   */
  const servedOf = async (entry: Entry): Promise<ServedFiles> => {
    let checked: CheckedFiles | null;
    try {
      checked = await folders.served(entry.id);
    } catch {
      checked = null;
    }
    // Replaced or removed meanwhile: these bytes are another copy's, or none.
    if (byId.get(entry.id) !== entry) {
      throw new Error(`The extension ${entry.id} has changed since its host was asked for.`);
    }
    const files = new Map<string, Uint8Array>();
    for (const name of entry.manifest.files) {
      const bytes = checked?.files.get(name);
      if (bytes !== undefined) {
        files.set(name, bytes);
      }
    }
    if (
      checked === null ||
      checked.manifest.background !== entry.manifest.background ||
      files.size !== entry.manifest.files.length ||
      !files.has(entry.manifest.background)
    ) {
      if (!entry.damaged) {
        entry.damaged = true;
        publish();
      }
      throw new Error(`The files of the extension ${entry.id} are not as Oriel pinned them.`);
    }
    return { background: entry.manifest.background, files };
  };

  /** Opens a host for the extension, and keeps when it is gone until it is (`end`). */
  const openHost = (entry: Entry): Promise<HostLink> => {
    const link =
      entry.origin === 'built-in'
        ? deps.open(entry.id, null)
        : servedOf(entry).then((served) => deps.open(entry.id, served));
    const gone = link.then(
      (opened) => opened.gone,
      () => undefined,
    );
    entry.gone.add(gone);
    void gone.then(() => entry.gone.delete(gone));
    return link;
  };

  /** The records of origin `folder` now, for `folder-extensions.ts`. */
  const loaded = (): readonly LoadedRecord[] =>
    entries
      .filter((entry) => entry.origin === 'folder')
      .map(({ id, version, files }) => ({ id, version, files }));

  const folders = createFolderExtensions({
    ...folderParts,
    builtInIds: () => builtInIds,
    builtIns: () => builtInManifests,
    loaded,
    // Off, nothing granted, no switch and no site: what it held was for other code.
    keep(kept) {
      const old = byId.get(kept.id);
      if (old !== undefined && old.origin !== 'folder') {
        throw new Error('extensions:load: a built-in has that id');
      }
      const fresh = folderEntry(kept);
      const next =
        old === undefined
          ? [...entries, fresh]
          : entries.map((each) => (each === old ? fresh : each));
      // Written first: a record that could not be written changes nothing here.
      save(next);
      if (old !== undefined) {
        drop(old);
      }
      entries.splice(0, entries.length, ...next);
      byId.set(fresh.id, fresh);
      // New code under the id: nothing said of the code it had before passes to it.
      deps.forgotten?.(fresh.id, 'code');
      publish();
    },
    async end(id) {
      const entry = byId.get(id);
      if (entry === undefined) {
        return;
      }
      const gone = [...entry.gone];
      if (live(entry) || gone.length > 0) {
        regrant(entry);
      }
      if (gone.length === 0) {
        return;
      }
      let timer: unknown = null;
      await Promise.race([
        Promise.all(gone),
        new Promise<void>((resolve) => {
          timer = deps.timers.setTimeout(resolve, END_WAIT_MS);
        }),
      ]);
      deps.timers.clearTimeout(timer);
    },
    forget(id) {
      const entry = byId.get(id);
      if (entry === undefined || entry.origin !== 'folder') {
        return;
      }
      const next = entries.filter((each) => each !== entry);
      save(next);
      drop(entry);
      entries.splice(0, entries.length, ...next);
      byId.delete(id);
      deps.forgotten?.(id, 'code');
      publish();
    },
  });
  // Once the records are read: a copy, a part or a set-aside copy that no record lists goes.
  if (record !== null) {
    folders.sweep();
  }

  return {
    get: items.get,
    subscribe: items.subscribe,

    async enable(id, on, ask): Promise<ExtensionAnswer> {
      const entry = known(id, 'enable');
      if (!on) {
        if (entry.enabled) {
          turnOff(entry);
          save();
          publish();
        }
        return 'done';
      }
      if (entry.enabled) {
        return 'done';
      }
      // A copy not as pinned is turned on by nothing: it is loaded again, or removed.
      if (entry.asking || entry.damaged) {
        return 'cancelled';
      }
      entry.asking = true;
      let answer: { readonly yes: boolean } | null;
      try {
        answer = await put(ask, enableQuestion(entry.manifest.name, entry.manifest.permissions));
      } finally {
        entry.asking = false;
      }
      // Replaced, removed or found damaged while the question was open: the yes was for another.
      if (answer === null || !answer.yes || byId.get(id) !== entry || entry.damaged) {
        return 'cancelled';
      }
      if (entry.enabled) {
        return 'done';
      }
      // Everything the manifest asks for, and no switch: each switch is a question of its own.
      entry.enabled = true;
      entry.granted.clear();
      for (const permission of entry.manifest.permissions) {
        entry.granted.add(permission);
      }
      entry.switches.clear();
      entry.view = null;
      // Idle, or what its hosts came to before it went off (`turnOff`).
      entry.watch.turnOn();
      save();
      publish();
      return 'done';
    },

    async setSwitch(id, name, on, ask): Promise<ExtensionAnswer> {
      const entry = known(id, 'switch');
      const allowed = (): boolean =>
        !entry.damaged &&
        entry.enabled &&
        shows(entry.manifest, name) &&
        entry.granted.has(SWITCH_NEEDS[name]);
      if (!allowed()) {
        return 'cancelled';
      }
      if (!on) {
        if (entry.switches.delete(name)) {
          if (name === 'interface') {
            regrant(entry);
          }
          save();
          publish();
        }
        return 'done';
      }
      if (entry.switches.has(name)) {
        return 'done';
      }
      if (entry.asking) {
        return 'cancelled';
      }
      entry.asking = true;
      let answer: { readonly yes: boolean } | null;
      try {
        answer = await put(ask, switchQuestion(entry.manifest.name, name));
      } finally {
        entry.asking = false;
      }
      // It may have gone off, or been replaced or removed, while the question was open.
      if (answer === null || !answer.yes || byId.get(id) !== entry || !allowed()) {
        return 'cancelled';
      }
      if (!entry.switches.has(name)) {
        entry.switches.add(name);
        if (name === 'interface') {
          regrant(entry);
        }
        save();
        publish();
      }
      return 'done';
    },

    forgetSites(id) {
      const entry = byId.get(id);
      if (entry === undefined) {
        return;
      }
      // What was answered for this run goes too: the person took back every site of it.
      deps.forgotten?.(id, 'sites');
      if (entry.sites.size > 0) {
        entry.sites.clear();
        save();
        publish();
      }
    },

    restart(id) {
      const entry = byId.get(id);
      // From stopped or broken alone: the watch does nothing else.
      if (entry !== undefined && entry.enabled) {
        entry.watch.restart();
      }
    },

    command(id, command) {
      const entry = byId.get(id);
      if (
        entry !== undefined &&
        entry.enabled &&
        entry.manifest.commands.some((declared) => declared.id === command)
      ) {
        void deliver(id, 'commands.command', { id: command });
      }
    },

    deliver,

    hold(id) {
      const entry = byId.get(id);
      return entry === undefined ? () => undefined : entry.watch.hold();
    },

    name: (id) => byId.get(id)?.manifest.name ?? id,

    holds(id, permission) {
      const entry = byId.get(id);
      return entry !== undefined && holdsNow(entry, permission);
    },

    site(id, origin) {
      const entry = byId.get(id);
      if (entry === undefined || !entry.enabled) {
        return 'ask';
      }
      if (entry.switches.has('every-site')) {
        return 'allow';
      }
      return entry.sites.get(origin) ?? 'ask';
    },

    keepSite(id, origin, setting) {
      const entry = byId.get(id);
      if (
        entry === undefined ||
        !isOrigin(origin) ||
        (setting !== 'allow' && setting !== 'block') ||
        entry.sites.get(origin) === setting
      ) {
        return;
      }
      // Past the limit a new site is not kept, and nothing else changes.
      if (!entry.sites.has(origin) && entry.sites.size >= MAX_SITES) {
        return;
      }
      entry.sites.set(origin, setting);
      save();
      publish();
    },

    listening: () => entries.filter((entry) => holdsNow(entry, 'endpoint')).map(({ id }) => id),

    setView(id, view) {
      const entry = byId.get(id);
      // From a live host alone: the action API's throttle can hand on a view after its host ended, and a broken
      // or stopped extension's view, once cleared, never comes back.
      if (entry !== undefined && entry.enabled && live(entry) && entry.manifest.action !== null) {
        entry.view = view;
        publish();
      }
    },

    manifestOf: (id) => {
      const entry = byId.get(id);
      return entry === undefined || entry.damaged ? null : entry.manifest;
    },

    load: (ask) => folders.load(ask),
    remove: (id, ask) => folders.remove(id, ask),

    close() {
      closed = true;
      for (const entry of entries) {
        const had = live(entry);
        // Its host ends, and a waiting delay with its timer: starting, running and waiting are idle.
        entry.watch.close();
        if (had) {
          deps.ended(entry.id);
        }
      }
      publish();
    },
  };
}
