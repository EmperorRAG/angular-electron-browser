/**
 * Reads what a page sent as the turns of a conversation.
 *
 * A message comes through Chromium as `{ role, content: [{ type, value }], prefix }`. The shape is Chromium's,
 * but every word in it is the page's, and Electron limits neither size nor count: a prompt of 40 MB arrives as
 * readily as one of forty letters. The limits here are the only ones there are, and they come before the
 * tokenizer sees anything.
 *
 * Pure: this file imports types only.
 */
import type { Role, Turn } from './engine';

/** The longest text of one message, in UTF-16 code units. A token is never less than one of them. */
export const MAX_MESSAGE_LENGTH = 32 * 1024;
/** The most text one call may bring, all its messages together. */
export const MAX_CALL_LENGTH = 128 * 1024;
/** The most messages one call may bring: the prompts a conversation starts with, or what one prompt adds. */
export const MAX_MESSAGES = 64;
/** The most parts one message may be made of. */
export const MAX_PARTS = 64;

/**
 * Why a call is refused:
 * - `shape`: it is not what Chromium sends.
 * - `kind`: it holds a picture or sound, and the model reads text only.
 * - `size`: one message is too long, or all of them together are.
 * - `count`: too many messages, or too many parts in one.
 * - `role`: a system prompt anywhere but first in what a conversation starts with, or a `prefix` anywhere but
 *   on a last message by the assistant.
 */
export type MessageProblem = 'shape' | 'kind' | 'size' | 'count' | 'role';

export type MessagesRead =
  | {
      readonly ok: true;
      readonly turns: readonly Turn[];
      /** The last turn is the assistant's, and the answer goes on from it instead of starting anew. */
      readonly prefix: boolean;
    }
  | { readonly ok: false; readonly problem: MessageProblem };

type TextRead =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly problem: MessageProblem };

const ROLES: ReadonlySet<unknown> = new Set<Role>(['system', 'user', 'assistant']);

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const refuse = (
  problem: MessageProblem,
): { readonly ok: false; readonly problem: MessageProblem } => ({
  ok: false,
  problem,
});

/** The text of one message: its parts, one after the other, with nothing put between them. */
function textOf(content: unknown): TextRead {
  if (!Array.isArray(content)) {
    return refuse('shape');
  }
  if (content.length > MAX_PARTS) {
    return refuse('count');
  }
  let text = '';
  for (const part of content as readonly unknown[]) {
    if (!isRecord(part)) {
      return refuse('shape');
    }
    if (part['type'] === 'image' || part['type'] === 'audio') {
      return refuse('kind');
    }
    const value = part['value'];
    if (part['type'] !== 'text' || typeof value !== 'string') {
      return refuse('shape');
    }
    // Before the two are joined: one part alone may be longer than anything allowed.
    if (text.length + value.length > MAX_MESSAGE_LENGTH) {
      return refuse('size');
    }
    text += value;
  }
  return { ok: true, text };
}

/**
 * The turns a call brings, or why it is refused. `opening`: these are the prompts a conversation starts with,
 * the only place a system prompt may stand, and then only first.
 */
export function readMessages(input: unknown, opening: boolean): MessagesRead {
  if (!Array.isArray(input)) {
    return refuse('shape');
  }
  if (input.length > MAX_MESSAGES) {
    return refuse('count');
  }
  const turns: Turn[] = [];
  let length = 0;
  let prefix = false;
  for (const [index, message] of (input as readonly unknown[]).entries()) {
    if (!isRecord(message) || !ROLES.has(message['role'])) {
      return refuse('shape');
    }
    const role = message['role'] as Role;
    if (role === 'system' && !(opening && index === 0)) {
      return refuse('role');
    }
    const marked = message['prefix'];
    if (marked !== undefined && typeof marked !== 'boolean') {
      return refuse('shape');
    }
    if (marked === true) {
      if (role !== 'assistant' || index !== input.length - 1) {
        return refuse('role');
      }
      prefix = true;
    }
    const read = textOf(message['content']);
    if (!read.ok) {
      return read;
    }
    length += read.text.length;
    if (length > MAX_CALL_LENGTH) {
      return refuse('size');
    }
    turns.push({ role, text: read.text });
  }
  return { ok: true, turns, prefix };
}

/** Whether every entry of an `expectedInputs` or `expectedOutputs` list is text. No list at all is text. */
function allText(expected: unknown): boolean {
  if (expected === undefined || expected === null) {
    return true;
  }
  return (
    Array.isArray(expected) &&
    expected.length <= MAX_PARTS &&
    (expected as readonly unknown[]).every((each) => isRecord(each) && each['type'] === 'text')
  );
}

/**
 * Whether the model can take and give what a page says it will send and wants back: text, and nothing else.
 * The languages a page names are not looked at; the model reads and writes many.
 */
export function wantsTextOnly(options: unknown): boolean {
  if (options === undefined || options === null) {
    return true;
  }
  return (
    isRecord(options) && allText(options['expectedInputs']) && allText(options['expectedOutputs'])
  );
}
