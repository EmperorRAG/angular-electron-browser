/**
 * What the host asks of whatever runs the model. Two engines stand behind it: the real one (llama.cpp through
 * `node-llama-cpp`) and a scripted one for tests. Everything above this file works with plain text and plain
 * numbers and knows nothing of either.
 *
 * Pure: this file imports types only.
 */
import type { HostModel } from './protocol';
import type { Schema } from './schema';

/** Who a turn of a conversation is by. */
export type Role = 'system' | 'user' | 'assistant';

/** One turn of a conversation: plain text, and who said it. */
export interface Turn {
  readonly role: Role;
  readonly text: string;
}

export interface GenerateOptions {
  /**
   * Which conversation this is: a number no other conversation has. An engine may keep what it worked out for
   * the earlier turns of a conversation to answer its next one sooner. It never does so from one conversation
   * to another: how long an answer takes must say nothing about what another page sent.
   */
  readonly conversation: number;
  /** Stops the writing. What was written until then is the answer. */
  readonly signal: AbortSignal;
  /** The answer must be JSON that follows this schema. `null`: any text. */
  readonly schema: Schema | null;
  /** The most tokens the answer may be. */
  readonly maxTokens: number;
  /** Text the answer starts with, which the model goes on from. Empty: the model starts the answer itself. */
  readonly prefix: string;
  /** Called with each piece of the answer as it is written, in order. The pieces together are the answer. */
  readonly onText: (text: string) => void;
  /**
   * Picks the likeliest word every time, with no chance in it: the same turns get the same answer. For work of
   * Oriel's own (a check), where a verdict is wanted and not a turn of phrase. A page's answers are never so.
   */
  readonly greedy: boolean;
}

/** How an answer ended: the model was done, it reached `maxTokens`, or the `signal` stopped it. */
export type StopReason = 'done' | 'length' | 'abort';

export interface Generated {
  /** The whole answer, the prefix not included. */
  readonly text: string;
  readonly stop: StopReason;
}

/**
 * The model, as the host uses it. The host calls one method at a time and waits for it: an engine never has to
 * do two things at once.
 */
export interface Engine {
  /**
   * Loads the engine's own code. Resolves with what it computes on (`metal`, `cpu`…). Rejects when the engine
   * cannot run on this computer. Calling it again resolves with the same.
   */
  start(): Promise<string>;
  /** Puts the model in memory, unless this very model is there already. Rejects when its file is no model. */
  load(model: HostModel): Promise<void>;
  /** Lets go of the model in memory. Nothing to do when there is none. */
  unload(): Promise<void>;
  /** How many tokens these turns are, written out the way the model reads a conversation. Needs `load` first. */
  count(turns: readonly Turn[]): Promise<number>;
  /**
   * Whether the model reads this text as plain text and nothing else: read as a turn's text is read, it comes
   * out as no token that is one of the model's markers or could be (no control token and no user-defined one).
   * Needs `load` first. Before work of Oriel's own, which goes by a fixed system text, the page's text is held
   * to this: it must not be able to write a turn of its own.
   */
  ordinary(text: string): Promise<boolean>;
  /**
   * Writes the next turn of the conversation. Needs `load` first. The turns given are all the answer goes by:
   * nothing an earlier call read or wrote has a say in it.
   */
  generate(turns: readonly Turn[], options: GenerateOptions): Promise<Generated>;
  /**
   * How far the engine has got: a number that grows with every stretch of a conversation it reads and every
   * piece it writes, and never goes back. Whoever watches the engine tells one that is slow from one that is
   * stuck by it: a slow one still gets further.
   */
  progress(): number;
}
