/**
 * The protocol between main and an extension's host (`oriel://ext-host/host.html`), over the one message port
 * main hands the host's page. Main treats every message from the host as hostile: each is read through
 * `isFromHost` and measured before it is used.
 */
import type { EventName } from './api-table';
import { PERMISSIONS, type Permission } from './api-types';
import { measureJson, type JsonValue } from './json-value';

/** The engine's preload hands the port on, unchanged: the host takes the same preload. */
export const HOST_PORT_CHANNEL = 'engine:port';

export const HOST_LIMITS = {
  startMs: 30_000,
  idleMs: 5 * 60_000,
  openCalls: 32,
  eventsOut: 64,
  perSecond: 200,
  burst: 400,
  message: { units: 9_000_000, depth: 16, entries: 4_096 },
} as const;

export interface HostStart {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly granted: readonly Permission[];
  readonly background: string;
  readonly commands: readonly string[];
}

export type ApiError =
  'unknown' | 'permission' | 'arguments' | 'failed' | 'timeout' | 'stopped' | 'quota' | 'busy';

export type ToHost =
  | { readonly type: 'start'; readonly extension: HostStart }
  | { readonly type: 'result'; readonly n: number; readonly ok: true; readonly value: JsonValue }
  /** `detail`, when there is one, is what the operation said (A.7's code, for automation). */
  | {
      readonly type: 'result';
      readonly n: number;
      readonly ok: false;
      readonly error: ApiError;
      readonly detail?: JsonValue;
    }
  | {
      readonly type: 'event';
      readonly e: number;
      readonly name: EventName;
      readonly data: JsonValue;
    };

export type FromHost =
  /** Once, within `startMs` of `start`. */
  | { readonly type: 'ready' }
  /** `n` is the last call's plus one. */
  | {
      readonly type: 'call';
      readonly n: number;
      readonly api: string;
      readonly op: string;
      readonly args: JsonValue;
    }
  /** Once for each event. */
  | { readonly type: 'done'; readonly e: number }
  /** Said by `host.js`. */
  | { readonly type: 'failed'; readonly what: 'script' | 'shape' | 'size' | 'ports' | 'rate' };

/** Copies of the host folder's own: it imports nothing from main or the contract. */
const EXTENSION_ID = /^[a-z][a-z0-9-]{1,31}$/;
const EXTENSION_COMMAND = /^[a-z][a-z0-9-]{0,31}$/;
const EXTENSION_NAME = /^[\x20-\x7e]{1,40}$/;
const VERSION = /^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/;
const FILE_NAME = /^[a-z0-9][a-z0-9_-]{0,58}\.js$/;
/** The manifest's limit on its commands. */
const MAX_COMMANDS = 8;
/** An operation's namespace or name. Whether it names a real one is the client's question, not the guard's. */
const API_NAME = /^[a-z][A-Za-z0-9]{0,31}$/;

const API_ERRORS: Readonly<Record<ApiError, true>> = {
  unknown: true,
  permission: true,
  arguments: true,
  failed: true,
  timeout: true,
  stopped: true,
  quota: true,
  busy: true,
};
/**
 * The table's event names, copied here: importing a value out of `api-table.ts` would close a cycle of imports
 * (`api-endpoint.ts` imports `HOST_LIMITS` out of this file, and `api-table.ts` reads `ENDPOINT` as it loads), and the
 * module loaded first would find the table without the namespace it imports. A record of every `EventName`: a
 * name missing here or one the table does not have does not compile.
 */
const EVENT_NAMES: Readonly<Record<EventName, true>> = {
  'commands.command': true,
  'automation.changed': true,
  'endpoint.connected': true,
  'endpoint.message': true,
  'endpoint.gone': true,
};

const FAILURES: Readonly<Record<Extract<FromHost, { type: 'failed' }>['what'], true>> = {
  script: true,
  shape: true,
  size: true,
  ports: true,
  rate: true,
};

/**
 * The own properties of `value`, read without running a getter, when it is a plain object (no array, of
 * `Object.prototype` or none) whose own keys are exactly `keys`, each an enumerable data property; else null.
 */
function fields<K extends string>(
  value: unknown,
  keys: readonly K[],
): Readonly<Record<K, unknown>> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return null;
  }
  if (Reflect.ownKeys(value).length !== keys.length) {
    return null;
  }
  const read: Partial<Record<K, unknown>> = Object.create(null) as Partial<Record<K, unknown>>;
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor)) {
      return null;
    }
    read[key] = descriptor.value;
  }
  return read as Readonly<Record<K, unknown>>;
}

/** The message's own `type`, read without a getter, or null. */
function typeOf(value: unknown): unknown {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const descriptor = Object.getOwnPropertyDescriptor(value, 'type');
  return descriptor !== undefined && 'value' in descriptor ? descriptor.value : null;
}

/** A plain array of at most `max` items, each passing `item` once (no two the same), or false. */
function uniqueList(value: unknown, max: number, item: (value: unknown) => boolean): boolean {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    return false;
  }
  if (value.length > max || Reflect.ownKeys(value).length !== value.length + 1) {
    return false;
  }
  const seen = new Set<unknown>();
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (descriptor === undefined || !('value' in descriptor)) {
      return false;
    }
    const entry: unknown = descriptor.value;
    if (!item(entry) || seen.has(entry)) {
      return false;
    }
    seen.add(entry);
  }
  return true;
}

/** A call's or an event's number: a safe integer of at least 1. */
function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function matches(pattern: RegExp, value: unknown): value is string {
  return typeof value === 'string' && pattern.test(value);
}

/** Plain JSON within one message's limits. */
function isMessageJson(value: unknown): value is JsonValue {
  return measureJson(value, HOST_LIMITS.message) !== null;
}

function isPermission(value: unknown): value is Permission {
  return typeof value === 'string' && (PERMISSIONS as readonly string[]).includes(value);
}

function isEventName(value: unknown): value is EventName {
  return typeof value === 'string' && Object.hasOwn(EVENT_NAMES, value);
}

function isApiError(value: unknown): value is ApiError {
  return typeof value === 'string' && Object.hasOwn(API_ERRORS, value);
}

function isHostStart(value: unknown): value is HostStart {
  const start = fields(value, ['id', 'name', 'version', 'granted', 'background', 'commands']);
  return (
    start !== null &&
    matches(EXTENSION_ID, start.id) &&
    matches(EXTENSION_NAME, start.name) &&
    matches(VERSION, start.version) &&
    uniqueList(start.granted, PERMISSIONS.length, isPermission) &&
    matches(FILE_NAME, start.background) &&
    uniqueList(start.commands, MAX_COMMANDS, (command) => matches(EXTENSION_COMMAND, command))
  );
}

/** What main may post to a host: exactly A.4's shapes, every size within `HOST_LIMITS.message`. */
export function isToHost(value: unknown): value is ToHost {
  switch (typeOf(value)) {
    case 'start': {
      const message = fields(value, ['type', 'extension']);
      return message !== null && isHostStart(message.extension);
    }
    case 'result': {
      const ok = fields(value, ['type', 'n', 'ok', 'value']);
      if (ok !== null) {
        return ok.ok === true && isCount(ok.n) && isMessageJson(ok.value);
      }
      const failed = fields(value, ['type', 'n', 'ok', 'error']);
      if (failed !== null) {
        return failed.ok === false && isCount(failed.n) && isApiError(failed.error);
      }
      // A detail is measured with the rest of the message: the whole of it, as read, within the limits.
      const detailed = fields(value, ['type', 'n', 'ok', 'error', 'detail']);
      return (
        detailed !== null &&
        detailed.ok === false &&
        isCount(detailed.n) &&
        isApiError(detailed.error) &&
        isMessageJson(detailed)
      );
    }
    case 'event': {
      const message = fields(value, ['type', 'e', 'name', 'data']);
      return (
        message !== null &&
        isCount(message.e) &&
        isEventName(message.name) &&
        isMessageJson(message.data)
      );
    }
    default:
      return false;
  }
}

/** What a host may say to main: exactly A.4's shapes, every size within `HOST_LIMITS.message`. */
export function isFromHost(value: unknown): value is FromHost {
  switch (typeOf(value)) {
    case 'ready':
      return fields(value, ['type']) !== null;
    case 'call': {
      const message = fields(value, ['type', 'n', 'api', 'op', 'args']);
      return (
        message !== null &&
        isCount(message.n) &&
        matches(API_NAME, message.api) &&
        matches(API_NAME, message.op) &&
        isMessageJson(message.args)
      );
    }
    case 'done': {
      const message = fields(value, ['type', 'e']);
      return message !== null && isCount(message.e);
    }
    case 'failed': {
      const message = fields(value, ['type', 'what']);
      return (
        message !== null &&
        typeof message.what === 'string' &&
        Object.hasOwn(FAILURES, message.what)
      );
    }
    default:
      return false;
  }
}

/** One operation of the API: who may call it, the guard of its arguments, and its time limit. */
export interface Operation<A> {
  readonly permission: Permission | null;
  readonly args: (value: unknown) => value is A;
  readonly ms: number;
}

/** One event main sends an extension: who may hear it, and the guard of its data. */
export interface EventSpec<D> {
  readonly permission: Permission | null;
  readonly data: (value: unknown) => value is D;
}

export type Answer =
  | { readonly ok: true; readonly value: JsonValue }
  | { readonly ok: false; readonly error: ApiError; readonly detail?: JsonValue };
