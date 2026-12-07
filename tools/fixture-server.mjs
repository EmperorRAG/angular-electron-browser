// The website the end-to-end tests browse: a few small pages on http://127.0.0.1:4310, so no test touches the
// network. `playwright.config.ts` starts it; ORIEL_FIXTURE_PORT moves it when several runs share a machine.
//
//   node tools/fixture-server.mjs
import http from 'node:http';
import { pathToFileURL } from 'node:url';

export const FIXTURE_PORT = Number(process.env.ORIEL_FIXTURE_PORT ?? 4310);

const page = (title, body = '') =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title></head><body><h1>${title}</h1>${body}</body></html>`;

/** Path → HTML. Add a page here when a scenario needs one. */
const PAGES = {
  '/hello': page('Hello fixture', '<p>A plain page.</p><p><a href="/second">Second page</a></p>'),
  '/second': page('Second page', '<p><a href="/hello">Back to the first page</a></p>'),
  '/bridge': page(
    'Bridge check',
    '<p id="bridge"></p><script>document.getElementById("bridge").textContent = typeof window.oriel;</script>',
  ),
};

export function createFixtureServer() {
  return http.createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', `http://127.0.0.1:${FIXTURE_PORT}`);
    if (pathname === '/__ready') {
      response.writeHead(200, { 'content-type': 'text/plain' }).end('ready');
      return;
    }
    const html = PAGES[pathname];
    response.writeHead(html ? 200 : 404, {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
    });
    response.end(html ?? page('Not found'));
  });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  createFixtureServer().listen(FIXTURE_PORT, '127.0.0.1', () => {
    console.log(`Fixture site: http://127.0.0.1:${FIXTURE_PORT}`);
  });
}
