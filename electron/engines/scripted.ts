/**
 * The engine that answers by rule. Only tests use it: main asks for it with a `start` whose `wasm` is `null`,
 * which only an unpackaged Oriel sends. It runs in the same page, over the same port, as Bergamot does.
 *
 * Each run of letters that is in the table is replaced by the table's word, whatever its case; everything else
 * stays. A run of letters ends where the script changes between Han, hiragana, katakana and the rest, so that
 * Japanese, written without spaces, has words to find. In markup the tags stay where they are. Three words
 * steer it, also in any case: `umgekehrt` (that text's tags come back in reverse order), `langsam` (the batch's
 * answer takes 1.5 seconds) and `absturz` (the engine fails the batch).
 *
 * Pure: the wait is passed in.
 */
import type { EngineBackend } from './engine-core';

const TABLE: ReadonlyMap<string, string> = new Map([
  ['hallo', 'hello'],
  ['welt', 'world'],
  ['das', 'the'],
  ['ist', 'is'],
  ['ein', 'a'],
  ['haus', 'house'],
  ['katze', 'cat'],
  ['hund', 'dog'],
  ['und', 'and'],
  ['klein', 'small'],
  ['heute', 'today'],
  ['seite', 'page'],
  ['こんにちは', 'hello'],
  ['世界', 'world'],
  ['猫', 'cat'],
]);

/** How long an answer takes when a text of the batch says `langsam`. */
export const SLOW_MS = 1_500;

const REVERSED = 'umgekehrt';
const SLOW = 'langsam';
const CRASH = 'absturz';

/** A run of letters of one script: Han, hiragana, katakana, or any other letters. */
const RUN =
  /\p{Script=Han}+|\p{Script=Hiragana}+|\p{Script=Katakana}+|(?:(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}])\p{L})+/gu;
/** A tag of markup, in a text that is markup: everything from `<` to the next `>`. */
const TAG = /(<[^<>]*>)/;

/** The text's pieces: in markup, text and tags by turns (tags at the odd places); otherwise one text. */
function piecesOf(text: string, html: boolean): string[] {
  return html ? text.split(TAG) : [text];
}

/** The runs of letters of the text's own words, in lower case: never a tag's. */
function wordsOf(text: string, html: boolean): string[] {
  return piecesOf(text, html)
    .filter((_piece, index) => index % 2 === 0)
    .flatMap((piece) => piece.match(RUN) ?? [])
    .map((run) => run.toLowerCase());
}

const says = (text: string, html: boolean, word: string): boolean =>
  wordsOf(text, html).includes(word);

/** One text's answer. */
export function scriptedText(text: string, html: boolean): string {
  const pieces = piecesOf(text, html);
  const words = pieces.map((piece, index) =>
    index % 2 === 0 ? piece.replace(RUN, (run) => TABLE.get(run.toLowerCase()) ?? run) : piece,
  );
  if (!html || !says(text, html, REVERSED)) {
    return words.join('');
  }
  const tags = words.filter((_piece, index) => index % 2 === 1).reverse();
  return words.map((piece, index) => (index % 2 === 1 ? (tags.shift() ?? piece) : piece)).join('');
}

export type ScriptedBatch =
  | { readonly ok: true; readonly texts: readonly string[]; readonly slow: boolean }
  | { readonly ok: false };

/** A batch's answer: the texts, and whether it is slow, or a failure. */
export function scriptedBatch(texts: readonly string[], html: boolean): ScriptedBatch {
  if (texts.some((text) => says(text, html, CRASH))) {
    return { ok: false };
  }
  return {
    ok: true,
    texts: texts.map((text) => scriptedText(text, html)),
    slow: texts.some((text) => says(text, html, SLOW)),
  };
}

/** The engine that answers by rule, as the page's core drives it. It takes any files as a pair's. */
export function createScriptedEngine(wait: (ms: number) => Promise<void>): EngineBackend {
  const pairs = new Set<string>();
  return {
    load(pair) {
      pairs.add(pair);
    },
    async translate(pair, texts, html) {
      if (!pairs.has(pair)) {
        throw new Error('not loaded');
      }
      const answer = scriptedBatch(texts, html);
      if (!answer.ok) {
        throw new Error('failed');
      }
      if (answer.slow) {
        await wait(SLOW_MS);
      }
      return answer.texts;
    },
    drop(pair) {
      pairs.delete(pair);
    },
  };
}
