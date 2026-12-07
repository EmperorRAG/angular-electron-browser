import { quotable } from '@oriel/contract';

/**
 * Words that the Oriel pages need: what a search is made of, counts, and titles short enough for a sentence.
 */

/** The words of a search, in lower case. Something matches when it holds every one of them. */
export function searchTerms(text: string): readonly string[] {
  return text.toLowerCase().split(/\s+/).filter(Boolean);
}

/** Whether `text` holds every one of `terms`, whatever its case. */
export function holdsEvery(text: string, terms: readonly string[]): boolean {
  const lower = text.toLowerCase();
  return terms.every((term) => lower.includes(term));
}

/** "1 bookmark", "3 bookmarks": a count with its noun. English only, like the rest of the UI. */
export function counted(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

/**
 * A title fit to stand between quotation marks in a sentence: a notice, a dialog's heading. A page chose it, so
 * it is put on one line, cut to `max` characters, and keeps no quotation mark of its own. A file's name goes
 * through `quotableFileName` instead, which keeps its end.
 */
export function shortTitle(title: string, max = 48): string {
  return quotable(title, max);
}
