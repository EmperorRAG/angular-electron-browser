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
 *   until the person presses Start again; a host that breaks the protocol leaves it broken for the run.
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
} from '@oriel/contract';
import { HOST_LIMITS } from '../../extension-host/ext-protocol';
import { restartDelay, RESTART_WINDOW_MS } from '../ai/ai-policy';
import type { Timers } from '../ipc/throttle';
import { createStore } from '../store';
import { createApiCalls } from './api-calls';
import type { BuiltIn } from './built-ins';
import { type ExtensionsDocument, type InstalledRecord, MAX_SITES } from './extensions-document';
import type { ExtensionManifest } from './manifest';
import { enableQuestion, switchQuestion } from './questions';
import type {
  ApiHandlers,
  Ask,
  EventName,
  ExtensionsService,
  HostClient,
  HostClientDeps,
  HostEnd,
  HostLink,
  HostStart,
  JsonValue,
  Question,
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
  /** P4's `openExtensionHost`, given the extension's checked bytes. Rejects when the view does not open. */
  open(id: string): Promise<HostLink>;
  /** P3's `createHostClient`. A dependency so that the spec can hand in a fake. */
  client(deps: HostClientDeps): HostClient;
  /** Late: the handlers need this service (P3's action API, U7's automation API, E1's endpoint API). */
  handlers(): ApiHandlers;
  /** An extension's host has ended or the extension went off: `app/services.ts` ends its control (`Automation.ended`), then its programs at the endpoint (`Endpoint.ended`). */
  ended(id: string): void;
  readonly timers: Timers;
  readonly now: () => number;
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
const IDLE: ExtensionStatus = { kind: 'idle' };

/** One host while it lives. `client` is `null` only while `deps.client` is making it. */
interface Host {
  client: HostClient | null;
}

/** A hold on an extension's hosts: the release of the hold it took on the host there is now. */
interface Hold {
  release: (() => void) | null;
}

/** One built-in, and all the service knows of it. */
interface Entry {
  readonly id: string;
  readonly manifest: ExtensionManifest;
  enabled: boolean;
  readonly granted: Set<ExtensionPermission>;
  readonly switches: Set<ExtensionSwitch>;
  /** The person's answers for this extension alone, in the order they were kept. */
  readonly sites: Map<string, 'allow' | 'block'>;
  status: ExtensionStatus;
  host: Host | null;
  readonly holds: Set<Hold>;
  /** When its hosts died, within the last ten minutes. */
  deaths: readonly number[];
  /** While `waiting`: when the delay has passed, and its timer. */
  waitUntil: number | null;
  waitTimer: { readonly handle: unknown } | null;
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
  const entries: readonly Entry[] = deps.builtIns.map(({ manifest }) => ({
    id: manifest.id,
    manifest,
    enabled: false,
    granted: new Set(),
    switches: new Set(),
    sites: new Map(),
    status: OFF,
    host: null,
    holds: new Set(),
    deaths: [],
    waitUntil: null,
    waitTimer: null,
    view: null,
    asking: false,
  }));
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const calls = createApiCalls({ handlers: () => deps.handlers() });
  let closed = false;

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
    entry.status = entry.enabled ? IDLE : OFF;
  };

  // A seeded run reads nothing and writes nothing, whatever record it is handed.
  const record = deps.seeded ? null : deps.record;
  if (record !== null) {
    const { installed } = record.load();
    // An id that appears twice is dropped whole: neither record can be trusted to be the one Oriel wrote.
    const seen = new Map<string, number>();
    for (const record of installed) {
      seen.set(record.id, (seen.get(record.id) ?? 0) + 1);
    }
    for (const record of installed) {
      const entry = byId.get(record.id);
      if (entry !== undefined && seen.get(record.id) === 1 && record.origin === 'built-in') {
        take(entry, record);
      }
    }
  }
  if (deps.seeded) {
    const entry = byId.get(SEEDED_EXTENSION);
    if (entry !== undefined) {
      entry.enabled = true;
      entry.status = IDLE;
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
      origin: 'built-in',
      permissions: manifest.permissions,
      enabled: entry.enabled,
      switches: EXTENSION_SWITCHES.filter((name) => shows(manifest, name)).map((name) => ({
        name,
        on: entry.switches.has(name),
      })),
      sites: entry.sites.size,
      status: entry.enabled ? entry.status : OFF,
      action:
        manifest.action === null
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
  const publish = (): void => {
    const next = entries.map(itemOf);
    const text = JSON.stringify(next);
    if (text !== shown) {
      shown = text;
      items.set(next);
    }
  };

  /** The whole document: every built-in that is on or has a site kept. Nothing in a seeded run. */
  const save = (): void => {
    if (record === null) {
      return;
    }
    const installed: InstalledRecord[] = entries
      .filter((entry) => entry.enabled || entry.sites.size > 0)
      .map((entry) => ({
        id: entry.id,
        origin: 'built-in',
        version: entry.manifest.version,
        enabled: entry.enabled,
        granted: entry.manifest.permissions.filter((permission) => entry.granted.has(permission)),
        switches: EXTENSION_SWITCHES.filter((name) => entry.switches.has(name)),
        sites: Object.fromEntries(entry.sites),
        files: [],
      }));
    record.save({ installed });
  };

  const holdsNow = (entry: Entry, permission: ExtensionPermission): boolean =>
    entry.enabled &&
    entry.granted.has(permission) &&
    (permission !== 'interface' || entry.switches.has('interface'));

  const clearWait = (entry: Entry): void => {
    if (entry.waitTimer !== null) {
      deps.timers.clearTimeout(entry.waitTimer.handle);
    }
    entry.waitTimer = null;
    entry.waitUntil = null;
  };

  /** Ends the host there is, from main's side: what its client says of its end after this is not heard. */
  const endHost = (entry: Entry): boolean => {
    const host = entry.host;
    if (host === null) {
      return false;
    }
    entry.host = null;
    for (const hold of entry.holds) {
      hold.release = null;
    }
    host.client?.end();
    return true;
  };

  /** A host's process ended: started again after a delay, or the extension stops. */
  const died = (entry: Entry): void => {
    const now = deps.now();
    entry.deaths = [...entry.deaths.filter((at) => now - at < RESTART_WINDOW_MS), now];
    const delay = restartDelay(entry.deaths, now);
    if (delay === null) {
      entry.status = { kind: 'stopped', deaths: entry.deaths.length };
      return;
    }
    entry.status = { kind: 'waiting' };
    entry.waitUntil = now + delay;
    const timer = {
      handle: deps.timers.setTimeout(() => {
        if (entry.waitTimer === timer) {
          entry.waitTimer = null;
          entry.waitUntil = null;
          entry.status = IDLE;
          publish();
        }
      }, delay),
    };
    entry.waitTimer = timer;
  };

  /** The client of a host said it ended: once for each client. */
  const hostEnded = (entry: Entry, host: Host, end: HostEnd): void => {
    if (entry.host !== host) {
      // Ended from main's side, which has said so already.
      return;
    }
    entry.host = null;
    for (const hold of entry.holds) {
      hold.release = null;
    }
    switch (end.kind) {
      case 'idle':
      case 'off':
        entry.status = entry.enabled ? IDLE : OFF;
        break;
      case 'gone':
        died(entry);
        break;
      case 'broken':
        entry.status = { kind: 'broken', why: end.why };
        entry.view = null;
        break;
    }
    deps.ended(entry.id);
    publish();
  };

  /** A host for the extension, with what it holds now. */
  const startHost = (entry: Entry): HostClient | null => {
    const { manifest, id } = entry;
    const granted = manifest.permissions.filter((permission) => holdsNow(entry, permission));
    const host: Host = { client: null };
    entry.host = host;
    entry.status = { kind: 'starting' };
    const client = deps.client({
      start: hostStartOf(manifest, granted),
      open: () => deps.open(id),
      call: (call, signal) => calls({ id }, call, signal),
      granted: new Set(granted),
      timers: deps.timers,
      limits: HOST_LIMITS,
      ready() {
        if (entry.host === host) {
          entry.status = { kind: 'running' };
          publish();
        }
      },
      ended: (end) => hostEnded(entry, host, end),
    });
    if (entry.host !== host) {
      // It ended while it was being made.
      return null;
    }
    host.client = client;
    for (const hold of entry.holds) {
      hold.release = client.hold();
    }
    return client;
  };

  /** A grant changed: the host ends, and the next event starts one with the new grant. Not a death. */
  const regrant = (entry: Entry): void => {
    if (endHost(entry) && (entry.status.kind === 'starting' || entry.status.kind === 'running')) {
      entry.status = IDLE;
    }
    deps.ended(entry.id);
  };

  /**
   * Off: shown `off`, and no host runs. What its hosts came to is kept for when it is turned on again, as P3's
   * `host-watch.ts` keeps it: broken or stopped until the person presses Start again, waiting until its delay
   * has passed, with its deaths. Turning it off and on is never a way round Start again or a delay.
   */
  const turnOff = (entry: Entry): void => {
    entry.enabled = false;
    entry.granted.clear();
    entry.switches.clear();
    entry.view = null;
    endHost(entry);
    if (entry.status.kind === 'starting' || entry.status.kind === 'running') {
      entry.status = IDLE;
    }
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
    if (closed || entry === undefined || !entry.enabled) {
      return 'off';
    }
    const { kind } = entry.status;
    if (kind === 'stopped' || kind === 'broken') {
      return 'off';
    }
    if (kind === 'waiting') {
      if (entry.waitUntil !== null && deps.now() < entry.waitUntil) {
        return 'busy';
      }
      clearWait(entry);
      entry.status = IDLE;
    }
    let client = entry.host?.client ?? null;
    if (entry.host === null) {
      client = startHost(entry);
      publish();
    }
    return client === null ? 'busy' : client.event(name, data);
  };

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
      if (entry.asking) {
        return 'cancelled';
      }
      entry.asking = true;
      let answer: { readonly yes: boolean } | null;
      try {
        answer = await put(ask, enableQuestion(entry.manifest.name, entry.manifest.permissions));
      } finally {
        entry.asking = false;
      }
      if (answer === null || !answer.yes) {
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
      if (entry.status.kind === 'off') {
        entry.status = IDLE;
      }
      save();
      publish();
      return 'done';
    },

    async setSwitch(id, name, on, ask): Promise<ExtensionAnswer> {
      const entry = known(id, 'switch');
      const allowed = (): boolean =>
        entry.enabled && shows(entry.manifest, name) && entry.granted.has(SWITCH_NEEDS[name]);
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
      // It may have gone off while the question was open.
      if (answer === null || !answer.yes || !allowed()) {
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
      if (entry !== undefined && entry.sites.size > 0) {
        entry.sites.clear();
        save();
        publish();
      }
    },

    restart(id) {
      const entry = byId.get(id);
      if (
        entry !== undefined &&
        entry.enabled &&
        (entry.status.kind === 'stopped' || entry.status.kind === 'broken')
      ) {
        entry.deaths = [];
        clearWait(entry);
        entry.status = IDLE;
        publish();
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
      if (entry === undefined) {
        return () => undefined;
      }
      const hold: Hold = { release: entry.host?.client?.hold() ?? null };
      entry.holds.add(hold);
      return () => {
        if (entry.holds.delete(hold)) {
          const release = hold.release;
          hold.release = null;
          release?.();
        }
      };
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
      if (
        entry !== undefined &&
        entry.enabled &&
        entry.host !== null &&
        entry.manifest.action !== null
      ) {
        entry.view = view;
        publish();
      }
    },

    manifestOf: (id) => byId.get(id)?.manifest ?? null,

    close() {
      closed = true;
      for (const entry of entries) {
        clearWait(entry);
        if (entry.status.kind === 'waiting') {
          entry.status = IDLE;
        }
        if (endHost(entry)) {
          if (entry.status.kind === 'starting' || entry.status.kind === 'running') {
            entry.status = IDLE;
          }
          deps.ended(entry.id);
        }
      }
      publish();
    },
  };
}
