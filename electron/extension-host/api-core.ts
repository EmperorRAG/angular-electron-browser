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

/** Stand-in of the lead commit: answers false until P3 writes it. */
export function isViewRequest(value: unknown): value is ViewRequest {
  void value;
  return false;
}

/** Stand-in of the lead commit: answers false until P3 writes it. */
export function isCommandEvent(value: unknown): value is CommandEventData {
  void value;
  return false;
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
