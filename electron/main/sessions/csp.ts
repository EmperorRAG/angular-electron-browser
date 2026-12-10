import { ORIEL_SCHEME } from '@oriel/contract';

/**
 * The extension host's name at `oriel://`, never `extension` (one letter from the page `oriel://extensions/`).
 * Defined here, where its policy names its worker, and given on by `extension-files.ts`, which serves it: so
 * neither module imports the other in a circle.
 */
export const EXTENSION_HOST = 'ext-host';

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

/** The directives both of the extension host's policies share; `worker` is the one that differs. */
function extensionPolicy(worker: string): string {
  return [
    "default-src 'none'",
    "script-src 'self'",
    `worker-src ${worker}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/**
 * The extension host's page (`host.html`, `host.js`): Oriel's own scripts, and one worker, `runtime.js`, and
 * nothing else. No WebAssembly, no `eval`, no inline script, no connection of any kind (`connect-src` falls to
 * `'none'`), no frame, no form. The page relays between main's port and the worker; the extension's own script
 * never runs in it.
 *
 * A policy governs no more than that. Neither WebRTC nor a page's DNS hints pass it, as for the engine's
 * (`engineContentSecurityPolicy`): the view keeps WebRTC off UDP (`engine-view.ts`), and what is still open to
 * the page's own scripts is said in `CLAUDE.md`. Those are Oriel's scripts alone.
 */
export function extensionContentSecurityPolicy(): string {
  return extensionPolicy(`${ORIEL_SCHEME}://${EXTENSION_HOST}/runtime.js`);
}

/**
 * Every other answer of `oriel://ext-host/`: `runtime.js` and the extension's files. A worker takes its policy
 * from its own script's answer, so `runtime.js`'s answer alone governs the extension's script, which runs in that
 * worker (the headers of the modules it imports are not read): its own origin's scripts, no worker of its own, no
 * WebAssembly, no `eval`, no connection (fetch, WebSocket, WebTransport, beacons), no import of `data:` or `blob:`.
 * The worker has no DOM, so no `<link rel="dns-prefetch">`, and no `RTCPeerConnection`, which is given to windows
 * alone. The session's cancelling does not stop WebTransport over UDP: this policy does.
 */
export function extensionWorkerContentSecurityPolicy(): string {
  return extensionPolicy("'none'");
}
