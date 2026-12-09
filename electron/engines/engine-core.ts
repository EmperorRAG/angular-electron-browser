/**
 * The engine page's rules, without the page: every message from main read through `isToEngine`, one piece of
 * work at a time in the order they came, and exactly one answer for each `start`, `load` and `translate`: none
 * for a `drop`, and nothing unasked, since main's client waits for one message at a time and ends the view on
 * any other. What runs the texts is passed in (Bergamot, or the engine that answers by rule), so that a spec
 * drives this with a fake.
 *
 * A failure is answered with what failed, the batch's id and the pair, and never with a text: neither of a
 * page nor of the engine. Nothing here logs.
 */
import { type FromEngine, isToEngine, maxAnswerLength, type ToEngine } from './engine-protocol';

/** What the page's document says it is, in `data-state`: the tests read it. */
export type EngineState = 'starting' | 'ready' | 'failed';

/** A pair's three files, as main sent them. */
export interface PairBytes {
  readonly model: Uint8Array;
  readonly lex: Uint8Array;
  readonly vocab: Uint8Array;
}

/** What runs the texts once it has started. */
export interface EngineBackend {
  /** Makes the pair's model from its files. Throws when it cannot. */
  load(pair: string, from: string, to: string, files: PairBytes): void;
  /** One batch: as many texts back as went in, in their order. Rejects when the engine fails the batch. */
  translate(pair: string, texts: readonly string[], html: boolean): Promise<readonly string[]>;
  /** Deletes the pair's model. */
  drop(pair: string): void;
}

export interface EngineCoreDeps {
  /** Starts Bergamot on this binary. Rejects when it does not start. */
  bergamot(wasm: Uint8Array): Promise<EngineBackend>;
  /** The engine that answers by rule. */
  scripted(): EngineBackend;
  /** Sends a message to main, over the port. */
  post(message: FromEngine): void;
  /** Marks the document with the engine's state. */
  mark(state: EngineState): void;
}

export interface EngineCore {
  /**
   * A message from main, as it arrived. One that is not a `ToEngine` is never worked on: it is answered
   * `failed` for the kind it claims to be, when that can be told, and otherwise not at all.
   */
  heard(data: unknown): void;
}

type Load = Extract<ToEngine, { readonly type: 'load' }>;
type Translate = Extract<ToEngine, { readonly type: 'translate' }>;
type Failed = Extract<FromEngine, { readonly type: 'failed' }>;

/** A pair's name as the guards take it: `de-en`. */
const PAIR = /^[a-z]{2,3}-[a-z]{2,3}$/;

const fieldOf = (value: object, key: string): unknown =>
  Object.hasOwn(value, key) ? (value as Readonly<Record<string, unknown>>)[key] : undefined;

/**
 * The failure that answers a message the guard refused, or `null` when it claims to be nothing that is
 * answered. Its id and pair are kept only where they are ones the guard would take; nothing else of it is
 * read.
 */
export function refusalOf(data: unknown): Failed | null {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return null;
  }
  const what = fieldOf(data, 'type');
  if (what !== 'start' && what !== 'load' && what !== 'translate') {
    return null;
  }
  const id = fieldOf(data, 'id');
  const pair = fieldOf(data, 'pair');
  return {
    type: 'failed',
    what,
    id:
      what === 'translate' && typeof id === 'number' && Number.isSafeInteger(id) && id >= 0
        ? id
        : null,
    pair: what !== 'start' && typeof pair === 'string' && PAIR.test(pair) ? pair : null,
  };
}

/** Whether `answer` is what a batch of `texts` may come back as: as many strings, each within its bound. */
function fits(answer: readonly unknown[], texts: readonly string[]): answer is readonly string[] {
  return (
    answer.length === texts.length &&
    answer.every(
      (text, index) =>
        typeof text === 'string' && text.length <= maxAnswerLength(texts[index]?.length ?? 0),
    )
  );
}

export function createEngineCore(deps: EngineCoreDeps): EngineCore {
  let phase: 'idle' | 'starting' | 'ready' | 'failed' = 'idle';
  let backend: EngineBackend | null = null;
  /** The pairs whose model the backend holds. */
  const pairs = new Set<string>();
  /** The work, one piece at a time, in the order main sent it. */
  let line: Promise<void> = Promise.resolve();

  const queue = (work: () => Promise<void> | void): void => {
    // Each piece answers its own failures; this only keeps the line going whatever happens.
    line = line.then(work).catch(() => undefined);
  };

  const failed = (
    what: 'start' | 'load' | 'translate',
    id: number | null,
    pair: string | null,
  ): void => deps.post({ type: 'failed', what, id, pair });

  function start(wasm: Uint8Array | null): void {
    if (phase !== 'idle') {
      // An engine starts once. The one that runs goes on as it was.
      queue(() => failed('start', null, null));
      return;
    }
    phase = 'starting';
    deps.mark('starting');
    queue(async () => {
      try {
        backend = wasm === null ? deps.scripted() : await deps.bergamot(wasm);
      } catch {
        phase = 'failed';
        deps.mark('failed');
        failed('start', null, null);
        return;
      }
      phase = 'ready';
      deps.mark('ready');
      deps.post({ type: 'ready' });
    });
  }

  function load(message: Load): void {
    queue(() => {
      if (backend === null) {
        failed('load', null, message.pair);
        return;
      }
      const { pair, from, to, model, lex, vocab } = message;
      try {
        if (pairs.delete(pair)) {
          backend.drop(pair);
        }
        backend.load(pair, from, to, { model, lex, vocab });
      } catch {
        failed('load', null, pair);
        return;
      }
      pairs.add(pair);
      deps.post({ type: 'loaded', pair });
    });
  }

  function translate(message: Translate): void {
    queue(async () => {
      const { id, pair, html, texts } = message;
      if (backend === null || !pairs.has(pair)) {
        failed('translate', id, pair);
        return;
      }
      let answer: readonly unknown[];
      try {
        answer = await backend.translate(pair, texts, html);
      } catch {
        failed('translate', id, pair);
        return;
      }
      if (!fits(answer, texts)) {
        failed('translate', id, pair);
        return;
      }
      deps.post({ type: 'translated', id, texts: [...answer] });
    });
  }

  function drop(pair: string): void {
    queue(() => {
      if (backend !== null && pairs.delete(pair)) {
        try {
          backend.drop(pair);
        } catch {
          // The model is gone from the list either way: a later `load` makes it again.
        }
      }
    });
  }

  return {
    heard(data) {
      if (!isToEngine(data)) {
        const refusal = refusalOf(data);
        if (refusal === null) {
          return;
        }
        if (refusal.what === 'start' && phase === 'idle') {
          // The engine was asked to start in a way it cannot: it has not started, and will not.
          phase = 'failed';
          deps.mark('failed');
        }
        queue(() => deps.post(refusal));
        return;
      }
      switch (data.type) {
        case 'start':
          start(data.wasm);
          return;
        case 'load':
          load(data);
          return;
        case 'translate':
          translate(data);
          return;
        case 'drop':
          drop(data.pair);
          return;
      }
    },
  };
}
