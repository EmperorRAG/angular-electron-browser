/**
 * The API as one table, shared by main and the host: each operation's permission, the guard of its arguments
 * and its time limit. Main fills a handler for each operation (`ApiHandlers` in
 * `electron/main/extensions/types.ts`), or it does not compile.
 */
import { AUTOMATION, AUTOMATION_EVENTS } from './api-automation';
import { CORE, CORE_EVENTS } from './api-core';
import { ENDPOINT, ENDPOINT_EVENTS } from './api-endpoint';
import type { EventSpec, Operation } from './ext-protocol';

export const API_TABLE = { ...CORE, automation: AUTOMATION, endpoint: ENDPOINT } as const;

export const EVENT_TABLE = { ...CORE_EVENTS, ...AUTOMATION_EVENTS, ...ENDPOINT_EVENTS } as const;

export type ApiTable = typeof API_TABLE;
export type ApiName = keyof ApiTable;
export type OpName<N extends ApiName> = keyof ApiTable[N] & string;
export type ArgsOf<N extends ApiName, O extends OpName<N>> =
  ApiTable[N][O] extends Operation<infer A> ? A : never;
export type EventName = keyof typeof EVENT_TABLE;
export type EventData<E extends EventName> =
  (typeof EVENT_TABLE)[E] extends EventSpec<infer D> ? D : never;

function own(table: object, key: string): unknown {
  return Object.hasOwn(table, key) ? (table as Readonly<Record<string, unknown>>)[key] : undefined;
}

/** The operation `api.op`, by own keys alone: nothing an object inherits names an operation. */
export function operationOf(api: string, op: string): Operation<unknown> | null {
  const namespace = own(API_TABLE, api);
  if (typeof namespace !== 'object' || namespace === null) {
    return null;
  }
  const operation = own(namespace, op);
  return typeof operation === 'object' && operation !== null
    ? (operation as Operation<unknown>)
    : null;
}

export function isEventName(value: unknown): value is EventName {
  return typeof value === 'string' && Object.hasOwn(EVENT_TABLE, value);
}
