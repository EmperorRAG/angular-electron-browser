/**
 * What typed text means, and what an address says about its connection. Pure: the window UI resolves what was
 * typed, and the main process checks the result again before it loads anything.
 */
import type { OriSecurityState } from '../projects/oriel-ui/src/lib/models';
import { MAX_URL_LENGTH } from './guards';
import { internalUrl, parseInternalUrl } from './internal-pages';

export const DEFAULT_SEARCH_TEMPLATE = 'https://duckduckgo.com/?q=%s';

export interface Navigation {
  /** `url`: the text was an address. `search`: it was sent to the search engine. */
  readonly kind: 'url' | 'search';
  readonly url: string;
}

const SCHEME = /^([a-z][a-z0-9+.-]*):/i;
const WEB_ADDRESS = /^https?:\/\//i;
// RFC 8089 writes a local file with one slash as well as with three, and Java prints that form.
const FILE_ADDRESS = /^file:\//i;
const ORIEL_ADDRESS = /^oriel:\/\/([^/?#]*)(.*)$/i;

/**
 * Text with no scheme we load, read as a host, a port and the rest. The host is letters, digits, `-`, `_` and
 * dots, as DNS names are, or anything outside ASCII (the URL parser judges an internationalised name). The other
 * punctuation the parser would let through is what makes "c#", "~/notes" and "1+1/2" look like hosts.
 */
const TYPED_HOST = /^(\[[0-9a-f:.]+\]|[a-z0-9._\u0080-\uffff-]+)(:\d{1,5})?([/?#].*)?$/i;
const IPV4 = /^(?:\d{1,3}\.){3}\d{1,3}$/;
// DNS limits: 63 characters in a label, 253 in a name.
const HOST_LABEL = /^[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?$/;
const MAX_HOST_LENGTH = 253;
const TOP_LEVEL_LABEL = /^[a-z][a-z0-9-]*[a-z0-9]$/;

// Scheme names a browser acts on. "javascript:1" and "tel:12345" have the shape of a host and a port, and must
// never be read as one.
const SCHEME_NAMES: ReadonlySet<string> = new Set([
  'about',
  'blob',
  'chrome',
  'data',
  'devtools',
  'file',
  'filesystem',
  'ftp',
  'http',
  'https',
  'javascript',
  'mailto',
  'oriel',
  'sms',
  'tel',
  'vbscript',
  'view-source',
  'ws',
  'wss',
]);

/** A search engine's address is short. The limit leaves nearly all of `MAX_URL_LENGTH` for the words. */
const MAX_TEMPLATE_LENGTH = 2048;
// Half of a surrogate pair on its own: `encodeURIComponent` throws on one, and pasted text can hold one.
const LONE_SURROGATE = /\p{Surrogate}/gu;

/** The scheme an address starts with, in lower case, or `''` when it starts with none. */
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

/**
 * Whether `template` can carry a search: an `http:` or `https:` address with no sign-in in it and with `%s`
 * somewhere after its host. Settings should refuse to save anything else.
 */
export function isSearchTemplate(template: string): boolean {
  if (
    template.length > MAX_TEMPLATE_LENGTH ||
    !WEB_ADDRESS.test(template) ||
    !URL.canParse(template)
  ) {
    return false;
  }
  const parsed = new URL(template);
  return (
    parsed.username === '' &&
    parsed.password === '' &&
    `${parsed.pathname}${parsed.search}${parsed.hash}`.includes('%s')
  );
}

/**
 * What a search for the typed text asks the engine: the text without the spaces around it and without the `?`
 * that forces a search.
 */
export function searchText(input: string): string {
  const text = input.trim();
  return text.startsWith('?') ? text.slice(1).trim() || text : text;
}

/**
 * The address of a search for `text`: `template` with every `%s` replaced by the encoded text.
 *
 * - The result is always a web address in the form the URL parser gives it, and never longer than
 *   `MAX_URL_LENGTH`: text that cannot fit is cut.
 * - A template that cannot carry a search (see `isSearchTemplate`) is replaced by the default engine, so the
 *   words are never dropped and never sent to a scheme that runs code.
 */
export function searchUrl(text: string, template: string = DEFAULT_SEARCH_TEMPLATE): string {
  const pattern = isSearchTemplate(template) ? template : DEFAULT_SEARCH_TEMPLATE;
  const slots = pattern.split('%s').length - 1;
  // The parser may escape what the template holds (at most nine characters for one); it never lengthens the words.
  const room = Math.floor((MAX_URL_LENGTH - 9 * pattern.length) / slots);
  const words = encodeWords(text, room);
  return new URL(pattern.replaceAll('%s', () => words)).href;
}

/** `text` as it goes into an address, cut to `room` characters without splitting an escape. */
function encodeWords(text: string, room: number): string {
  // One character of text takes at least one in the address and at most nine ("%EF%BF%BD").
  const encoded = encodeText(text.length > room ? text.slice(0, room) : text);
  return encoded.length > room ? encodeText(text.slice(0, Math.floor(room / 9))) : encoded;
}

function encodeText(text: string): string {
  // `encodeURIComponent` leaves "'" alone and the URL parser escapes it in a query: do it here, so the length
  // counted is the length sent.
  return encodeURIComponent(text.replace(LONE_SURROGATE, '\ufffd')).replaceAll("'", '%27');
}

/**
 * Turns what was typed in the address bar into an address to load, or `null` for nothing typed.
 *
 * - `https://…`, `http://…`, `file:/…`, `about:blank` and Oriel's own pages load as written. An Oriel address
 *   must name a page: `oriel://chrome/` and unknown hosts are searched for.
 * - Text with spaces, text after a leading `?`, and any other scheme (`javascript:`, `data:` …) is searched for.
 * - `localhost`, an IP address or a single-word host with a port or a path loads over `http://`.
 * - A dotted host (`example.com/page`, `example.com.`, `пример.рф`) loads over `https://`.
 * - Everything else is searched for: words, numbers ("3.14", "1.2.3"), e-mail addresses, "c#", "why?".
 *
 * Every result fits `MAX_URL_LENGTH`: text too long to be an address is searched for, and a search is cut to fit.
 */
export function resolveNavigation(
  input: string,
  searchTemplate: string = DEFAULT_SEARCH_TEMPLATE,
): Navigation | null {
  const text = input.trim();
  if (!text) {
    return null;
  }
  const address = typedAddress(text);
  return address !== null && address.length <= MAX_URL_LENGTH
    ? { kind: 'url', url: address }
    : { kind: 'search', url: searchUrl(searchText(text), searchTemplate) };
}

/** The address `text` spells, or `null` when it is something to search for. */
function typedAddress(text: string): string | null {
  // The length is checked before any pattern runs, so megabytes of pasted text cost one comparison.
  if (text.startsWith('?') || text.length > MAX_URL_LENGTH || /\s/.test(text)) {
    return null;
  }
  const scheme = schemeOf(text);
  if (scheme === 'http' || scheme === 'https') {
    return WEB_ADDRESS.test(text) ? parsedAddress(text) : null;
  }
  if (scheme === 'file') {
    return FILE_ADDRESS.test(text) ? parsedAddress(text) : null;
  }
  if (scheme === 'oriel') {
    return orielAddress(text);
  }
  if (text.toLowerCase() === 'about:blank') {
    return 'about:blank';
  }
  // No scheme we load. "localhost:3000" and "intranet:8080/x" look like one, so try the text as a host.
  return guessedAddress(text);
}

function parsedAddress(text: string): string | null {
  return URL.canParse(text) ? new URL(text).href : null;
}

/** An Oriel page's address in its one true form, when the text names a page and nothing but a page. */
function orielAddress(text: string): string | null {
  const parts = ORIEL_ADDRESS.exec(text);
  if (!parts) {
    return null;
  }
  // The parser keeps the case of a host in a scheme it does not know; a host is the same in any case.
  const host = (parts[1] ?? '').toLowerCase();
  const address = parseInternalUrl(`oriel://${host}${parts[2] ?? ''}`);
  // The host must be the page's name and nothing more: "oriel://user@settings:80/" is not an Oriel address.
  return address && address.page === host ? internalUrl(address.page, address.path) : null;
}

/** `text` as a web address, when it starts with something that can only be a host. */
function guessedAddress(text: string): string | null {
  const typed = TYPED_HOST.exec(text);
  if (!typed) {
    return null;
  }
  const host = typed[1] ?? '';
  const port = typed[2];
  if (port && SCHEME_NAMES.has(host.toLowerCase())) {
    return null;
  }
  if (!URL.canParse(`http://${text}`)) {
    return null;
  }
  // The parser's reading of the host is where the address really goes, so that is what the rules judge.
  const { hostname } = new URL(`http://${text}`);
  const scheme = guessedScheme(host, hostname, port !== undefined || typed[3]?.[0] === '/');
  return scheme && new URL(`${scheme}://${text}`).href;
}

/** The scheme to put before a host that was typed without one, or `null` when the text is not an address. */
function guessedScheme(
  typedHost: string,
  hostname: string,
  hasPortOrPath: boolean,
): 'http' | 'https' | null {
  if (hostname.startsWith('[')) {
    return 'http'; // an IPv6 address
  }
  const name = withoutRootDot(hostname);
  if (IPV4.test(name)) {
    // The parser also reads "3.14", "1.2.3", "127.1" and "0x7f.1" as IPv4 addresses, and "010.0.0.1" as 8.0.0.1
    // (octal). Only an address spelled out in full is one: the rest are numbers, or go somewhere unexpected.
    return withoutRootDot(typedHost.normalize('NFKC')) === name ? 'http' : null;
  }
  const labels = name.split('.');
  if (name.length > MAX_HOST_LENGTH || !labels.every((label) => HOST_LABEL.test(label))) {
    return null;
  }
  const last = labels[labels.length - 1] ?? '';
  if (last === 'localhost') {
    return 'http';
  }
  if (labels.length > 1) {
    return TOP_LEVEL_LABEL.test(last) ? 'https' : null;
  }
  // One word: an address only when it carries a port or a path ("intranet/", "wiki:8080"). "c#" and "why?" do not.
  return hasPortOrPath ? 'http' : null;
}

/** "example.com." names the same host as "example.com": the dot is the DNS root. */
function withoutRootDot(host: string): string {
  return host.endsWith('.') ? host.slice(0, -1) : host;
}
