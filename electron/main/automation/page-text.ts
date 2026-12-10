/**
 * A page's text for `pageText` (plan A.7): one fixed script of Oriel's for the tab's `AUTOMATION_WORLD`, and the
 * guard of its answer. Pure.
 *
 * Lead commit: the signatures, with stand-ins that read nothing. U5 writes it.
 */

export interface PageText {
  readonly title: string;
  readonly url: string;
  readonly text: string;
  readonly truncated: boolean;
}

/** One fixed script of Oriel's: `maxChars` is the only thing in it that varies. Lead commit: a script whose value is null. */
export function pageTextScript(maxChars: number): string {
  void maxChars;
  return 'null';
}

/** Lead commit: nothing passes. */
export function readPageText(value: unknown, maxChars: number): PageText | null {
  void value;
  void maxChars;
  return null;
}
