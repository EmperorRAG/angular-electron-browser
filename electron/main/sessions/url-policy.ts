import { isInternalUrl, MAX_URL_LENGTH, schemeOf } from '@oriel/contract';

/** `external`: the address belongs to another app; it never loads in a tab, and the person is asked first. */
export type NavigationVerdict = 'allow' | 'block' | 'external';

export interface NavigationRequest {
  readonly url: string;
  /** `browser`: the person or Oriel started it (address bar, bookmark, restore). `page`: web content did. */
  readonly initiator: 'browser' | 'page';
  readonly mainFrame: boolean;
}

/**
 * Schemes that are never handed to another app, whoever asks: ways into the browser's or the system's own
 * insides, and handlers with a history of running whatever they are given. Chromium keeps the same kind of list.
 */
const NEVER_EXTERNAL: ReadonlySet<string> = new Set([
  'javascript',
  'vbscript',
  'chrome',
  'chrome-extension',
  'chrome-untrusted',
  'chrome-search',
  'devtools',
  'view-source',
  'filesystem',
  'ws',
  'wss',
  'afp',
  'disk',
  'disks',
  'hcp',
  'ie.http',
  'mk',
  'ms-help',
  'ms-msdt',
  'ms-officecmd',
  'nntp',
  'res',
  'search-ms',
  'shell',
  'vnd.ms.radio',
]);

/** A scheme as RFC 3986 spells one. `schemeOf` gives `''` for text that is not an address at all. */
const SCHEME = /^[a-z][a-z0-9+.-]*$/;

/**
 * The one rule for what may load in a tab.
 *
 * - `http:` and `https:` always load.
 * - `about:blank` and `about:srcdoc` load (pages create frames with them).
 * - `file:` and Oriel's own pages load only when the browser started the navigation, and only at the top level.
 * - `blob:` and `data:` load in frames; at the top level `data:` is blocked (as Chrome does) and `blob:` needs the page.
 * - A scheme another app handles (`mailto:`, `tel:`, an app's own) is `external`, at the top level only.
 * - Everything else is blocked: `javascript:`, `oriel://chrome/`, the browser's own schemes, and the rest.
 */
export function navigationVerdict({
  url,
  initiator,
  mainFrame,
}: NavigationRequest): NavigationVerdict {
  if (url.length > MAX_URL_LENGTH) {
    return 'block';
  }
  const scheme = schemeOf(url);
  switch (scheme) {
    case 'http':
    case 'https':
      return 'allow';
    case 'about':
      return /^about:(?:blank|srcdoc)(?:[?#]|$)/i.test(url) ? 'allow' : 'block';
    case 'file':
      return initiator === 'browser' && mainFrame ? 'allow' : 'block';
    case 'oriel':
      return initiator === 'browser' && mainFrame && isInternalUrl(url) ? 'allow' : 'block';
    case 'blob':
      return initiator === 'page' ? 'allow' : 'block';
    case 'data':
      return initiator === 'page' && !mainFrame ? 'allow' : 'block';
    default:
      return mainFrame && SCHEME.test(scheme) && !NEVER_EXTERNAL.has(scheme) ? 'external' : 'block';
  }
}
