/**
 * Words that the Bookmarks page and the Downloads page both need: what a search is made of, counts, and names
 * short enough for a sentence.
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

/** A title or a file name cut down to fit inside a sentence: a notice, a dialog's heading. */
export function shortTitle(title: string, max = 48): string {
  // By character, not by code unit: a character that takes two is never cut in half.
  const letters = [...title];
  if (letters.length <= max) {
    return title;
  }
  const kept = letters.slice(0, max - 1).join('');
  return `${kept.trimEnd()}…`;
}
