/**
 * Which site a permission belongs to. A decision is stored for an origin, never for a page: the scheme, the host
 * and the port. Pure: it reads the address it is given and nothing else.
 */

const WEB_PROTOCOLS: ReadonlySet<string> = new Set(['http:', 'https:']);
const FILE_ORIGIN = 'file://';

/**
 * The origin a permission decision is stored under: `https://example.com`, `http://localhost:4200`; `file://` for
 * every local file; `null` for anything a permission cannot be granted to.
 *
 * - A web origin is the scheme, the host and the port, as the URL parser writes them: lower case, a default port
 *   left out, an internationalised host in its ASCII form, and no sign-in, path, query or fragment.
 * - A `blob:` address belongs to the page that made it, so it has that page's origin.
 * - Everything else has no origin to grant to: Oriel's own pages, `about:`, `data:`, `javascript:`, other
 *   schemes, and text that is no address.
 */
export function permissionOrigin(url: string): string | null {
  const parsed = parsedUrl(url);
  if (parsed?.protocol === 'blob:') {
    // The rest of a blob address starts with the origin of its page. `URL.origin` knows that, but it says "null"
    // for every scheme it does not know, so no rule here leans on it.
    return originOf(parsedUrl(parsed.pathname));
  }
  return originOf(parsed);
}

/**
 * What a prompt calls that origin: the host, with the port only when it is not the scheme's default; `This file`
 * for `file://`.
 *
 * The host is shown as it is stored: `www.` stays, because it is another origin, and an internationalised host
 * stays in its ASCII form, which cannot be mistaken for another site's name. Text that is no web or file origin
 * is returned as it is.
 */
export function originLabel(origin: string): string {
  const parsed = parsedUrl(origin);
  if (parsed?.protocol === 'file:') {
    return 'This file';
  }
  return parsed && WEB_PROTOCOLS.has(parsed.protocol) ? parsed.host : origin;
}

function parsedUrl(url: string): URL | null {
  return URL.canParse(url) ? new URL(url) : null;
}

/** The origin of a web or file address. A blob inside a blob, like every other scheme, has none. */
function originOf(parsed: URL | null): string | null {
  if (!parsed) {
    return null;
  }
  if (WEB_PROTOCOLS.has(parsed.protocol)) {
    return `${parsed.protocol}//${parsed.host}`;
  }
  return parsed.protocol === 'file:' ? FILE_ORIGIN : null;
}
