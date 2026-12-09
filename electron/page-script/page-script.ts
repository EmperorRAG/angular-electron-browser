/**
 * The page script: what main runs in world 1999 of a tab's main frame to translate the page (`PAGE_WORLD`).
 * Built to one classic script, `dist/electron/page-script.js`. It makes `globalThis.__oriel` when the
 * document has none, and does nothing else: no listener, no timer, nothing the page's own world can reach.
 * Main runs the file's text and then `__oriel.probe(token)`, and every later call alone (A4 of the plan).
 */
import { browserLayout } from './layout';
import { createPageScript } from './script';

if (!Object.prototype.hasOwnProperty.call(globalThis, '__oriel')) {
  Object.defineProperty(globalThis, '__oriel', {
    value: createPageScript({
      document,
      layout: browserLayout(window),
      now: () => performance.now(),
    }),
  });
}
