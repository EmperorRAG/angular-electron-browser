/**
 * Runtime checks for everything the window UI sends. The main process trusts no argument until its guard has
 * passed: the UI is our own code, but a renderer is never a trust boundary we rely on.
 */
import type { InvokeArg, InvokeChannel } from './channels';
import { isCommandId } from './commands';

/** Chromium refuses longer addresses. */
export const MAX_URL_LENGTH = 2 * 1024 * 1024;
const MAX_INSET = 100_000;

type Guard<T> = (value: unknown) => value is T;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNothing(value: unknown): value is undefined {
  return value === undefined;
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 64;
}

function isUrlText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_URL_LENGTH;
}

function isDistance(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_INSET;
}

function isIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_INSET;
}

function optional<T>(value: unknown, guard: Guard<T>): value is T | undefined {
  return value === undefined || guard(value);
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean';
}

function hasOnly(value: Readonly<Record<string, unknown>>, ...keys: readonly string[]): boolean {
  return Object.keys(value).every((key) => keys.includes(key));
}

function isTabRef(value: unknown): value is InvokeArg<'tab:close'> {
  return isRecord(value) && hasOnly(value, 'id') && isId(value['id']);
}

export const INVOKE_GUARDS: { readonly [K in InvokeChannel]: Guard<InvokeArg<K>> } = {
  'state:get': isNothing,
  'ui:ready': isNothing,
  'layout:insets': (value): value is InvokeArg<'layout:insets'> =>
    isRecord(value) &&
    hasOnly(value, 'top', 'right', 'bottom', 'left') &&
    isDistance(value['top']) &&
    isDistance(value['right']) &&
    isDistance(value['bottom']) &&
    isDistance(value['left']),
  'layout:overlay': (value): value is InvokeArg<'layout:overlay'> =>
    isRecord(value) && hasOnly(value, 'open') && isBoolean(value['open']),
  'focus:page': isNothing,
  'tab:new': (value): value is InvokeArg<'tab:new'> =>
    value === undefined ||
    (isRecord(value) &&
      hasOnly(value, 'url', 'background') &&
      optional(value['url'], isUrlText) &&
      optional(value['background'], isBoolean)),
  'tab:close': isTabRef,
  'tab:activate': isTabRef,
  'tab:move': (value): value is InvokeArg<'tab:move'> =>
    isRecord(value) &&
    hasOnly(value, 'id', 'toIndex') &&
    isId(value['id']) &&
    isIndex(value['toIndex']),
  'nav:go': (value): value is InvokeArg<'nav:go'> =>
    isRecord(value) && hasOnly(value, 'id', 'url') && isId(value['id']) && isUrlText(value['url']),
  'nav:back': isTabRef,
  'nav:forward': isTabRef,
  'nav:reload': isTabRef,
  'nav:stop': isTabRef,
  'command:run': (value): value is InvokeArg<'command:run'> =>
    isRecord(value) && hasOnly(value, 'id') && isCommandId(value['id']),
};
