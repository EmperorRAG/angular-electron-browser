/** `index.html` carries this text wherever the per-response nonce belongs (`ngCspNonce`, style tags). */
export const NONCE_PLACEHOLDER = '__ORIEL_NONCE__';

/**
 * The names under which the window UI may turn text into markup or script: Angular's own sanitizer, and the
 * icon registry of Angular's components, which Oriel's icons go through. Not `angular#unsafe-bypass`: nothing
 * in the UI binds markup that skipped the sanitizer.
 */
const TRUSTED_TYPES = ['angular', 'angular#components'];

/**
 * The window UI's policy. Scripts and styles come from the app's own origin only; the one exception is the
 * `<style>` elements Angular creates for component styles, which carry the nonce. No network at all. And no
 * text becomes markup or script on its way into the page (`innerHTML` and the like) unless it went through one
 * of the named policies: a title or an address from a page stays text, whatever a mistake in the UI does.
 */
export function uiContentSecurityPolicy(nonce: string): string {
  return [
    "default-src 'none'",
    "script-src 'self'",
    "require-trusted-types-for 'script'",
    `trusted-types ${TRUSTED_TYPES.join(' ')}`,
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

/**
 * The hidden views' policy, the engine's and the picture reader's: its own scripts, and the compiling of
 * WebAssembly, which each engine is. No `eval`, no connection (fetch, WebSocket, WebTransport, beacons), no
 * worker (without the directive a worker would be let in as a script is), no frame, no form, nothing else of any
 * kind. The engine works on text of pages and the reader on their pictures, so each page holds nothing it could
 * send anywhere through what a policy governs.
 *
 * A policy governs no more than that. Neither WebRTC nor a page's DNS hints pass it: this Chromium (156) reports
 * `webrtc 'block'` as a directive it does not know, so the policy does not name it. The views' contents keep
 * WebRTC off UDP (`engine-view.ts`), and what is still open is said in `CLAUDE.md`.
 */
export function engineContentSecurityPolicy(): string {
  return [
    "default-src 'none'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "worker-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}
