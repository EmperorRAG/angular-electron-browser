/**
 * The markers each way of writing a conversation puts between its turns: what a model was taught to read as
 * "here one speaker ends and the next begins".
 *
 * What a page says reaches a model as plain text, and plain text must never come out as one of these: a page
 * that could write one could end its own turn and write another speaker's. A vocabulary keeps that promise for
 * the tokens it calls control tokens, which its tokenizer makes of no plain text. So a model is one for Oriel
 * only when every marker of its way of writing is such a token. The main process holds a file that a person
 * adds to that, by what the file's header says of its vocabulary (`electron/main/ai/gguf-rules.ts`).
 *
 * Pure: this file imports nothing. It is the host's, and main reads it from here, as it does `protocol.ts`.
 */
export const TURN_MARKERS = {
  gemma4: ['<|turn>', '<turn|>'],
  chatml: ['<|im_start|>', '<|im_end|>'],
  /** Headed paragraphs. Nothing in them is a marker. */
  plain: [],
} as const satisfies Readonly<Record<string, readonly string[]>>;
