/**
 * Main's shapes for extensions (plan A.6): the question a box of the system's puts, the service the rest of main
 * asks, the link to a host and the client that reads it, and the handlers main fills for every operation of the
 * API table. Pure: no `electron` here.
 */
import type {
  ExtensionAnswer,
  ExtensionBreach,
  ExtensionItem,
  ExtensionLoadResult,
  ExtensionPermission,
  ExtensionSwitch,
} from '@oriel/contract';
import type { ApiName, ArgsOf, EventName, OpName } from '../../extension-host/api-table';
import type { Permission } from '../../extension-host/api-types';
import type { Answer, HostStart, ToHost } from '../../extension-host/ext-protocol';
import type { JsonLimits, JsonValue } from '../../extension-host/json-value';
import type { Timers } from '../ipc/throttle';
import type { Store } from '../store';
import type { LoadAsk } from './folder-types';

export type {
  Answer,
  ApiName,
  ArgsOf,
  EventName,
  HostStart,
  JsonValue,
  OpName,
  Permission,
  ToHost,
};

/** A question in a box of the system's. The second button, `no`, is the default. */
export interface Question {
  readonly message: string;
  readonly detail: string;
  readonly yes: string;
  readonly no: string;
  readonly checkbox?: string;
}

/** Puts a question; `null` when nobody answered (the window went, the box was dismissed through `signal`). */
export interface Ask {
  (
    question: Question,
    signal?: AbortSignal,
  ): Promise<{ readonly yes: boolean; readonly checked: boolean } | null>;
}

export interface ExtensionsService extends Store<readonly ExtensionItem[]> {
  enable(id: string, on: boolean, ask: Ask): Promise<ExtensionAnswer>;
  setSwitch(id: string, name: ExtensionSwitch, on: boolean, ask: Ask): Promise<ExtensionAnswer>;
  forgetSites(id: string): void;
  restart(id: string): void;
  command(id: string, command: string): void;
  /** An event to an extension that is on, its host started if needed. */
  deliver(id: string, name: EventName, data: JsonValue): Promise<'sent' | 'busy' | 'off'>;
  /** Keeps its host from its idle end until the returned function is called (a connection, a control session). */
  hold(id: string): () => void;
  name(id: string): string;
  /** On, granted, and for `interface` switched on now. */
  holds(id: string, permission: ExtensionPermission): boolean;
  /** `allow` for all while `every-site` is on. */
  site(id: string, origin: string): 'allow' | 'block' | 'ask';
  keepSite(id: string, origin: string, setting: 'allow' | 'block'): void;
  /** Which extensions listen at the endpoint now: on, and holding `endpoint`. */
  listening(): readonly string[];
  close(): void;
  /** "Load from folder…": the folder dialog, the checks, main's question, Oriel's copy. Never says the path. */
  load(ask: LoadAsk): Promise<ExtensionLoadResult>;
  /**
   * Asks in a box of the system's, then removes an extension loaded from a folder, its copy and the data it kept.
   * Rejects for any other id.
   */
  remove(id: string, ask: LoadAsk): Promise<void>;
}

/** Main's end of one host's message port. */
export interface HostLink {
  post(message: ToHost): void;
  listen(heard: (data: unknown, ports: number) => void): void;
  readonly gone: Promise<void>;
  end(): void;
}

/** One running host, as main talks to it (`host-client.ts`): it never trusts a message. */
export interface HostClient {
  event(name: EventName, data: JsonValue): 'sent' | 'busy';
  hold(): () => void;
  end(): void;
}

/** One file of an extension, held to its pin: its name, its length in bytes, its SHA-256 (64 lower-case hex). */
export interface PinnedFile {
  readonly name: string;
  readonly size: number;
  readonly sha256: string;
}

/**
 * The bytes main checked when a host started (P1's `readBuiltInFiles`): its background module's name, and every
 * file the manifest names by that name. The host's session serves exactly these (P4), and reads nothing again.
 */
export interface ServedFiles {
  readonly background: string;
  readonly files: ReadonlyMap<string, Uint8Array>;
}

/** A call that passed the client's checks: its operation exists, the extension holds its permission, its arguments passed their guard. */
export interface CheckedCall {
  readonly api: string;
  readonly op: string;
  readonly args: unknown;
}

/**
 * Why a host ended: five idle minutes (`idle`), turned off or ended from outside (`off`), its process or its link
 * went (`gone`), or it broke the protocol (`broken`, for the rest of the run).
 */
export type HostEnd =
  | { readonly kind: 'idle' | 'off' | 'gone' }
  | { readonly kind: 'broken'; readonly why: ExtensionBreach };

/** `HOST_LIMITS` as numbers, so that a spec can hand a client small ones. */
export interface HostLimits {
  readonly startMs: number;
  readonly idleMs: number;
  readonly openCalls: number;
  readonly eventsOut: number;
  readonly perSecond: number;
  readonly burst: number;
  readonly message: JsonLimits;
}

/** What a host's client is made from (`createHostClient` in `host-client.ts`, P3). */
export interface HostClientDeps {
  /** What `start` tells the host. */
  readonly start: HostStart;
  /** Opens the host's view and answers main's end of its port (P4's `openExtensionHost`). */
  open(): Promise<HostLink>;
  /** Runs a checked call through main's handlers (`api-calls.ts`); the signal aborts at the call's time limit and at the end. */
  call(call: CheckedCall, signal: AbortSignal): Promise<Answer>;
  /** What the extension holds now: a call or an event that needs another permission is refused. */
  readonly granted: ReadonlySet<Permission>;
  readonly timers: Timers;
  readonly limits: HostLimits;
  /** Once, whatever ended it. */
  ended(end: HostEnd): void;
  /** The host said `ready`. */
  ready(): void;
}

export type NamespaceHandlers<N extends ApiName> = {
  readonly [O in OpName<N>]: (
    args: ArgsOf<N, O>,
    caller: { readonly id: string; readonly signal: AbortSignal },
  ) => Promise<Answer> | Answer;
};

export type ApiHandlers = { readonly [N in ApiName]: NamespaceHandlers<N> };
