/**
 * The messages between the main process and the engine view, over one message port, and the limits both ends
 * keep. The two share this file, and it imports nothing. Each end reads what arrives through a guard: main
 * treats the view as hostile, because the engine works on text of pages.
 */

/** What one `translate` holds at most. A text over the limit is not sent, and its block stays as it is. */
export const MAX_BATCH_TEXTS = 16;
export const MAX_BATCH_LENGTH = 6_000;
export const MAX_TEXT_LENGTH = 6_000;

/** The longest answer main takes for a text of `length` characters. */
export const maxAnswerLength = (length: number): number => length * 8 + 256;

/** How long main waits: for the engine to start, for a pair's files to load, for one batch. */
export const ENGINE_START_MS = 30_000;
export const ENGINE_LOAD_MS = 60_000;
export const ENGINE_BATCH_MS = 60_000;

/** An engine view that has had nothing to do for this long is ended. */
export const ENGINE_IDLE_MS = 5 * 60_000;

/** A pair's name in the messages: `de-en`. */
export const pairOf = (from: string, to: string): string => `${from}-${to}`;

export type ToEngine =
  /** `wasm` is the engine's binary. `null` asks for the engine that answers by rule, which only tests use. */
  | { readonly type: 'start'; readonly wasm: Uint8Array | null }
  | {
      readonly type: 'load';
      readonly pair: string;
      readonly from: string;
      readonly to: string;
      readonly model: Uint8Array;
      readonly lex: Uint8Array;
      readonly vocab: Uint8Array;
    }
  | {
      readonly type: 'translate';
      readonly id: number;
      readonly pair: string;
      /** The texts are markup of Oriel's own making, and the answers must be too. */
      readonly html: boolean;
      readonly texts: readonly string[];
    }
  | { readonly type: 'drop'; readonly pair: string };

export type FromEngine =
  | { readonly type: 'ready' }
  | { readonly type: 'loaded'; readonly pair: string }
  /** As many texts as were sent, in their order. */
  | { readonly type: 'translated'; readonly id: number; readonly texts: readonly string[] }
  /** Never with a text: neither of a page nor of the engine. */
  | {
      readonly type: 'failed';
      readonly what: 'start' | 'load' | 'translate';
      readonly id: number | null;
      readonly pair: string | null;
    };
