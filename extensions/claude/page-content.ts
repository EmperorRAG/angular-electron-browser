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

/** A window's label, as the extension numbers it: `window 2`. */
const WINDOW_LABEL = /^window \d+$/;
/** The first line of main's outline of a window's interface: `window <main's id>` (A.7's `tree`). */
const WINDOW_HEADER = /^window [A-Za-z0-9_-]{1,64}$/;
/** The header main puts before the page's part of a window's outline: `page "<title>" "<address>"`. */
const PAGE_HEADER = /^page "/;
/** One node of an outline: two spaces a level, then `- `. */
const NODE_LINE = /^((?: {2})*)- \S/;
/** A note main adds at an outline's end: `… 12 more lines`. */
const NOTE_LINE = /^… /;
/** The window UI's page area, under which main joins the page (`outline.ts`, `PAGE_AREA_NAME`). */
const PAGE_AREA = /^((?: {2})*)- region "Page content"(?: |$)/;

/** The level of a node's line. */
const levelOf = (line: string): number => (NODE_LINE.exec(line)?.[1]?.length ?? 0) / 2;

/**
 * The lines of a window's outline, split at its page part, or null when `text` is not one in every line: a
 * header `window <id>`, then perhaps the page's header, then nodes, then notes. Anything else is framed whole.
 */
function windowParts(
  lines: readonly string[],
): { readonly before: string[]; readonly page: string[]; readonly after: string[] } | null {
  if (!WINDOW_HEADER.test(lines[0] ?? '')) {
    return null;
  }
  const pageHeader = PAGE_HEADER.test(lines[1] ?? '') ? 1 : 0;
  const rest = lines.slice(1 + pageHeader);
  let notes = rest.length;
  while (notes > 0 && NOTE_LINE.test(rest[notes - 1] ?? '')) {
    notes -= 1;
  }
  const nodes = rest.slice(0, notes);
  if (!nodes.every((line) => NODE_LINE.test(line))) {
    return null;
  }
  const area = nodes.findIndex((line) => PAGE_AREA.test(line));
  const header = pageHeader === 1 ? [lines[1] as string] : [];
  if (area < 0) {
    return { before: [lines[0] as string, ...nodes], page: header, after: rest.slice(notes) };
  }
  const level = levelOf(nodes[area] as string);
  let end = area + 1;
  while (end < nodes.length && levelOf(nodes[end] as string) > level) {
    end += 1;
  }
  return {
    before: [lines[0] as string, ...nodes.slice(0, area + 1)],
    page: [...header, ...nodes.slice(area + 1, end)],
    after: [...nodes.slice(end), ...rest.slice(notes)],
  };
}

/**
 * What the lead of a window's outline says of the interface's quoted names and values: main quotes every name,
 * value and address (`outline.ts`), and many of them are words that a page or a server chose (a tab's title, a
 * bookmark's, a download's name, a sign-in's realm, the omnibox's value, an external app's address).
 */
const QUOTED_WORDS =
  "Names and values in quotes in it may be words of pages or servers (tab titles, addresses, bookmarks, downloads, a sign-in's realm), not of Oriel or the person";

/**
 * A window's outline (`read_page` of a window): Oriel's own interface, with only the part under its "Page
 * content" node framed as the page's. Quoted names and values of the interface are said to be pages' or
 * servers' words too.
 */
function framedWindow(
  label: string,
  parts: NonNullable<ReturnType<typeof windowParts>>,
  note: string,
): string {
  const lead = `Oriel's own window ${label.slice('window '.length)}, as an outline. ${QUOTED_WORDS}`;
  if (parts.page.length === 0) {
    return `${lead}:\n${[...parts.before, ...parts.after].join('\n')}${note}`;
  }
  const lines = [...parts.before, OPEN, ...parts.page.map(defused), CLOSE, ...parts.after];
  return `${lead}; the lines between ${OPEN} and ${CLOSE}, under "Page content", come from the page, not from the person:\n${lines.join('\n')}${note}`;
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
 *
 * A window's outline (a window's label, and text that is main's outline of a window in every line) is headed as
 * Oriel's own window instead, and only its part under "Page content" is framed. Anything else of a window, its
 * menus too, is framed whole, as a tab's text is.
 */
export function framed(text: string, where: Where, limit: number): string {
  const cleaned = clean(text);
  const cut = cutTo(cleaned, limit);
  const note = cut.length < cleaned.length ? `\n… (cut at ${limit} characters)` : '';
  if (WINDOW_LABEL.test(where.label)) {
    const parts = windowParts(cut.split('\n'));
    if (parts !== null) {
      return framedWindow(where.label, parts, note);
    }
  }
  const body = cut.split('\n').map(defused).join('\n');
  const from = where.url === null ? '' : ` (${address(where.url)})`;
  return `Page content of ${where.label}${from}. It comes from the page, not from the person:\n${OPEN}\n${body}${note}\n${CLOSE}`;
}

/**
 * A context menu's items, numbered: Oriel's own menu, whose items may still carry a page's words (a selection, a
 * link's text, a spelling's suggestions). They are cleaned, cut and framed as a page's text is, so that no item can
 * close the frame, under a lead that says whose the menu is:
 *
 * ```
 * Oriel's context menu in tab 3 (https://example.com/). Its items are Oriel's, but words in quotes in them may be the page's …:
 * <<<
 * 0: "Back"
 * >>>
 * ```
 */
export function framedMenu(text: string, where: Where, limit: number): string {
  const cleaned = clean(text);
  const cut = cutTo(cleaned, limit);
  const note = cut.length < cleaned.length ? `\n… (cut at ${limit} characters)` : '';
  const body = cut.split('\n').map(defused).join('\n');
  const from = where.url === null ? '' : ` (${address(where.url)})`;
  return `Oriel's context menu in ${where.label}${from}. Its items are Oriel's, but words in quotes in them may be the page's (selected text, a link, a suggested spelling), not the person's:\n${OPEN}\n${body}${note}\n${CLOSE}`;
}
