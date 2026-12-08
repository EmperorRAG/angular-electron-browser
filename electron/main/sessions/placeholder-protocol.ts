import { INTERNAL_PAGE_TITLES, parseInternalUrl } from '@oriel/contract';
import { PLACEHOLDER_CONTENT_SECURITY_POLICY } from './csp';

/** Electron adds this to the request it hands a protocol handler. Absent when the browser itself started the load. */
type HandledRequest = Request & { readonly initiatorOrigin?: string | null };

/**
 * A tab that shows an Oriel page still navigates its native view, so that Back, Forward, duplicate and session
 * restore run on Chromium's own history. What the view loads is this blank, script-less entry; the window UI
 * draws the page. Web content can neither frame it nor navigate to it: only loads the browser started are served.
 */
export function placeholderResponse(request: HandledRequest): Response {
  const address = request.initiatorOrigin === undefined ? parseInternalUrl(request.url) : null;
  if (!address) {
    return new Response(null, { status: 404, headers: { 'x-content-type-options': 'nosniff' } });
  }
  return new Response(`<!doctype html><title>${INTERNAL_PAGE_TITLES[address.page]}</title>`, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': PLACEHOLDER_CONTENT_SECURITY_POLICY,
      'x-content-type-options': 'nosniff',
      'cache-control': 'no-store',
    },
  });
}
