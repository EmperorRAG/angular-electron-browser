/**
 * The class Electron's hook asks for, and the only class in the browser's own code.
 *
 * Electron hands a page's calls to a subclass of its `LanguageModelUtility`: the statics answer the page's
 * `availability()` and `create()`, and an instance is one conversation. Electron takes what these methods
 * return as it comes, and a value of the wrong kind ends the host process (a number where a string belongs
 * raises an error that nothing catches). So the class is thin and strict: every method hands the work to
 * `sessions.ts` and returns exactly the type Electron names, whatever happens. What it rejects with is one of
 * that module's refusals, which hold nothing of a page's.
 *
 * A class is made for each document that reaches for the model, so each knows which page it answers. It has no
 * constructor: an instance is made with Electron's own, and its conversation is put in afterwards.
 *
 * The base class is handed in, so this file runs without Electron: the tests give it a plain one.
 */
import { ReadableStream } from 'node:stream/web';
import type { Caller } from './protocol';
import { refusal, type Conversation, type Sessions } from './sessions';

/** What an instance shows a page of its context, in tokens. */
export interface ContextState {
  contextUsage: number;
  contextWindow: number;
}

/** Electron's `LanguageModelUtility`, as far as this file uses it. */
export type ModelBase = new (initialState: ContextState) => ContextState;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The signal Electron passes with a call. It fires when the page takes the call back, or goes away. */
function signalOf(options: unknown): AbortSignal | undefined {
  const signal = isRecord(options) ? options['signal'] : undefined;
  return signal instanceof AbortSignal ? signal : undefined;
}

/** The class that answers one document. `caller`: that document, as Electron described it. */
export function createPageModel(Base: ModelBase, sessions: Sessions, caller: Caller) {
  return class PageModel extends Base {
    #conversation: Conversation | undefined;

    static #of(conversation: Conversation): PageModel {
      const model = new PageModel({
        contextUsage: conversation.usage(),
        contextWindow: conversation.window(),
      });
      model.#conversation = conversation;
      return model;
    }

    /** What the page's `availability()` reads. Electron also asks this before every `create`. */
    static async availability(options?: unknown): Promise<string> {
      try {
        return await sessions.availability(caller, options);
      } catch {
        return 'unavailable';
      }
    }

    static async create(options: unknown): Promise<PageModel> {
      return PageModel.#of(await sessions.create(caller, options));
    }

    #held(): Conversation {
      if (!this.#conversation) {
        throw refusal('gone');
      }
      return this.#conversation;
    }

    async append(input: unknown, options: unknown): Promise<undefined> {
      const conversation = this.#held();
      await conversation.append(input, signalOf(options));
      this.contextUsage = conversation.usage();
      return undefined;
    }

    /**
     * The answer, as a stream of its pieces: the page's `prompt()` and `promptStreaming()` both end here, and
     * Electron joins the pieces for the first. Only strings ever go into the stream.
     */
    async prompt(input: unknown, options: unknown): Promise<ReadableStream<string>> {
      const conversation = this.#held();
      const page = signalOf(options);
      // Electron cancels the stream when the page stops listening, with or without the signal.
      const stop = new AbortController();
      const constraint = isRecord(options) ? options['responseConstraint'] : undefined;
      return new ReadableStream<string>({
        start: (controller) => {
          conversation
            .prompt(input, {
              constraint,
              signal: page ? AbortSignal.any([page, stop.signal]) : stop.signal,
              onText: (text) => {
                if (!stop.signal.aborted) {
                  controller.enqueue(String(text));
                }
              },
            })
            .then(
              () => {
                this.contextUsage = conversation.usage();
                controller.close();
              },
              (error: unknown) => controller.error(error),
            )
            // A stream that was cancelled can be neither closed nor failed: there is nobody left to tell.
            .catch(() => undefined);
        },
        cancel: () => stop.abort(),
      });
    }

    async measureContextUsage(input: unknown, options: unknown): Promise<number> {
      return this.#held().measure(input, signalOf(options));
    }

    async clone(options: unknown): Promise<PageModel> {
      return PageModel.#of(this.#held().clone(signalOf(options)));
    }

    /** Electron calls this for every conversation of a document that goes away, and when the page ends one. */
    destroy(): void {
      this.#conversation?.destroy();
    }
  };
}

/** The class `createPageModel` makes. */
export type PageModelClass = ReturnType<typeof createPageModel>;
