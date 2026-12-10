/**
 * A page's text for `pageText` (plan A.7): one fixed script of Oriel's for the tab's `AUTOMATION_WORLD`, and the
 * guard of its answer. Pure.
 *
 * The script runs in Oriel's own isolated world (the tab door chooses it: never the page's world, never the
 * translation's `PAGE_WORLD`). Its answer is still a stranger's: the page wrote the title, the address and the
 * text, so `readPageText` holds it to its shape and its lengths. It does not mark the text as the page's: the
 * Claude extension does that.
 */
import { AUTOMATION_LIMITS } from './automation';

export interface PageText {
  readonly title: string;
  readonly url: string;
  readonly text: string;
  readonly truncated: boolean;
}

/** The longest title and address an answer may hold. */
export const PAGE_TEXT_LIMITS = { title: 1_000, url: 2_048 } as const;

/**
 * One fixed script of Oriel's: an arrow function called at once, whose value is plain data
 * `{ title, url, text, truncated }`. `maxChars` is the only thing in it that varies, and it enters only as a
 * number literal: an integer from 1 to `AUTOMATION_LIMITS.pageText`, or this throws before a script is made.
 */
export function pageTextScript(maxChars: number): string {
  if (
    typeof maxChars !== 'number' ||
    !Number.isInteger(maxChars) ||
    maxChars < 1 ||
    maxChars > AUTOMATION_LIMITS.pageText
  ) {
    throw new RangeError('maxChars must be an integer from 1 to the page text limit');
  }
  const max = String(maxChars);
  return `(() => {
  const max = ${max};
  const cut = (text, limit) => {
    if (text.length <= limit) return text;
    const code = text.charCodeAt(limit - 1);
    return text.slice(0, code >= 0xd800 && code <= 0xdbff ? limit - 1 : limit);
  };
  const root =
    document.querySelector('main') ||
    document.querySelector('article') ||
    document.querySelector('[role=main]') ||
    document.body;
  let all = '';
  if (root) {
    all = typeof root.innerText === 'string' ? root.innerText : String(root.textContent || '');
  }
  const title = typeof document.title === 'string' ? document.title : '';
  return {
    title: cut(title, ${PAGE_TEXT_LIMITS.title}),
    url: cut(String(location.href), ${PAGE_TEXT_LIMITS.url}),
    text: cut(all, max),
    truncated: all.length > max,
  };
})()`;
}

/**
 * The guard of the script's answer: a plain object with exactly `title` (1,000 characters at most), `url`
 * (2,048), `text` (`maxChars`) and `truncated` (a boolean); anything else is null.
 */
export function readPageText(value: unknown, maxChars: number): PageText | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return null;
  }
  const keys = Object.keys(value);
  const wanted = ['title', 'url', 'text', 'truncated'];
  if (keys.length !== wanted.length || !wanted.every((key) => keys.includes(key))) {
    return null;
  }
  const { title, url, text, truncated } = value as Readonly<Record<string, unknown>>;
  const max = Number.isInteger(maxChars)
    ? Math.min(Math.max(maxChars, 0), AUTOMATION_LIMITS.pageText)
    : 0;
  if (
    typeof title !== 'string' ||
    title.length > PAGE_TEXT_LIMITS.title ||
    typeof url !== 'string' ||
    url.length > PAGE_TEXT_LIMITS.url ||
    typeof text !== 'string' ||
    text.length > max ||
    typeof truncated !== 'boolean'
  ) {
    return null;
  }
  return { title, url, text, truncated };
}
