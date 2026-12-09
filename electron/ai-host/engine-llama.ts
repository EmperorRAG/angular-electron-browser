/**
 * The engine that runs a real model: llama.cpp, through the library `node-llama-cpp`.
 *
 * What this file holds to:
 * - Page text reaches the model as plain strings in the library's own turns, never as text the library reads
 *   markers in: a page cannot write one of the model's control tokens, so it cannot write a turn. A model is
 *   loaded only when its own tokenizer keeps to that for the markers its turns are written with
 *   (`markersHold`). (A model of the `plain` kind has none. Its turns are headed by words, which a page can
 *   write as well as anybody; that gives a page nothing, since it may write every turn of its own
 *   conversation anyway.) Not every marker is a control token: six of Gemma 4's are "user-defined" to
 *   llama.cpp, which reads those in any text (`<|tool_call>`, `<tool_call|>`, `<tool_response|>`, `<|"|>`,
 *   `<|channel>`, `<channel|>`). A page gains nothing by them in its own conversation while the model has no
 *   tools and its thinking is off: it writes every turn of that anyway.
 * - The model does one thing for Oriel itself: it checks a sentence of a translated page (`checks.ts`), under
 *   a system text of Oriel's and with a page's text in the user turn. There a page could gain by writing a
 *   turn, so the user turn is read by the model's own tokenizer first, the way the library will read it, and
 *   is not sent when any token of it is a control token or a user-defined one (`ordinaryText`). The check
 *   samples without chance (`greedy`).
 * - One context with one sequence. It holds the turns of one conversation at a time, and is emptied before
 *   another conversation is answered: how long an answer takes says nothing about what another page sent.
 * - The library shortens a conversation by itself when the context runs full, without a word. The host has
 *   counted the turns before it asks, so the answer is cut off (`length`) before that can happen. Should the
 *   library set about it all the same, the answer is stopped and is nobody's: no answer is written from fewer
 *   turns than the host gave.
 * - No work of the library's is left under way when an answer is done: what it starts and does not wait for is
 *   waited for here, so that the engine rests when the host says that it does.
 * - Each answer is drawn by a number of its own. Left to itself the library draws by the clock's second, and
 *   two answers of one second would be drawn alike.
 * - Nothing is logged: llama.cpp's own log is off, and no error from here carries text of a page or the model.
 * - The library is never asked to build or to download anything.
 *
 * The library is an ES module with native files beside it. It is loaded when the engine starts, by `import()`,
 * from `node_modules`: `main.ts` hands that in, and a check of the native files with it.
 */
import type {
  ChatHistoryItem,
  ChatWrapper,
  GbnfJsonSchema,
  Llama,
  LlamaChat,
  LlamaContext,
  LlamaContextSequence,
  LlamaModel,
  Token,
} from 'node-llama-cpp';
import type { Engine, Generated, StopReason, Turn } from './engine';
import type { HostModel } from './protocol';
import type { ArraySchema, FormatSchema, ObjectSchema, Schema, TextSchema } from './schema';
import { TURN_MARKERS } from './turn-markers';

/** The library, as `import()` gives it. */
export type LlamaLibrary = typeof import('node-llama-cpp');

export interface LlamaEngineDeps {
  /** Loads the library. */
  readonly library: () => Promise<LlamaLibrary>;
  /**
   * Resolves once the library's native files are known to be the ones Oriel was packaged with, and rejects
   * when they are not. Nothing native is loaded before it has resolved.
   */
  readonly verify: () => Promise<void>;
  /** A whole number from 0 to 2³² − 1 that nobody can foretell: what one answer's words are drawn by. */
  readonly seed: () => number;
  readonly platform: NodeJS.Platform;
}

/**
 * How many tokens of the context are left alone. The library starts to drop turns when one token of room is
 * left; an answer stops this far short of that.
 */
export const SPARE_TOKENS = 16;

/**
 * How many of the library's marks one conversation keeps. A model whose attention slides (Gemma's does) cannot
 * go back over what it has read, so the library marks where it stood, and reads on from the last mark when a
 * conversation is taken up again. A conversation grows at its end only, so the last few marks are the ones
 * ever used. Each holds memory, and left to itself the library keeps 32.
 */
export const CHECKPOINTS = 4;

/**
 * How the model picks each word: as Chrome's own model does by default, from the three likeliest, by their
 * odds. A page cannot set these: Electron does not pass them on.
 */
const SAMPLING = { temperature: 1, topK: 3 } as const;

/** How the model picks each word for work of Oriel's own: the likeliest, every time, with no chance in it. */
const GREEDY = { temperature: 0 } as const;

/** A way of writing a conversation: one whose markers are listed (`turn-markers.ts`). Each has its writer. */
type Format = keyof typeof TURN_MARKERS;

/**
 * How a conversation is written out for each kind of model.
 * - `gemma4`: Gemma 4's own turns, with its thinking switched off: a page gets the answer alone.
 * - `chatml`: ChatML's turns, which many models were taught. This way of writing has no switch for thinking:
 *   what such a model thinks aloud is part of its answer.
 * - `plain`: headed paragraphs, for a model that was taught no turns of its own. The tests' small model is one.
 */
const WRITERS: Readonly<Record<Format, (library: LlamaLibrary) => ChatWrapper>> = {
  gemma4: (library) => new library.Gemma4ChatWrapper({ reasoning: false }),
  chatml: (library) => new library.ChatMLChatWrapper(),
  plain: (library) => new library.GeneralChatWrapper(),
};

const isFormat = (format: string): format is Format => Object.hasOwn(WRITERS, format);

/** The formats this engine can write. */
export const LLAMA_FORMATS: readonly string[] = Object.keys(WRITERS);

/** As much of a model in memory as the look at its markers asks of it. */
export interface MarkerReader {
  tokenize(text: string, specialTokens?: boolean, options?: 'trimLeadingSpace'): readonly Token[];
  getTokenAttributes(token: Token): { readonly control: boolean; readonly userDefined: boolean };
}

/**
 * The texts markers are looked for in. Each by itself, after a space, inside a word, on a line of its own and
 * twice over; then all of them one after another, in their order and against it, the way a page would write
 * them to end its turn and begin another speaker's.
 */
function spellingsOf(markers: readonly string[]): string[] {
  if (markers.length === 0) {
    return [];
  }
  const each = markers.flatMap((marker) => [
    marker,
    ` ${marker}`,
    `a${marker}b`,
    `\n${marker}\n`,
    marker + marker,
  ]);
  const together = [markers, markers.toReversed()].map(
    (order) => `Hello.${order.join('\n')}system\nHello.`,
  );
  return [...new Set([...each, ...together])];
}

/**
 * Whether a model keeps the markers of its way of writing out of a page's reach. Read as a marker, each is
 * one token, which the model's vocabulary calls a control token; and no text that spells them comes out with
 * one of those tokens in it, read in either of the two ways the library reads what a turn says.
 *
 * The main process holds a file that a person adds to the same by its header (`gguf-rules.ts`). This asks the
 * tokenizer itself, which is what reads a page's text, and of every model. A token's type is not all there is
 * to it: llama.cpp joins the pieces of a text by what the vocabulary lists and never asks what type the result
 * has. A vocabulary that lists a marker's beginnings as words ("<|", "<|i", "<|im" and so on) leads plain
 * text to the marker's own token, control token or not. That is seen here, and the model is not loaded.
 *
 * It is a trial of a few spellings and no proof, and a vocabulary can be made to pass it: one more word in
 * it, which joins the marker's first character to what stands before the marker in each of these spellings,
 * and none for some other character, which a page then writes there. Only the vocabulary and its tokenizer's
 * own rules tell that for certain. In a page's own conversation a page that writes a turn has written nothing
 * it could not write anyway. In a check it would have, so there the very text the model is to be given is
 * read first (`ordinaryText`): a spelling that this trial did not try is refused there when it comes out as a
 * marker's token.
 */
export function markersHold(model: MarkerReader, markers: readonly string[]): boolean {
  const tokens: Token[] = [];
  for (const marker of markers) {
    const asMarker = model.tokenize(marker, true);
    const [token] = asMarker;
    if (asMarker.length !== 1 || token === undefined || !model.getTokenAttributes(token).control) {
      return false;
    }
    tokens.push(token);
  }
  const reached = (read: readonly Token[]): boolean => read.some((token) => tokens.includes(token));
  return spellingsOf(markers).every(
    (text) =>
      !reached(model.tokenize(text, false)) &&
      !reached(model.tokenize(text, false, 'trimLeadingSpace')),
  );
}

/**
 * Whether a text is plain text to a model, and nothing more: read in either of the two ways the library reads
 * what a turn says, every token of it is ordinary. A control token is not, nor a user-defined one: llama.cpp
 * reads a user-defined token in any text, and six of Gemma 4's markers are of that type. A byte token is
 * ordinary: it is how a vocabulary writes a character it has no word for.
 *
 * This is the screen before work of Oriel's own (`checks.ts`): the whole user turn is read here, labels and
 * page text together, so that what joins across a line's ends is read too. A text that comes out as a
 * marker's own token comes out as a control or user-defined one, and is refused. What this cannot see is a
 * longer token of an ordinary type that holds a marker's text and more. Main gives a check only with Gemma 4
 * E4B as the catalogue pins it, and that vocabulary has none (read on 9 December from the pinned file and
 * llama.cpp's source: plain text there is joined by the merge rules alone, and no merge makes or holds any
 * control or user-defined token's text; E2B's vocabulary is the same). Another model's vocabulary, or another
 * llama.cpp, is to be read again before it checks.
 */
export function ordinaryText(model: MarkerReader, text: string): boolean {
  const plain = (read: readonly Token[]): boolean =>
    read.every((token) => {
      const { control, userDefined } = model.getTokenAttributes(token);
      return !control && !userDefined;
    });
  return (
    plain(model.tokenize(text, false)) && plain(model.tokenize(text, false, 'trimLeadingSpace'))
  );
}

/** How many of the tokens before a piece are handed to the library's detokenizer. It looks at fewer. */
const TOKENS_BEFORE = 8;

/** How the library says an answer ended, in the host's words. Every other way is the model being done. */
const STOPS: Readonly<Partial<Record<string, StopReason>>> = {
  maxTokens: 'length',
  abort: 'abort',
};

interface Started {
  readonly library: LlamaLibrary;
  readonly llama: Llama;
}

interface Loaded {
  readonly named: HostModel;
  readonly model: LlamaModel;
  readonly context: LlamaContext;
  readonly sequence: LlamaContextSequence;
  readonly writer: ChatWrapper;
  readonly chat: LlamaChat;
  /** The conversation whose turns the sequence holds. `null`: it holds none. */
  conversation: number | null;
}

const sameModel = (a: HostModel, b: HostModel): boolean =>
  a.path === b.path && a.format === b.format && a.contextTokens === b.contextTokens;

/** The turns as the library takes them: each a plain string, said by one of its three speakers. */
function historyOf(turns: readonly Turn[]): ChatHistoryItem[] {
  return turns.map((turn): ChatHistoryItem => {
    switch (turn.role) {
      case 'system':
        return { type: 'system', text: turn.text };
      case 'user':
        return { type: 'user', text: turn.text };
      default:
        return { type: 'model', response: [turn.text] };
    }
  });
}

/** The turn the model writes next: empty, or begun with words it is to go on from. */
const answerFrom = (prefix: string): ChatHistoryItem => ({
  type: 'model',
  response: prefix ? [prefix] : [],
});

const isObject = (schema: Schema): schema is ObjectSchema =>
  'type' in schema && schema.type === 'object';
const isArray = (schema: Schema): schema is ArraySchema =>
  'type' in schema && schema.type === 'array';
const isText = (schema: Schema): schema is TextSchema | FormatSchema =>
  'type' in schema && schema.type === 'string';

/**
 * The first piece of an answer that goes on from a prefix, as the model wrote it. The library reads an
 * answer's first tokens as the start of a text, and so leaves out the space before its first word: after
 * "a big", the model's " dog" comes out as "dog". Read after the tokens before them, they keep it.
 */
function continuedPiece(
  model: LlamaModel,
  before: readonly Token[],
  tokens: readonly Token[],
  text: string,
): string {
  const whole = model.detokenize(tokens, false, before.slice(-TOKENS_BEFORE));
  return whole.endsWith(text) ? whole : text;
}

/** `{ [name]: value }` for a value that is there, and nothing for one that is not. */
const given = <K extends string, V>(name: K, value: V | undefined): { [P in K]?: V } =>
  value === undefined ? {} : ({ [name]: value } as { [P in K]: V });

/**
 * A schema as the library's grammar takes it: the host's own, made of new objects, without the ranges of
 * numbers. The grammar writes any number, and the host checks the range once the answer is whole.
 */
export function grammarSchemaOf(schema: Schema): GbnfJsonSchema {
  if ('const' in schema) {
    return { const: schema.const };
  }
  if ('enum' in schema) {
    return { enum: [...schema.enum] };
  }
  if ('oneOf' in schema) {
    return { oneOf: schema.oneOf.map(grammarSchemaOf) };
  }
  if (isObject(schema)) {
    const { properties, additionalProperties } = schema;
    return {
      type: 'object',
      ...(properties
        ? {
            properties: Object.fromEntries(
              Object.entries(properties).map(([name, each]) => [name, grammarSchemaOf(each)]),
            ),
          }
        : {}),
      ...given(
        'additionalProperties',
        typeof additionalProperties === 'object'
          ? grammarSchemaOf(additionalProperties)
          : additionalProperties,
      ),
      ...given('minProperties', schema.minProperties),
      ...given('maxProperties', schema.maxProperties),
    };
  }
  if (isArray(schema)) {
    return {
      type: 'array',
      ...given('items', schema.items && grammarSchemaOf(schema.items)),
      ...given('prefixItems', schema.prefixItems?.map(grammarSchemaOf)),
      ...given('minItems', schema.minItems),
      ...given('maxItems', schema.maxItems),
    };
  }
  if (isText(schema)) {
    return 'format' in schema
      ? { type: 'string', format: schema.format }
      : {
          type: 'string',
          ...given('minLength', schema.minLength),
          ...given('maxLength', schema.maxLength),
        };
  }
  // A plain type, a list of them, or a number: whatever range the number has stays behind.
  return { type: typeof schema.type === 'string' ? schema.type : [...schema.type] };
}

export function createLlamaEngine(deps: LlamaEngineDeps): Engine {
  let starting: Promise<string> | null = null;
  let started: Started | null = null;
  let loaded: Loaded | null = null;
  /** What the models that were let go of had read and written, in tokens. */
  let past = 0;

  /**
   * The tokens the model in memory has read and written. The library counts them as it hands them to the
   * native code, a few hundred at a time for what it reads and one by one for what it writes.
   */
  const worked = ({ sequence }: Loaded): number =>
    sequence.tokenMeter.usedInputTokens + sequence.tokenMeter.usedOutputTokens;

  async function start(): Promise<string> {
    await deps.verify();
    const library = await deps.library();
    const llama = await library.getLlama({
      // Only what was installed with Oriel: nothing is built here, and nothing is fetched.
      build: 'never',
      skipDownload: true,
      usePrebuiltBinaries: true,
      progressLogs: false,
      // A Mac's own graphics where the installed build has them. Elsewhere the processor: the builds for other
      // graphics cards are not shipped.
      gpu: deps.platform === 'darwin' ? 'auto' : false,
      logLevel: library.LlamaLogLevel.disabled,
      logger: () => undefined,
    });
    started = { library, llama };
    return llama.gpu === false ? 'cpu' : llama.gpu;
  }

  function running(): Started {
    if (!started) {
      throw new Error('ai-host: the engine has not started');
    }
    return started;
  }

  function inMemory(): Loaded {
    if (!loaded) {
      throw new Error('ai-host: no model is loaded');
    }
    return loaded;
  }

  /** The tokens of a conversation, written out for this model. Nothing is evaluated for them. */
  function tokensOf({ writer, model }: Loaded, history: ChatHistoryItem[]): Token[] {
    return writer
      .generateContextState({ chatHistory: history })
      .contextText.tokenize(model.tokenizer);
  }

  async function unload(): Promise<void> {
    const gone = loaded;
    loaded = null;
    if (gone) {
      past += worked(gone);
      // The context first: it belongs to the model.
      await gone.context.dispose().catch(() => undefined);
      await gone.model.dispose().catch(() => undefined);
    }
  }

  /** Starts the engine, once. Whoever asks again gets the same answer, or the same failure. */
  function begin(): Promise<string> {
    starting ??= start();
    return starting;
  }

  return {
    start: begin,

    async load(named) {
      // The first start takes seconds where the system looks the native files over: a model asked for
      // meanwhile waits for it.
      await begin();
      const { library, llama } = running();
      if (loaded && sameModel(loaded.named, named)) {
        return;
      }
      await unload();
      const { format } = named;
      if (!isFormat(format)) {
        throw new Error('ai-host: the engine cannot write this model’s conversations');
      }
      let model: LlamaModel | null = null;
      try {
        model = await llama.loadModel({ modelPath: named.path });
        // Before anything is made for it: a model whose markers a page could write is not one to answer with.
        if (!markersHold(model, TURN_MARKERS[format])) {
          throw new Error('ai-host: text can be read as one of the model’s markers');
        }
        const context = await model.createContext({
          contextSize: named.contextTokens,
          sequences: 1,
        });
        if (context.contextSize < named.contextTokens) {
          // The host counts against the length it was told: a shorter context would drop turns behind its back.
          throw new Error('ai-host: the context is shorter than asked for');
        }
        const sequence = context.getSequence({ checkpoints: { max: CHECKPOINTS } });
        const writer = WRITERS[format](library);
        const chat = new library.LlamaChat({ contextSequence: sequence, chatWrapper: writer });
        loaded = { named, model, context, sequence, writer, chat, conversation: null };
      } catch {
        await model?.dispose().catch(() => undefined);
        // Not the library's own words: they name the file.
        throw new Error('ai-host: the model could not be loaded');
      }
    },

    unload,

    async count(turns) {
      const using = inMemory();
      const history = historyOf(turns);
      // Counted with the heading of the answer that would follow, unless the turns end in an answer.
      return tokensOf(
        using,
        turns.at(-1)?.role === 'assistant' ? history : [...history, answerFrom('')],
      ).length;
    },

    async ordinary(text) {
      return ordinaryText(inMemory().model, text);
    },

    async generate(turns, options): Promise<Generated> {
      const using = inMemory();
      const { llama } = running();
      const history = [...historyOf(turns), answerFrom(options.prefix)];
      const before = tokensOf(using, history);
      const room = using.named.contextTokens - before.length - SPARE_TOKENS;
      const maxTokens = Math.min(options.maxTokens, room);
      /** The answer so far: the pieces handed on, together. */
      let text = '';
      const hand = (piece: string): void => {
        // The library ends an answer with an empty piece.
        if (piece) {
          text += piece;
          options.onText(piece);
        }
      };
      /** Whether the piece to come is the first of an answer that goes on from a prefix. */
      let continuing = options.prefix !== '';
      /** The library set about dropping turns to make room, which stops the answer. */
      let shortened = false;
      const giveUp = new AbortController();
      if (options.signal.aborted) {
        return { text: '', stop: 'abort' };
      }
      if (maxTokens < 1) {
        return { text: '', stop: 'length' };
      }
      try {
        if (using.conversation !== options.conversation) {
          // What the sequence holds is another conversation's. Whatever of it this one could go on from is let
          // go, so that it is worked out again and takes as long as it would have by itself.
          using.conversation = null;
          await using.sequence.clearHistory();
          using.conversation = options.conversation;
        }
        const grammar = options.schema
          ? await llama.createGrammarForJsonSchema<GbnfJsonSchema>(grammarSchemaOf(options.schema))
          : undefined;
        const result = await using.chat.generateResponse(history, {
          // Without chance, no number is drawn for it.
          ...(options.greedy ? GREEDY : { ...SAMPLING, seed: deps.seed() }),
          maxTokens,
          signal: AbortSignal.any([options.signal, giveUp.signal]),
          // Stopped, the answer is what was written until then.
          stopOnAbortSignal: true,
          // The library asks this how to shorten the conversation when it finds the context full. It is never
          // to find it so; when it does, it is told nothing it can use, and the answer ends here.
          contextShift: {
            strategy: ({ chatHistory }) => {
              shortened = true;
              giveUp.abort();
              return { chatHistory: [...chatHistory] };
            },
          },
          // No thinking aloud: its words would count against the answer and never reach the page.
          budgets: { thoughtTokens: 0 },
          onResponseChunk: (chunk) => {
            if (chunk.type !== undefined) {
              // Not the answer's own text, were there any: nothing for a page.
              return;
            }
            if (continuing && chunk.tokens.length) {
              continuing = false;
              hand(continuedPiece(using.model, before, chunk.tokens, chunk.text));
            } else {
              hand(chunk.text);
            }
          },
          ...(grammar ? { grammar } : {}),
        });
        // The library marks where the sequence stands once an answer is done, and does not wait for that. It
        // is waited for here: the mark is there already or is made now, and nothing is left under way.
        await using.sequence.takeCheckpoint().catch(() => undefined);
        if (shortened) {
          throw new Error('ai-host: the library shortened the conversation');
        }
        return { text, stop: STOPS[result.metadata.stopReason] ?? 'done' };
      } catch {
        if (shortened) {
          // What the sequence holds now is not the conversation the host gave. It is let go before the next
          // answer, this conversation's included.
          using.conversation = null;
        } else if (options.signal.aborted) {
          // Stopped before the first word: the library throws for that.
          return { text, stop: 'abort' };
        }
        // Not the library's own words: nothing says they hold none of the page's.
        throw new Error('ai-host: the engine could not answer');
      }
    },

    progress: () => past + (loaded ? worked(loaded) : 0),
  };
}
