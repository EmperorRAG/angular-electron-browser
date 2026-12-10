/**
 * The operations every extension has, whatever it was granted: its toolbar action's view, and the event of a
 * command its manifest declares. C adds `storage.get`, `storage.set` and `storage.remove`.
 */
import { STORAGE } from './api-storage';
import type { EventSpec, Operation } from './ext-protocol';

export interface ViewLineRequest {
  readonly text: string;
  readonly tone: 'normal' | 'muted' | 'warning';
}

/**
 * What an extension asks its action to show. A button names a command of its manifest; Oriel labels it with the
 * manifest's title for that command, never with words of the view's.
 */
export interface ViewRequest {
  readonly lines: readonly ViewLineRequest[];
  readonly buttons: readonly { readonly command: string }[];
  readonly badge: string | null;
}

export interface CommandEventData {
  readonly id: string;
}

/** Copies of the contract's `ACTION_LIMITS` and `EXTENSION_COMMAND`: the host folder imports only itself. */
const VIEW_LIMITS = { lines: 12, line: 200, buttons: 6 } as const;
const COMMAND = /^[a-z][a-z0-9-]{0,31}$/;
const BADGE = /^[0-9A-Za-z+!]{1,4}$/;
/** A control, format, line-separator or paragraph-separator character. */
const UNSHOWN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const TONES: readonly unknown[] = ['normal', 'muted', 'warning'];

/**
 * The own properties of `value`, read without running a getter, when it is a plain object (no array, of
 * `Object.prototype` or none) whose own keys are exactly `keys`, each an enumerable data property; else null.
 */
function viewFields<K extends string>(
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

/** The items of a plain array of at most `max`, read without a getter, or null. */
function viewItems(value: unknown, max: number): readonly unknown[] | null {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    return null;
  }
  if (value.length > max || Reflect.ownKeys(value).length !== value.length + 1) {
    return null;
  }
  const items: unknown[] = [];
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (descriptor === undefined || !('value' in descriptor)) {
      return null;
    }
    items.push(descriptor.value);
  }
  return items;
}

function isViewLine(value: unknown): value is ViewLineRequest {
  const line = viewFields(value, ['text', 'tone']);
  return (
    line !== null &&
    typeof line.text === 'string' &&
    line.text.length >= 1 &&
    line.text.length <= VIEW_LIMITS.line &&
    !UNSHOWN.test(line.text) &&
    TONES.includes(line.tone)
  );
}

function isViewButtons(value: unknown): boolean {
  const buttons = viewItems(value, VIEW_LIMITS.buttons);
  if (buttons === null) {
    return false;
  }
  const seen = new Set<string>();
  for (const item of buttons) {
    const button = viewFields(item, ['command']);
    if (button === null || typeof button.command !== 'string' || !COMMAND.test(button.command)) {
      return false;
    }
    if (seen.has(button.command)) {
      return false;
    }
    seen.add(button.command);
  }
  return true;
}

/**
 * Exactly `{ lines, buttons, badge }`: at most 12 lines, each `{ text, tone }` of 1 to 200 units with no
 * control, format or separator character; at most 6 buttons, each `{ command }` naming a command once (its label
 * is the manifest's); a badge of 1 to 4 of `0-9A-Za-z+!`, or null.
 */
export function isViewRequest(value: unknown): value is ViewRequest {
  const view = viewFields(value, ['lines', 'buttons', 'badge']);
  if (view === null) {
    return false;
  }
  const lines = viewItems(view.lines, VIEW_LIMITS.lines);
  return (
    lines !== null &&
    lines.every(isViewLine) &&
    isViewButtons(view.buttons) &&
    (view.badge === null || (typeof view.badge === 'string' && BADGE.test(view.badge)))
  );
}

/** Exactly `{ id }`, a command id. */
export function isCommandEvent(value: unknown): value is CommandEventData {
  const event = viewFields(value, ['id']);
  return event !== null && typeof event.id === 'string' && COMMAND.test(event.id);
}

export const CORE = {
  action: {
    setView: { permission: null, args: isViewRequest, ms: 1_000 },
  },
  storage: STORAGE,
} as const satisfies Readonly<Record<string, Readonly<Record<string, Operation<unknown>>>>>;

export const CORE_EVENTS = {
  'commands.command': { permission: null, data: isCommandEvent },
} as const satisfies Readonly<Record<string, EventSpec<unknown>>>;
