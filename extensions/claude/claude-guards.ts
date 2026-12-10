/**
 * The guard of what a program sends the Claude extension (plan A.9). A program is a stranger: a message that is
 * not exactly a call or a cancel is dropped. The bridge writes its own reader of `FromClaude`; this file is the
 * extension's alone.
 *
 * Pure: imports only the protocol.
 */
import type { ToClaude } from './claude-protocol';

/** A tool's name: 1 to 64 characters of `[a-z_]`. */
export const TOOL_NAME = /^[a-z_]{1,64}$/;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Exactly these keys, each its own: a message carries nothing that is not named here. */
function hasOnly(value: Readonly<Record<string, unknown>>, keys: readonly string[]): boolean {
  const own = Reflect.ownKeys(value);
  return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

/** A call's id: a whole number from 1 that a double holds exactly. */
function isId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

/** `{ op: 'call', id, tool, args }` or `{ op: 'cancel', id }`, by own keys alone. Never throws. */
export function isToClaude(value: unknown): value is ToClaude {
  try {
    if (!isRecord(value)) {
      return false;
    }
    if (hasOnly(value, ['op', 'id', 'tool', 'args'])) {
      return (
        value['op'] === 'call' &&
        isId(value['id']) &&
        typeof value['tool'] === 'string' &&
        TOOL_NAME.test(value['tool'])
      );
    }
    if (hasOnly(value, ['op', 'id'])) {
      return value['op'] === 'cancel' && isId(value['id']);
    }
    return false;
  } catch {
    // A proxy, or a getter that throws: not a message.
    return false;
  }
}
