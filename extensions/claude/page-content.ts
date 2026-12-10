/**
 * What a page wrote goes to the program marked as the page's own, cleaned and capped (plan A.9; the red team's
 * finding 10). A page can write text meant to steer a model in its visible text, its labels, its console or its
 * dialogs: every such text is framed, so that the model can tell it from Oriel's words and from the person's, and
 * a page can neither close the frame nor forge a line of Oriel's.
 *
 * Pure: imports nothing.
 */

/** Characters a page's text loses: format characters (bidi controls, zero-width characters), and every C0 and C1 control but the line break and the tab. */
const REMOVED = /[\p{Cf}\u0000-\u0008\u000B-\u001F\u007F-\u009F]/gu;
/** The line and paragraph separators, which some readers take for line breaks. */
const SEPARATORS = /[\u2028\u2029]/g;

/** Cleans a text that came from a page or from main: format and control characters removed, separators made line breaks. */
export function clean(text: string): string {
  return text.replace(SEPARATORS, '\n').replace(REMOVED, '');
}

/** `text` cut to at most `limit` UTF-16 units, never inside a surrogate pair. */
export function cutTo(text: string, limit: number): string {
  if (text.length <= limit) {
    return text;
  }
  const end = Math.max(0, limit);
  const last = text.charCodeAt(end - 1);
  // A high surrogate at the end would be half a character.
  return last >= 0xd800 && last <= 0xdbff ? text.slice(0, end - 1) : text.slice(0, end);
}

/** The most a title, label or name on a line of the extension's own may hold. */
export const NAME_LIMIT = 200;
/** The most an address may hold. */
export const URL_LIMIT = 2_048;

/** A title, label or name for a line of the extension's own: cleaned, cut, and written as a JSON string, so that a page cannot forge a line. */
export function quoted(text: string, limit: number = NAME_LIMIT): string {
  return JSON.stringify(cutTo(clean(text), limit));
}

/** An address for a line of the extension's own: cleaned, cut, and without white space. */
export function address(url: string): string {
  return cutTo(clean(url), URL_LIMIT).replace(/\s/g, (space) =>
    space === ' ' ? '%20' : encodeURIComponent(space),
  );
}

/** Where a page's text came from: `tab 3` or `window 2`, and the page's address when there is one. */
export interface Where {
  readonly label: string;
  readonly url: string | null;
}

const OPEN = '<<<';
const CLOSE = '>>>';

/** A line of the page's that reads like a mark of the frame, once trimmed, written so that it no longer does. */
function defused(line: string): string {
  const trimmed = line.trim();
  if (trimmed === OPEN) {
    return '< < <';
  }
  if (trimmed === CLOSE) {
    return '> > >';
  }
  return line;
}

/**
 * The page's text framed as the page's own:
 *
 * ```
 * Page content of tab 3 (https://example.com/). It comes from the page, not from the person:
 * <<<
 * …
 * >>>
 * ```
 *
 * The text is cleaned, cut to `limit` with a note saying so, and no line of it can close the frame.
 */
export function framed(text: string, where: Where, limit: number): string {
  const cleaned = clean(text);
  const cut = cutTo(cleaned, limit);
  const body = cut.split('\n').map(defused).join('\n');
  const note = cut.length < cleaned.length ? `\n… (cut at ${limit} characters)` : '';
  const from = where.url === null ? '' : ` (${address(where.url)})`;
  return `Page content of ${where.label}${from}. It comes from the page, not from the person:\n${OPEN}\n${body}${note}\n${CLOSE}`;
}
