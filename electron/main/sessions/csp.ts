/** `index.html` carries this text wherever the per-response nonce belongs (`ngCspNonce`, style tags). */
export const NONCE_PLACEHOLDER = '__ORIEL_NONCE__';

/**
 * The window UI's policy. Scripts and styles come from the app's own origin only; the one exception is the
 * `<style>` elements Angular creates for component styles, which carry the nonce. No network at all.
 */
export function uiContentSecurityPolicy(nonce: string): string {
  return [
    "default-src 'none'",
    "script-src 'self'",
    `style-src 'self' 'nonce-${nonce}'`,
    "img-src 'self' data:",
    "font-src 'self'",
    "connect-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/** The blank entry a tab holds while the window UI draws an Oriel page: nothing loads, nothing runs. */
export const PLACEHOLDER_CONTENT_SECURITY_POLICY = "default-src 'none'; frame-ancestors 'none'";
