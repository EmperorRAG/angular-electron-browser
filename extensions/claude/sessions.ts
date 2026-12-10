/**
 * Sessions (plan A.9): a session is named by the program at connecting, owns its tabs and, for each target, the
 * frame of its last screenshot. It is kept for 30 minutes after its last client left, so that separate runs of the
 * command line go on with the same tabs and coordinates; then its tabs are released (they become the person's
 * ordinary tabs) and its frames go. At most eight are kept. Sessions live in the worker's memory alone.
 *
 * Numbers: every tab and window the extension learns of gets a number, from 1, in one table for the host's life;
 * a tab keeps its number in every session, and a session sees only its own tabs.
 *
 * Pure: imports only its own folder.
 */
import { CLAUDE_LIMITS } from './claude-protocol';
import type { Frame, FrameKey } from './frames';
import type { ConnectedProgram } from './view';

export interface Timers {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  now(): number;
}

export type TabHow = 'opened' | 'handed';

/** One session, as the tools see it. */
export interface Session {
  readonly name: string;
}

/** Where a client stands: the live client of its session, a second one, or one with no session (eight in use). */
export type Standing =
  | { readonly kind: 'live'; readonly session: Session }
  | { readonly kind: 'second'; readonly session: Session }
  | { readonly kind: 'full' }
  | { readonly kind: 'unknown' };

export const SECOND_CLIENT = (session: string): string =>
  `Session ${session} is in use by another program. Give this one another session name (ORIEL_AGENT_SESSION, or --session on the command line).`;
export const SESSIONS_FULL = 'Eight sessions are in use in Oriel; close one first.';

/** What a page asked and was refused, as `targets` hands it over once. */
export interface Refusal {
  readonly what: string;
}

/** The most refusals kept for a tab until they are said. */
const REFUSALS_KEPT = 20;

interface SessionState {
  readonly name: string;
  live: string | null;
  readonly seconds: string[];
  /** The session's tabs (main's ids) and how each came to it, with the moment of the adoption. */
  readonly tabs: Map<string, { readonly how: TabHow; readonly mark: number }>;
  readonly frames: Map<FrameKey, Frame>;
  leftAt: number | null;
  timer: unknown;
}

interface ClientState {
  readonly program: ConnectedProgram;
  readonly wanted: string;
  session: SessionState | null;
}

export interface SessionsDeps {
  readonly timers: Timers;
  /** Hands a tab back to the person: the session that held it was dropped. Never throws. */
  readonly release: (tab: string) => void;
  readonly limits?: { readonly keepMs: number; readonly kept: number };
}

export interface Sessions {
  connect(client: string, program: ConnectedProgram, session: string): void;
  gone(client: string): void;
  /** Where the client stands now; a client without a session tries once more to have one. */
  standing(client: string): Standing;
  /** The programs connected now, in the order they connected. */
  programs(): readonly ConnectedProgram[];

  /** The number of a tab or a window, given at first sight and kept for the host's life. */
  numberOf(kind: 'tab' | 'window', id: string): number;
  /** Main's id for a number, when it names one of that kind. */
  idOf(kind: 'tab' | 'window', n: number): string | null;

  /** A mark taken before asking `targets`: a tab adopted after it is not dropped by `sync`. */
  mark(): number;
  /** The session's tabs, main's ids, in the order they joined. */
  tabsOf(session: Session): readonly string[];
  howOf(session: Session, tab: string): TabHow | null;
  /** The session that holds a tab, if any. */
  ownerOf(tab: string): string | null;
  /** The tab joins the session (it opened it, or claimed it). False when another session holds it. */
  adopt(session: Session, tab: string, how: TabHow): boolean;
  /** The tab leaves the session, with its frames. */
  leave(session: Session, tab: string): void;
  /** Tabs that `targets` (asked after `mark`) no longer lists leave whichever session held them. */
  sync(listed: ReadonlySet<string>, mark: number): void;

  frame(session: Session, key: FrameKey): Frame | undefined;
  keepFrame(session: Session, key: FrameKey, frame: Frame): void;

  /** Keeps what a tab's page asked and was refused until it is said. */
  noteRefused(tab: string, refused: readonly Refusal[]): void;
  /** What a tab's page asked and was refused since it was last said; said once. */
  takeRefused(tab: string): readonly Refusal[];

  /** Every session dropped and every timer cleared. */
  close(): void;
}

export function createSessions(deps: SessionsDeps): Sessions {
  const keepMs = deps.limits?.keepMs ?? CLAUDE_LIMITS.sessionKeepMs;
  const kept = deps.limits?.kept ?? CLAUDE_LIMITS.sessionsKept;
  const sessions = new Map<string, SessionState>();
  const clients = new Map<string, ClientState>();
  const owners = new Map<string, SessionState>();
  const numbers = new Map<string, number>();
  const named = new Map<number, { readonly kind: 'tab' | 'window'; readonly id: string }>();
  const refusals = new Map<string, Refusal[]>();
  let last = 0;
  let marks = 0;

  function stateOf(session: Session): SessionState | undefined {
    const state = sessions.get(session.name);
    return state === session ? state : undefined;
  }

  function drop(state: SessionState): void {
    if (state.timer !== null) {
      deps.timers.clearTimeout(state.timer);
      state.timer = null;
    }
    sessions.delete(state.name);
    for (const tab of state.tabs.keys()) {
      owners.delete(tab);
      deps.release(tab);
    }
    state.tabs.clear();
    state.frames.clear();
  }

  function idle(state: SessionState): boolean {
    return state.live === null && state.seconds.length === 0;
  }

  /** The idle session whose last client left longest ago. */
  function oldestIdle(): SessionState | null {
    let oldest: SessionState | null = null;
    for (const state of sessions.values()) {
      if (idle(state) && (oldest === null || (state.leftAt ?? 0) < (oldest.leftAt ?? 0))) {
        oldest = state;
      }
    }
    return oldest;
  }

  function join(client: string, record: ClientState): void {
    let state = sessions.get(record.wanted);
    if (state === undefined) {
      if (sessions.size >= kept) {
        const oldest = oldestIdle();
        if (oldest === null) {
          record.session = null;
          return;
        }
        drop(oldest);
      }
      state = {
        name: record.wanted,
        live: null,
        seconds: [],
        tabs: new Map(),
        frames: new Map(),
        leftAt: null,
        timer: null,
      };
      sessions.set(state.name, state);
    }
    if (state.timer !== null) {
      deps.timers.clearTimeout(state.timer);
      state.timer = null;
    }
    state.leftAt = null;
    if (state.live === null) {
      state.live = client;
    } else {
      state.seconds.push(client);
    }
    record.session = state;
  }

  function left(state: SessionState): void {
    state.leftAt = deps.timers.now();
    state.timer = deps.timers.setTimeout(() => {
      state.timer = null;
      if (sessions.get(state.name) === state && idle(state)) {
        drop(state);
      }
    }, keepMs);
  }

  return {
    connect(client, program, session) {
      if (clients.has(client)) {
        return;
      }
      const record: ClientState = { program, wanted: session, session: null };
      clients.set(client, record);
      join(client, record);
    },

    gone(client) {
      const record = clients.get(client);
      clients.delete(client);
      const state = record?.session;
      if (state === null || state === undefined || sessions.get(state.name) !== state) {
        return;
      }
      if (state.live === client) {
        state.live = state.seconds.shift() ?? null;
      } else {
        const at = state.seconds.indexOf(client);
        if (at >= 0) {
          state.seconds.splice(at, 1);
        }
      }
      if (idle(state)) {
        left(state);
      }
    },

    standing(client) {
      const record = clients.get(client);
      if (record === undefined) {
        return { kind: 'unknown' };
      }
      if (record.session !== null && sessions.get(record.session.name) !== record.session) {
        // Its session was dropped under it (it cannot be while it holds a client; kept for safety).
        record.session = null;
      }
      if (record.session === null) {
        join(client, record);
      }
      const state = record.session;
      if (state === null) {
        return { kind: 'full' };
      }
      return state.live === client
        ? { kind: 'live', session: state }
        : { kind: 'second', session: state };
    },

    programs() {
      return [...clients.values()].map((record) => record.program);
    },

    numberOf(kind, id) {
      const key = `${kind}:${id}`;
      const known = numbers.get(key);
      if (known !== undefined) {
        return known;
      }
      last += 1;
      numbers.set(key, last);
      named.set(last, { kind, id });
      return last;
    },

    idOf(kind, n) {
      const entry = named.get(n);
      return entry !== undefined && entry.kind === kind ? entry.id : null;
    },

    mark() {
      marks += 1;
      return marks;
    },

    tabsOf(session) {
      const state = stateOf(session);
      return state === undefined ? [] : [...state.tabs.keys()];
    },

    howOf(session, tab) {
      return stateOf(session)?.tabs.get(tab)?.how ?? null;
    },

    ownerOf(tab) {
      return owners.get(tab)?.name ?? null;
    },

    adopt(session, tab, how) {
      const state = stateOf(session);
      if (state === undefined) {
        return false;
      }
      const owner = owners.get(tab);
      if (owner !== undefined && owner !== state) {
        return false;
      }
      marks += 1;
      const known = state.tabs.get(tab);
      state.tabs.set(tab, { how: known?.how ?? how, mark: marks });
      owners.set(tab, state);
      return true;
    },

    leave(session, tab) {
      const state = stateOf(session);
      if (state === undefined || !state.tabs.has(tab)) {
        return;
      }
      state.tabs.delete(tab);
      state.frames.delete(`tab:${tab}`);
      if (owners.get(tab) === state) {
        owners.delete(tab);
      }
    },

    sync(listed, mark) {
      for (const state of sessions.values()) {
        for (const [tab, held] of [...state.tabs]) {
          if (held.mark < mark && !listed.has(tab)) {
            state.tabs.delete(tab);
            state.frames.delete(`tab:${tab}`);
            owners.delete(tab);
            refusals.delete(tab);
          }
        }
      }
    },

    frame(session, key) {
      return stateOf(session)?.frames.get(key);
    },

    keepFrame(session, key, frame) {
      stateOf(session)?.frames.set(key, frame);
    },

    noteRefused(tab, refused) {
      if (refused.length === 0) {
        return;
      }
      const list = refusals.get(tab) ?? [];
      list.push(...refused);
      refusals.set(tab, list.slice(-REFUSALS_KEPT));
    },

    takeRefused(tab) {
      const list = refusals.get(tab) ?? [];
      refusals.delete(tab);
      return list;
    },

    close() {
      for (const state of [...sessions.values()]) {
        if (state.timer !== null) {
          deps.timers.clearTimeout(state.timer);
          state.timer = null;
        }
      }
      sessions.clear();
      clients.clear();
      owners.clear();
    },
  };
}
