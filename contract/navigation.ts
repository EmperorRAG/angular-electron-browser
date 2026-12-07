/**
 * What typed text means, and what an address says about its connection. Pure: the window UI resolves what was
 * typed, and the main process checks the result again before it loads anything.
 */
import type { OriSecurityState } from '../projects/oriel-ui/src/lib/models';
import { internalUrl, parseInternalUrl } from './internal-pages';

export const DEFAULT_SEARCH_TEMPLATE = 'https://duckduckgo.com/?q=%s';

export interface Navigation {
  /** `url`: the text was an address. `search`: it was sent to the search engine. */
  readonly kind: 'url' | 'search';
  readonly url: string;
}

const SCHEME = /^([a-z][a-z0-9+.-]*):/i;
const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;
const NUMERIC = /^[\d.]+$/;

export function schemeOf(url: string): string {
  return SCHEME.exec(url)?.[1]?.toLowerCase() ?? '';
}

/** The connection state the omnibox shows for a committed address. */
export function securityOf(url: string): OriSecurityState {
  const scheme = schemeOf(url);
  if (scheme === 'https') {
    return 'secure';
  }
  if (scheme === 'file') {
    return 'local';
  }
  return scheme === 'oriel' || scheme === 'about' || scheme === '' ? 'internal' : 'insecure';
}

export function searchUrl(text: string, template: string = DEFAULT_SEARCH_TEMPLATE): string {
  return template.replace('%s', encodeURIComponent(text));
}

/**
 * Turns what was typed in the address bar into an address to load, or `null` for nothing typed.
 *
 * - `https://…`, `http://…`, `file://…`, `about:blank` and Oriel's own pages load as written.
 * - Text with spaces, text after a leading `?`, and any other scheme (`javascript:`, `data:` …) is searched for.
 * - `localhost`, an IP address or a single-word host with a port or path loads over `http://`.
 * - A dotted host (`example.com/page`) loads over `https://`.
 * - Everything else is searched for.
 */
export function resolveNavigation(
  input: string,
  searchTemplate: string = DEFAULT_SEARCH_TEMPLATE,
): Navigation | null {
  const text = input.trim();
  if (!text) {
    return null;
  }
  const search = (words: string): Navigation => ({
    kind: 'search',
    url: searchUrl(words, searchTemplate),
  });
  if (text.startsWith('?')) {
    return search(text.slice(1).trim() || text);
  }
  if (/\s/.test(text)) {
    return search(text);
  }

  const scheme = schemeOf(text);
  if (scheme === 'http' || scheme === 'https' || scheme === 'file') {
    return /^[a-z]+:\/\//i.test(text) && URL.canParse(text)
      ? { kind: 'url', url: new URL(text).href }
      : search(text);
  }
  if (scheme === 'oriel') {
    const address = parseInternalUrl(text);
    return address ? { kind: 'url', url: internalUrl(address.page, address.path) } : search(text);
  }
  if (text.toLowerCase() === 'about:blank') {
    return { kind: 'url', url: 'about:blank' };
  }

  // No scheme we load. "localhost:3000" and "intranet:8080/x" look like one, so try the text as a host first.
  const host = /^(\[[0-9a-f:.]+\]|[^/?#:@\\]+)(?::\d{1,5})?(?:[/?#].*)?$/i
    .exec(text)?.[1]
    ?.toLowerCase();
  if (!host || (scheme && !/^[^:]+:\d{1,5}(?:[/?#]|$)/.test(text))) {
    return search(text);
  }
  const plain = `http://${text}`;
  if (!URL.canParse(plain)) {
    return search(text);
  }
  const local = host === 'localhost' || host.endsWith('.localhost') || host.startsWith('[');
  if (local || (IPV4.test(host) && host.split('.').every((part) => Number(part) <= 255))) {
    return { kind: 'url', url: new URL(plain).href };
  }
  if (NUMERIC.test(host)) {
    return search(text); // "3.14" is a number, not a host
  }
  if (host.includes('.')) {
    const last = host.slice(host.lastIndexOf('.') + 1);
    return /^[a-z][a-z0-9-]*[a-z0-9]$/.test(last) && !host.includes('..') && !host.startsWith('.')
      ? { kind: 'url', url: new URL(`https://${text}`).href }
      : search(text);
  }
  // One word: an address only when it carries a port or a path ("intranet/", "wiki:8080").
  return text.length > host.length ? { kind: 'url', url: new URL(plain).href } : search(text);
}
