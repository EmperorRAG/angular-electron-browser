/**
 * What `oriel://ext-host/` serves: Oriel's three names from the host's folder, each under its policy, and the
 * extension's files from the bytes main checked, never from disk; and the host's two policies.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  engineContentSecurityPolicy,
  extensionContentSecurityPolicy,
  extensionWorkerContentSecurityPolicy,
} from './csp';
import {
  createExtensionProtocolHandler,
  EXTENSION_HOST,
  EXTENSION_HOST_URL,
  type ServedFiles,
} from './extension-files';
import { navigationVerdict } from './url-policy';

const PAGE_POLICY =
  "default-src 'none'; script-src 'self'; worker-src oriel://ext-host/runtime.js; base-uri 'none'; " +
  "form-action 'none'; frame-ancestors 'none'";
const WORKER_POLICY =
  "default-src 'none'; script-src 'self'; worker-src 'none'; base-uri 'none'; " +
  "form-action 'none'; frame-ancestors 'none'";

const HTML = 'text/html; charset=utf-8';
const SCRIPT = 'text/javascript; charset=utf-8';

const text = (value: string): Uint8Array => new TextEncoder().encode(value);

/** The host's folder, with Oriel's three names and, beside them, files an extension might be thought to hold. */
const root = mkdtempSync(path.join(tmpdir(), 'oriel-ext-files-'));
for (const name of ['host.html', 'host.js', 'runtime.js']) {
  writeFileSync(path.join(root, name), `disk:${name}`);
}
mkdirSync(path.join(root, 'ext'));
writeFileSync(path.join(root, 'ext', 'background.js'), 'disk:ext/background.js');
writeFileSync(path.join(root, 'ext', 'manifest.json'), '{}');
writeFileSync(path.join(root, 'background.js'), 'disk:background.js');
afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

/** A served set of two modules and a manifest. */
function servedSet(): ServedFiles {
  return {
    background: 'background.js',
    files: new Map([
      ['background.js', text('set:background.js')],
      ['lib_2-x.js', text('set:lib_2-x.js')],
      ['manifest.json', text('{"name":"set"}')],
    ]),
  };
}

const ask = (
  handler: (request: Request) => Promise<Response>,
  url: string,
  method = 'GET',
): Promise<Response> =>
  handler(
    URL.canParse(url) && new URL(url).username + new URL(url).password !== ''
      ? // A `Request` cannot hold a user or a password; the handler reads only these two members.
        ({ method, url } as Request)
      : new Request(url, method === 'POST' ? { method, body: 'x' } : { method }),
  );

/** Every header a refusal carries, and no other. */
function expectRefusal(response: Response, status: number, label: string): void {
  expect(response.status, label).toBe(status);
  expect(response.headers.get('x-content-type-options'), label).toBe('nosniff');
  expect(response.headers.get('content-security-policy'), label).toBeNull();
  expect(response.headers.get('content-type'), label).toBeNull();
}

/** Every header a file's answer carries. */
function expectFile(response: Response, type: string, policy: string, label: string): void {
  expect(response.status, label).toBe(200);
  expect(response.headers.get('content-type'), label).toBe(type);
  expect(response.headers.get('content-security-policy'), label).toBe(policy);
  expect(response.headers.get('x-content-type-options'), label).toBe('nosniff');
  expect(response.headers.get('cache-control'), label).toBe('no-store');
  expect(response.headers.get('x-dns-prefetch-control'), label).toBe('off');
}

describe('the extension host’s policies', () => {
  it('are exactly the page’s and the worker’s', () => {
    expect(extensionContentSecurityPolicy()).toBe(PAGE_POLICY);
    expect(extensionWorkerContentSecurityPolicy()).toBe(WORKER_POLICY);
  });

  it('let in no WebAssembly, no eval, nothing unsafe and no connection', () => {
    for (const policy of [
      extensionContentSecurityPolicy(),
      extensionWorkerContentSecurityPolicy(),
    ]) {
      expect(policy).not.toMatch(/wasm|eval|unsafe|connect-src|\*/);
      expect(policy).not.toBe(engineContentSecurityPolicy());
    }
  });

  it("name the worker by the host's own address", () => {
    expect(extensionContentSecurityPolicy()).toContain(
      `worker-src ${new URL('runtime.js', EXTENSION_HOST_URL).href};`,
    );
  });
});

describe('createExtensionProtocolHandler', () => {
  const handler = createExtensionProtocolHandler(root, servedSet);

  it('serves at its own host, never at extensions', () => {
    expect(EXTENSION_HOST).toBe('ext-host');
    expect(EXTENSION_HOST_URL).toBe('oriel://ext-host/host.html');
  });

  it("serves Oriel's three names from the folder, each with its type and its policy", async () => {
    for (const [name, type, policy] of [
      ['host.html', HTML, PAGE_POLICY],
      ['host.js', SCRIPT, PAGE_POLICY],
      ['runtime.js', SCRIPT, WORKER_POLICY],
    ] as const) {
      const response = await ask(handler, `oriel://ext-host/${name}`);
      expectFile(response, type, policy, name);
      expect(await response.text()).toBe(`disk:${name}`);
    }
  });

  it("gives runtime.js exactly the worker's policy, never the page's and never none", async () => {
    const response = await ask(handler, 'oriel://ext-host/runtime.js');
    const policy = response.headers.get('content-security-policy');
    expect(policy).toBe(extensionWorkerContentSecurityPolicy());
    expect(policy).not.toBe(extensionContentSecurityPolicy());
    expect(policy).toContain("worker-src 'none'");
  });

  it('serves ext/<name> from the served bytes, not from disk, under the worker’s policy', async () => {
    for (const name of ['background.js', 'lib_2-x.js']) {
      const response = await ask(handler, `oriel://ext-host/ext/${name}`);
      expectFile(response, SCRIPT, WORKER_POLICY, name);
      expect(await response.text()).toBe(`set:${name}`);
    }
  });

  it('answers HEAD as GET', async () => {
    expectFile(
      await ask(handler, 'oriel://ext-host/ext/background.js', 'HEAD'),
      SCRIPT,
      WORKER_POLICY,
      'HEAD ext',
    );
    expectFile(
      await ask(handler, 'oriel://ext-host/host.html', 'HEAD'),
      HTML,
      PAGE_POLICY,
      'HEAD page',
    );
  });

  it('copies the bytes: a later change of the set changes no answer already made', async () => {
    const bytes = text('set:first');
    const set: ServedFiles = {
      background: 'background.js',
      files: new Map([['background.js', bytes]]),
    };
    const own = createExtensionProtocolHandler(root, () => set);
    const response = await ask(own, 'oriel://ext-host/ext/background.js');
    bytes.set(text('XXX'));
    expect(await response.text()).toBe('set:first');
  });

  it('reads the set at each request, and nothing again from disk', async () => {
    let now: ServedFiles | null = null;
    const reads: string[] = [];
    const own = createExtensionProtocolHandler(
      root,
      () => now,
      (file) => {
        reads.push(file);
        return Promise.resolve(text('disk'));
      },
    );
    expectRefusal(await ask(own, 'oriel://ext-host/ext/background.js'), 404, 'none yet');
    now = servedSet();
    expect(await (await ask(own, 'oriel://ext-host/ext/background.js')).text()).toBe(
      'set:background.js',
    );
    now = null;
    expectRefusal(await ask(own, 'oriel://ext-host/ext/background.js'), 404, 'none again');
    expect(reads).toEqual([]);
    expect(await (await ask(own, 'oriel://ext-host/host.js')).text()).toBe('disk');
    expect(reads).toEqual([path.join(path.resolve(root), 'host.js')]);
  });

  it('answers 404 to everything else, with nosniff alone', async () => {
    for (const url of [
      'oriel://ext-host/ext/not-in-set.js',
      'oriel://ext-host/ext/manifest.json',
      'oriel://ext-host/ext/a/b.js',
      'oriel://ext-host/ext/%62ackground.js',
      'oriel://ext-host/ext/background%2ejs',
      'oriel://ext-host/ext/background.js?x',
      'oriel://ext-host/ext/?x',
      'oriel://ext-host/ext/',
      'oriel://ext-host/ext/X.js',
      // `ext/../manifest.json` is `/manifest.json` to the URL parser, and that is no name either.
      'oriel://ext-host/ext/../manifest.json',
      'oriel://ext-host/ext/..%2fhost.js',
      'oriel://ext-host/background.js',
      'oriel://ext-host/ext.js',
      'oriel://ext-host/',
      'oriel://ext-host/host.html?x',
      'oriel://ext-host/HOST.HTML',
      'oriel://ext-host/host.html/',
      'oriel://ext-host/%68ost.html',
      'oriel://ext-host:1/host.html',
      'oriel://u@ext-host/host.html',
      'oriel://u:p@ext-host/ext/background.js',
      'oriel://ext-host:1/ext/background.js',
      'oriel://engines/engine.html',
      'oriel://reader/reader.html',
      'oriel://extensions/',
      'oriel://extension/host.html',
      'oriel://chrome/index.html',
      'https://ext-host/host.html',
    ]) {
      expectRefusal(await ask(handler, url), 404, url);
    }
  });

  it('serves from the set only names of one shape: a module at ext/, lower case, 60 characters at most', async () => {
    const longest = `a${'b'.repeat(58)}.js`;
    const tooLong = `a${'b'.repeat(59)}.js`;
    const wrong = ['X.js', '_x.js', '-x.js', 'a.b.js', '.js', 'x.JS', 'x.mjs', 'x.json', tooLong];
    const set: ServedFiles = {
      background: longest,
      files: new Map([longest, ...wrong].map((name) => [name, text(`set:${name}`)])),
    };
    const own = createExtensionProtocolHandler(root, () => set);
    for (const name of wrong) {
      expectRefusal(await ask(own, `oriel://ext-host/ext/${name}`), 404, name);
    }
    const response = await ask(own, `oriel://ext-host/ext/${longest}`);
    expectFile(response, SCRIPT, WORKER_POLICY, longest);
    expect(await response.text()).toBe(`set:${longest}`);
  });

  it('answers 404 to an extension’s name while no set is served', async () => {
    const none = createExtensionProtocolHandler(root, () => null);
    expectRefusal(await ask(none, 'oriel://ext-host/ext/background.js'), 404, 'null');
    expectFile(await ask(none, 'oriel://ext-host/host.html'), HTML, PAGE_POLICY, 'page');
  });

  it('answers 404 when one of its own files cannot be read', async () => {
    const missing = createExtensionProtocolHandler(path.join(root, 'nowhere'), servedSet);
    expectRefusal(await ask(missing, 'oriel://ext-host/runtime.js'), 404, 'missing');
  });

  it('refuses any method but GET and HEAD with 405', async () => {
    for (const url of ['oriel://ext-host/host.html', 'oriel://ext-host/ext/background.js']) {
      expectRefusal(await ask(handler, url, 'POST'), 405, url);
    }
  });
});

describe('a tab', () => {
  it('never loads oriel://ext-host/, from the browser or from a page', () => {
    for (const mainFrame of [true, false]) {
      for (const initiator of ['browser', 'page'] as const) {
        expect(navigationVerdict({ url: EXTENSION_HOST_URL, initiator, mainFrame })).toBe('block');
        expect(
          navigationVerdict({ url: 'oriel://ext-host/ext/background.js', initiator, mainFrame }),
        ).toBe('block');
      }
    }
  });
});
