import { isInternalUrl, MAX_URL_LENGTH, schemeOf } from '@oriel/contract';

export type NavigationVerdict = 'allow' | 'block';

export interface NavigationRequest {
  readonly url: string;
  /** `browser`: the person or Oriel started it (address bar, bookmark, restore). `page`: web content did. */
  readonly initiator: 'browser' | 'page';
  readonly mainFrame: boolean;
}

/**
 * The one rule for what may load in a tab.
 *
 * - `http:` and `https:` always load.
 * - `about:blank` and `about:srcdoc` load (pages create frames with them).
 * - `file:` and Oriel's own pages load only when the browser started the navigation, and only at the top level.
 * - `blob:` and `data:` load in frames; at the top level `data:` is blocked (as Chrome does) and `blob:` needs the page.
 * - Everything else is blocked: `javascript:`, `oriel://chrome/`, and schemes other programs handle.
 */
export function navigationVerdict({
  url,
  initiator,
  mainFrame,
}: NavigationRequest): NavigationVerdict {
  if (url.length > MAX_URL_LENGTH) {
    return 'block';
  }
  switch (schemeOf(url)) {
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
      return 'block';
  }
}
