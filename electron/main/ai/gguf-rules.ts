/**
 * What Oriel makes of a model file that a person hands it: whether it is one Oriel runs, and if it is, how its
 * conversations are written and how long one may be. All of it is read from the file's header
 * (`gguf-header.ts`) by the main process, before the engine's native code is given the file.
 *
 * A file is taken only when everything Oriel needs to know of it is something Oriel knows:
 * - it is one whole model to talk with: not a part of one, an adapter, a picture projector, or a model for
 *   speech or for comparing texts;
 * - its architecture and its vocabulary are kinds that were tried with this engine;
 * - its way of writing turns is one the engine writes (`CHAT_FORMATS`). Which one is told by comparing the text
 *   of its template with the mark each way leaves in one. The template is never run: it is a program that a
 *   stranger wrote, and the engine library's own way of telling runs it;
 * - every marker of that way is a control token of its vocabulary, so that nothing a page writes comes out as
 *   one (`electron/ai-host/turn-markers.ts`);
 * - it can hold a conversation, and this computer can hold it.
 *
 * What a header says is what a stranger says. Nothing here makes a file safe to load: this tells what to
 * refuse early, and in which words.
 *
 * Pure: bytes and numbers in, plain data out.
 */
import type { AiAddRefusal } from '@oriel/contract';
import { TURN_MARKERS } from '../../ai-host/turn-markers';
import type { ChatFormat } from './catalogue';
import {
  type GgufHeader,
  type GgufProblem,
  int32sOf,
  integerOf,
  readGgufHeader,
  textOf,
  textRanges,
} from './gguf-header';

/** The kinds of model Oriel takes a file of, by the name a file gives its architecture. */
export const ARCHITECTURES = ['gemma4', 'llama', 'qwen35'] as const;
export type Architecture = (typeof ARCHITECTURES)[number];

/**
 * Architectures of files that hold something else than a model to talk with: models that compare texts,
 * picture projectors, models for speech, a direction to push another model in. Such a file is told so. A name
 * that is in neither list is a kind Oriel does not know.
 */
const NOT_FOR_TALKING: readonly string[] = [
  'bert',
  'modern-bert',
  'nomic-bert',
  'nomic-bert-moe',
  'neo-bert',
  'jina-bert-v2',
  'jina-bert-v3',
  'eurobert',
  'gemma-embedding',
  't5encoder',
  'clip',
  'wavtokenizer-dec',
  'parakeet',
  'controlvector',
];

/** The kinds of vocabulary the turn markers were tried with, by the name a file gives its tokenizer. */
export const TOKENIZERS = ['gemma4', 'gpt2', 'llama'] as const;

/** How long a conversation with an added model may be: as long as with a model of the catalogue. */
export const ADDED_CONTEXT_TOKENS = 8192;

/**
 * The shortest conversation a model must have been made for. The host keeps 1,024 tokens of every conversation
 * for the answer (`ANSWER_RESERVE` in `electron/ai-host/sessions.ts`): a model made for little more than that
 * could be asked nothing.
 */
export const LEAST_CONTEXT_TOKENS = 2048;

/**
 * A model needs about as much memory as its file is long, and more for a conversation. A file of more than
 * this many tenths of the computer's memory is not taken.
 */
export const MEMORY_TENTHS = 6;

/** What Oriel goes by when it runs a file that was added. */
export interface ModelFileFacts {
  readonly architecture: Architecture;
  /** How its conversations are written. */
  readonly format: ChatFormat;
  /** How many tokens one conversation with it may hold. */
  readonly contextTokens: number;
}

/** Why a file is not taken, of the reasons its header can give. `AiAddRefusal` says what each means. */
export type HeaderRefusal = Extract<
  AiAddRefusal,
  'not-a-model' | 'split' | 'not-chat' | 'unknown' | 'too-large'
>;

export type ModelFileVerdict =
  | { readonly kind: 'model'; readonly facts: ModelFileFacts }
  /**
   * The bytes given end inside the header, and the file has more: whoever asked reads more of it and asks
   * again. Never the answer to the whole file, or to as much of it as a header may be long
   * (`GGUF_LIMITS.headerBytes`).
   */
  | { readonly kind: 'more' }
  | { readonly kind: 'refused'; readonly reason: HeaderRefusal };

/** Headers that are a model file's, of a kind this Oriel does not read. Every other problem is no model file. */
const OF_ANOTHER_KIND: readonly GgufProblem[] = ['version', 'tensor-type'];

const TYPE_KEY = 'general.type';
const ARCHITECTURE_KEY = 'general.architecture';
const TOKENIZER_KEY = 'tokenizer.ggml.model';
const TOKENS_KEY = 'tokenizer.ggml.tokens';
const TOKEN_TYPES_KEY = 'tokenizer.ggml.token_type';
const TEMPLATE_KEY = 'tokenizer.chat_template';

/** The type a vocabulary gives a token that its tokenizer makes of no plain text: llama.cpp's "control". */
const CONTROL_TOKEN = 3;

/**
 * The mark each known way of writing turns leaves in a template, and the way it tells of. `null`: a way of
 * other models that this Oriel does not write (Gemma 2 and 3, Llama 3, Mistral). A template with exactly one
 * of these marks is of that way; with none, or with two, it is nobody's.
 */
const TEMPLATE_MARKS: readonly (readonly [mark: string, format: ChatFormat | null])[] = [
  ['<|turn>', 'gemma4'],
  ['<|im_start|>', 'chatml'],
  ['<start_of_turn>', null],
  ['<|start_header_id|>', null],
  ['[INST]', null],
];

/**
 * Says what a file is, from its first bytes. `fileBytes` is the whole file's length and `memoryBytes` the
 * computer's memory.
 */
export function judgeModelFile(
  bytes: Uint8Array,
  fileBytes: number,
  memoryBytes: number,
): ModelFileVerdict {
  const read = readGgufHeader(bytes, fileBytes);
  if (!read.ok) {
    if (read.problem === 'cut-off') {
      return { kind: 'more' };
    }
    return {
      kind: 'refused',
      reason: OF_ANOTHER_KIND.includes(read.problem) ? 'unknown' : 'not-a-model',
    };
  }
  const found = factsOf(bytes, read.header, fileBytes, memoryBytes);
  return typeof found === 'string'
    ? { kind: 'refused', reason: found }
    : { kind: 'model', facts: found };
}

/** What a header says of a model Oriel runs, or the first reason why its file is not one. */
function factsOf(
  bytes: Uint8Array,
  header: GgufHeader,
  fileBytes: number,
  memoryBytes: number,
): ModelFileFacts | HeaderRefusal {
  const keys = [...header.entries.keys()];
  if (keys.some((key) => key.startsWith('split.'))) {
    return 'split';
  }
  const type = said(bytes, header, TYPE_KEY);
  if (type === null) {
    return 'unknown';
  }
  // A file from before files said what they are says nothing here, and is a model.
  if ((type !== undefined && type !== 'model') || keys.some((key) => key.startsWith('adapter.'))) {
    return 'not-chat';
  }
  const named = said(bytes, header, ARCHITECTURE_KEY);
  if (typeof named === 'string' && NOT_FOR_TALKING.includes(named)) {
    return 'not-chat';
  }
  const architecture = ARCHITECTURES.find((each) => each === named);
  if (architecture === undefined) {
    return 'unknown';
  }
  // A vocabulary by itself, as the engine's own tests use them.
  if (header.tensors.length === 0) {
    return 'not-chat';
  }
  // How a model that compares texts makes one answer of many tokens. A model to talk with has none.
  const pooling = integerOf(header, `${architecture}.pooling_type`);
  if (pooling !== null && pooling > 0) {
    return 'not-chat';
  }
  const tokenizer = said(bytes, header, TOKENIZER_KEY);
  if (!TOKENIZERS.some((each) => each === tokenizer)) {
    return 'unknown';
  }
  const context = integerOf(header, `${architecture}.context_length`);
  if (context === null || context < LEAST_CONTEXT_TOKENS) {
    return 'unknown';
  }
  const format = formatOf(bytes, header, keys);
  if (format === null || !areControlTokens(bytes, header, TURN_MARKERS[format])) {
    return 'unknown';
  }
  if (!Number.isFinite(memoryBytes) || fileBytes * 10 > memoryBytes * MEMORY_TENTHS) {
    return 'too-large';
  }
  return { architecture, format, contextTokens: Math.min(context, ADDED_CONTEXT_TOKENS) };
}

/** What a header says under a key that holds a text: `undefined` without the key, `null` when it is no text. */
function said(bytes: Uint8Array, header: GgufHeader, key: string): string | null | undefined {
  return header.entries.has(key) ? textOf(bytes, header, key) : undefined;
}

/**
 * How a file's conversations are written, by its template, or `null` when that is no way the engine writes.
 * A file without any template was taught no turns of its own: `plain`.
 */
function formatOf(
  bytes: Uint8Array,
  header: GgufHeader,
  keys: readonly string[],
): ChatFormat | null {
  const template = said(bytes, header, TEMPLATE_KEY);
  if (template === null) {
    return null;
  }
  if (template === undefined || template === '') {
    // Templates under names of their own, and none that is the file's own: not a file without a template.
    return keys.some((key) => key.startsWith(`${TEMPLATE_KEY}.`)) ? null : 'plain';
  }
  const found = TEMPLATE_MARKS.filter(([mark]) => template.includes(mark));
  const [only] = found;
  return found.length === 1 && only !== undefined ? only[1] : null;
}

/**
 * Whether each of these markers is in the header's vocabulary exactly once, as a control token. A marker that
 * is there twice is refused: nobody here can say which of the two the engine would take.
 */
function areControlTokens(
  bytes: Uint8Array,
  header: GgufHeader,
  markers: readonly string[],
): boolean {
  if (markers.length === 0) {
    return true;
  }
  const places = textRanges(bytes, header, TOKENS_KEY);
  const types = int32sOf(bytes, header, TOKEN_TYPES_KEY);
  if (places === null || types === null || places.length !== types.length * 2) {
    return false;
  }
  const encoder = new TextEncoder();
  return markers.every((marker) => {
    const wanted = encoder.encode(marker);
    let found = -1;
    for (let index = 0; index < types.length; index += 1) {
      if (isAt(bytes, places[index * 2] ?? 0, places[index * 2 + 1] ?? 0, wanted)) {
        if (found !== -1) {
          return false;
        }
        found = index;
      }
    }
    return found !== -1 && types[found] === CONTROL_TOKEN;
  });
}

/**
 * Whether the token from `start` up to `end` is exactly `wanted`. The engine reads a token as a C string, so
 * its text ends at its first NUL byte: a token that is a marker, a NUL and more is that marker to the engine,
 * and here too.
 */
function isAt(bytes: Uint8Array, start: number, end: number, wanted: Uint8Array): boolean {
  const length = end - start;
  // Longer than the marker, it is the marker when a NUL ends its text right there. No marker holds a NUL.
  if (length < wanted.length || (length > wanted.length && bytes[start + wanted.length] !== 0)) {
    return false;
  }
  for (let index = 0; index < wanted.length; index += 1) {
    if (bytes[start + index] !== wanted[index]) {
      return false;
    }
  }
  return true;
}
