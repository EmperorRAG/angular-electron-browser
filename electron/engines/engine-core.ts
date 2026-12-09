/**
 * The engine page's rules, without the page: every message from main read through `isToEngine`, one piece of
 * work at a time in the order they came, and an answer for each `start`, `load` and `translate`. What runs the
 * texts is passed in (Bergamot, or the engine that answers by rule), so that a spec drives this with a fake.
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
  /** A message from main, as it arrived. One that is not a `ToEngine` is dropped unread. */
  heard(data: unknown): void;
}

type Load = Extract<ToEngine, { readonly type: 'load' }>;
type Translate = Extract<ToEngine, { readonly type: 'translate' }>;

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
      failed('start', null, null);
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
