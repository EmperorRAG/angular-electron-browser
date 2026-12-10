/**
 * The Claude extension's own protocol (plan A.9): what a client of the endpoint (the bridge) and the extension say
 * to each other inside the endpoint's `msg` lines. Imports nothing: the bridge shares this file, and the
 * extension's worker imports it from its own folder.
 */

/** Codes an error carries: A.7's, and the extension's own (`stale-shot`, `unknown-tool`, `arguments`). */
export type ErrorCode =
  | 'not-allowed'
  | 'not-yours'
  | 'site-asked'
  | 'site-refused'
  | 'stopped'
  | 'gone'
  | 'crashed'
  | 'stale-ref'
  | 'busy'
  | 'asking'
  | 'devtools'
  | 'dialog'
  | 'out-of-reach'
  | 'timeout'
  | 'invalid'
  | 'stale-shot'
  | 'unknown-tool'
  | 'arguments';

export type ToClaude =
  { op: 'call'; id: number; tool: string; args: unknown } | { op: 'cancel'; id: number };

export type Part =
  | { type: 'text'; text: string }
  | { type: 'image'; mime: 'image/jpeg' | 'image/png'; data: string };

export type FromClaude =
  | { op: 'result'; id: number; content: readonly Part[] }
  /** `message` is one a model can act on. */
  | { op: 'error'; id: number; code: ErrorCode; message: string };

export const CLAUDE_LIMITS = { callsOpen: 4, sessionKeepMs: 1_800_000, sessionsKept: 8 } as const;
