/**
 * An engine with no model behind it: it answers by rule. The end-to-end tests run the browser with it, so that
 * everything round the model (the permission, the limits, the line, a host that dies or hangs) is tested on
 * every computer in seconds, and nothing has to be downloaded for it. Main starts the host with this engine only
 * in an app that is not packaged.
 *
 * What it writes, going by the page's last message:
 * - `/words 40`: forty words, `word 1` to `word 40`.
 * - `/system`: the conversation's system prompt, or `(none)`.
 * - `/turns`: how many turns the conversation holds as the engine was given it, the system prompt included.
 * - `/model`: how the model it was given writes its turns and how long its conversations may be, as
 *   `gemma4 2048`: what tells one model from another here. Never where its file is.
 * - `/fail`: one word, then an error.
 * - `/stall`: nothing, until it is stopped. The engine gets no further, and its process still hears.
 * - `/hang`: nothing, ever. The engine keeps the one thread of its process, which hears nothing more.
 * - anything else: `Echo: ` and the message itself, exactly as it came.
 * With a schema, it writes the plainest JSON that follows it.
 *
 * A model whose file's name ends in `never-loads.gguf` is never loaded: the engine sets about it and does not
 * come back, as native code may over a file. Its process still hears.
 *
 * A token is a word, in what it reads and in what it writes. A turn costs two tokens more than its words, and
 * a conversation one more than its turns.
 *
 * Pure: this file imports types only.
 */
import type { Engine, Generated, Turn } from './engine';
import type { HostModel } from './protocol';
import type {
  ArraySchema,
  FormatSchema,
  NumberSchema,
  ObjectSchema,
  Scalar,
  ScalarType,
  Schema,
  TextSchema,
} from './schema';

export interface ScriptedOptions {
  /** How long each word takes to write, in milliseconds. */
  readonly wordMs?: number;
  /** Waits `ms`. The engine takes its time between words through this. */
  readonly wait?: (ms: number) => Promise<void>;
  /** Keeps the thread for good, for `/hang`. A test hands in something that throws instead. */
  readonly hang?: () => never;
}

/** What the engine says it computes on. */
export const SCRIPTED_DEVICE = 'scripted';

/** How the name of a model's file ends that this engine never comes back from loading. */
export const NEVER_LOADS = 'never-loads.gguf';

const wordsOf = (text: string): string[] => text.split(/\s+/).filter(Boolean);

/** A text cut into words, each with the space before it: together they are the text again, to the letter. */
function piecesOf(text: string): string[] {
  const pieces: string[] = [];
  let from = 0;
  for (const word of text.matchAll(/\S+/g)) {
    const end = word.index + word[0].length;
    pieces.push(text.slice(from, end));
    from = end;
  }
  if (from < text.length) {
    // Space after the last word.
    pieces.push(text.slice(from));
  }
  return pieces;
}

/** The tokens of some turns, as this engine counts them. */
export function scriptedCount(turns: readonly Turn[]): number {
  return turns.reduce((sum, turn) => sum + wordsOf(turn.text).length + 2, 1);
}

function sampleScalar(type: ScalarType): Scalar {
  switch (type) {
    case 'string':
      return 'text';
    case 'boolean':
      return true;
    case 'null':
      return null;
    default:
      return 0;
  }
}

/**
 * A number inside a range: the middle of a range with two ends, a step in from the end of a range with one,
 * else nought.
 */
function sampleNumber(schema: NumberSchema): number {
  const low = Math.max(schema.minimum ?? -Infinity, schema.exclusiveMinimum ?? -Infinity);
  const high = Math.min(schema.maximum ?? Infinity, schema.exclusiveMaximum ?? Infinity);
  const whole = schema.type === 'integer';
  if (low > -Infinity && high < Infinity) {
    const middle = (low + high) / 2;
    return whole ? Math.ceil(middle) : middle;
  }
  if (low > -Infinity) {
    return whole ? Math.floor(low) + 1 : low + 1;
  }
  if (high < Infinity) {
    return whole ? Math.ceil(high) - 1 : high - 1;
  }
  return 0;
}

function sampleObject(schema: ObjectSchema): unknown {
  return Object.fromEntries(
    Object.entries(schema.properties ?? {}).map(([name, each]) => [name, sampleOf(each)]),
  );
}

function sampleArray(schema: ArraySchema): unknown {
  const first = (schema.prefixItems ?? []).map(sampleOf);
  const more = Math.max(0, (schema.minItems ?? 0) - first.length);
  const { items } = schema;
  return [...first, ...Array.from({ length: more }, () => (items ? sampleOf(items) : null))];
}

function sampleString(schema: TextSchema | FormatSchema): string {
  if ('format' in schema) {
    return { date: '2026-12-07', time: '09:00:00', 'date-time': '2026-12-07T09:00:00Z' }[
      schema.format
    ];
  }
  return 'text'.padEnd(schema.minLength ?? 0, 'x').slice(0, schema.maxLength ?? Infinity);
}

/** The plainest value that follows a schema: the first of every choice, the least of every count. */
export function sampleOf(schema: Schema): unknown {
  if ('const' in schema) {
    return schema.const;
  }
  if ('enum' in schema) {
    return schema.enum[0] ?? null;
  }
  if ('oneOf' in schema) {
    const [first] = schema.oneOf;
    return first ? sampleOf(first) : null;
  }
  if (typeof schema.type !== 'string') {
    return sampleScalar(schema.type[0] ?? 'null');
  }
  switch (schema.type) {
    case 'object':
      return sampleObject(schema as ObjectSchema);
    case 'array':
      return sampleArray(schema as ArraySchema);
    case 'string':
      return sampleString(schema as TextSchema | FormatSchema);
    case 'number':
    case 'integer':
      return sampleNumber(schema as NumberSchema);
    default:
      return sampleScalar(schema.type);
  }
}

/**
 * What the engine does with a conversation: the pieces of its answer, and what becomes of it. `fails`: writing
 * ends in an error. `stalls`, `hangs`: it never comes to write (see the top of this file).
 */
interface Script {
  readonly pieces: string[];
  readonly end?: 'fails' | 'stalls' | 'hangs';
}

function script(turns: readonly Turn[], model: HostModel): Script {
  const last = turns.findLast((turn) => turn.role === 'user')?.text ?? '';
  const [command, argument] = wordsOf(last);
  switch (command) {
    case '/words': {
      const count = Math.min(Math.max(Number.parseInt(argument ?? '', 10) || 0, 0), 100_000);
      return {
        pieces: Array.from({ length: count }, (_, at) => `${at ? ' ' : ''}word ${at + 1}`),
      };
    }
    case '/system':
      return { pieces: piecesOf(turns.find((turn) => turn.role === 'system')?.text ?? '(none)') };
    case '/turns':
      return { pieces: [String(turns.length)] };
    case '/model':
      return { pieces: piecesOf(`${model.format} ${model.contextTokens}`) };
    case '/fail':
      return { pieces: ['Almost'], end: 'fails' };
    case '/stall':
      return { pieces: [], end: 'stalls' };
    case '/hang':
      return { pieces: [], end: 'hangs' };
    default:
      return { pieces: piecesOf(`Echo: ${last}`) };
  }
}

/** Never returns, and lets nothing else run: what a thread does that is caught in a loop. */
function hangForGood(): never {
  for (;;) {
    // Nothing: only the end of the process ends this.
  }
}

/** Resolves when the signal fires, or at once when it has. */
function stopped(signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
    } else {
      signal.addEventListener('abort', () => resolve(), { once: true });
    }
  });
}

export function createScriptedEngine(options: ScriptedOptions = {}): Engine {
  const wordMs = options.wordMs ?? 5;
  const wait =
    options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const hang = options.hang ?? hangForGood;
  let loaded: HostModel | null = null;
  /** The tokens read and the pieces written so far. */
  let steps = 0;

  /** The model in memory. Without one the engine neither counts nor writes. */
  function needsModel(): HostModel {
    if (!loaded) {
      throw new Error('ai-host: no model is loaded');
    }
    return loaded;
  }

  return {
    start: () => Promise.resolve(SCRIPTED_DEVICE),
    load(model) {
      if (model.path.endsWith(NEVER_LOADS)) {
        // Whoever waits for this waits for good.
        return new Promise<void>(() => undefined);
      }
      loaded = model;
      return Promise.resolve();
    },
    unload() {
      loaded = null;
      return Promise.resolve();
    },
    async count(turns) {
      needsModel();
      return scriptedCount(turns);
    },
    async generate(turns, { signal, schema, maxTokens, onText }): Promise<Generated> {
      const model = needsModel();
      const { pieces, end }: Script = schema
        ? { pieces: piecesOf(JSON.stringify(sampleOf(schema), null, 1)) }
        : script(turns, model);
      steps += scriptedCount(turns);
      if (end === 'hangs') {
        hang();
      }
      if (end === 'stalls') {
        await stopped(signal);
        return { text: '', stop: 'abort' };
      }
      let text = '';
      // One piece after the other, each in its own time: that is what writing an answer is.
      for (const [at, piece] of pieces.entries()) {
        if (signal.aborted) {
          return { text, stop: 'abort' };
        }
        if (at >= maxTokens) {
          return { text, stop: 'length' };
        }
        text += piece;
        steps += 1;
        onText(piece);
        await wait(wordMs);
        if (end === 'fails') {
          throw new Error('ai-host: the scripted engine was told to fail');
        }
      }
      return { text, stop: signal.aborted ? 'abort' : 'done' };
    },
    progress: () => steps,
  };
}
