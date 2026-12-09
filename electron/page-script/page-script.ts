/**
 * The page script: what main runs in world 1999 of a tab's main frame to translate the page (`PAGE_WORLD`).
 * Built to one classic script, `dist/electron/page-script.js`. It makes `globalThis.__oriel` when the
 * document has none, and does nothing else when it runs: no listener, no timer, nothing the page's own world
 * can reach. Main runs the file's text and then `__oriel.probe(token)`, and every later call alone. Of those,
 * only `overlay` leaves something behind in the page: the hosts of translated text that the page can see,
 * and one `ResizeObserver` that keeps them over their pictures until `clear` (`pictures.ts`).
 */
import { browserLayout, browserPictureLayout, browserWatch } from './layout';
import { createPageScript } from './script';

if (!Object.prototype.hasOwnProperty.call(globalThis, '__oriel')) {
  Object.defineProperty(globalThis, '__oriel', {
    value: createPageScript({
      document,
      layout: browserLayout(window),
      now: () => performance.now(),
      pictures: { layout: browserPictureLayout(), watch: browserWatch(window) },
    }),
  });
}
