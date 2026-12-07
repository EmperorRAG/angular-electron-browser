import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NONCE_PLACEHOLDER } from './csp';
import { createUiProtocolHandler, resolveUiFile } from './ui-protocol';

const ROOT = path.resolve('/srv/oriel/browser');

describe('resolveUiFile', () => {
  it('maps the window UI’s addresses to files under the root', () => {
    expect(resolveUiFile(ROOT, 'oriel://chrome/')).toBe(path.join(ROOT, 'index.html'));
    expect(resolveUiFile(ROOT, 'oriel://chrome/main-ABC123.js')).toBe(
      path.join(ROOT, 'main-ABC123.js'),
    );
    expect(resolveUiFile(ROOT, 'oriel://chrome/fonts/a%20b.woff2?v=1#x')).toBe(
      path.join(ROOT, 'fonts', 'a b.woff2'),
    );
  });

  it('never names a file outside the root', () => {
    for (const url of [
      'oriel://chrome/../secret.txt',
      'oriel://chrome/%2e%2e/secret.txt',
      'oriel://chrome/%2e%2e%2fsecret.txt',
      'oriel://chrome/..%5csecret.txt',
      'oriel://chrome/fonts/../../secret.txt',
      'oriel://chrome/fonts/%2e%2e%2f%2e%2e%2f%2e%2e%2fsecret.txt',
      'oriel://chrome//etc/passwd',
      'oriel://chrome/%2fetc%2fpasswd',
      'oriel://chrome/%00',
      'oriel://chrome/%E0%A4%A',
    ]) {
      const file = resolveUiFile(ROOT, url);
      expect(file === null || file.startsWith(ROOT + path.sep), `${url} -> ${file}`).toBe(true);
    }
  });

  it('serves no other host or scheme', () => {
    expect(resolveUiFile(ROOT, 'oriel://settings/')).toBeNull();
    expect(resolveUiFile(ROOT, 'oriel://chrome.evil/')).toBeNull();
    expect(resolveUiFile(ROOT, 'https://chrome/')).toBeNull();
    expect(resolveUiFile(ROOT, 'file:///srv/oriel/browser/index.html')).toBeNull();
    expect(resolveUiFile(ROOT, 'nonsense')).toBeNull();
  });
});

describe('createUiProtocolHandler', () => {
  let root: string;
  let handle: (request: Request) => Promise<Response>;

  beforeAll(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'oriel-ui-'));
    await mkdir(path.join(root, 'ui'));
    await writeFile(path.join(root, 'secret.txt'), 'secret');
    await writeFile(
      path.join(root, 'ui', 'index.html'),
      `<ori-root ngCspNonce="${NONCE_PLACEHOLDER}"></ori-root><style nonce="${NONCE_PLACEHOLDER}"></style>`,
    );
    await writeFile(path.join(root, 'ui', 'main.js'), 'console.log(1)');
    await writeFile(path.join(root, 'ui', 'notes.exe'), 'x');
    handle = createUiProtocolHandler(path.join(root, 'ui'));
  });
  afterAll(() => rm(root, { recursive: true, force: true }));

  it('serves the page with a policy whose nonce matches the markup', async () => {
    const response = await handle(new Request('oriel://chrome/'));
    const policy = response.headers.get('content-security-policy') ?? '';
    const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(nonce).toMatch(/^[A-Za-z0-9+/]{24}$/);
    expect(html).not.toContain(NONCE_PLACEHOLDER);
    expect(html.split(nonce ?? '?').length - 1).toBe(2);
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("script-src 'self'");
    expect(policy).not.toContain('unsafe');
    // Text becomes markup only through Angular's sanitizer or its components' icon registry.
    const directives = policy.split('; ');
    expect(directives).toContain("require-trusted-types-for 'script'");
    expect(directives).toContain('trusted-types angular angular#components');
  });

  it('uses a new nonce for every response', async () => {
    const [first, second] = await Promise.all([
      handle(new Request('oriel://chrome/')),
      handle(new Request('oriel://chrome/')),
    ]);
    expect(first.headers.get('content-security-policy')).not.toBe(
      second.headers.get('content-security-policy'),
    );
  });

  it('serves scripts with their type and forbids sniffing', async () => {
    const response = await handle(new Request('oriel://chrome/main.js'));
    expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-security-policy')).toBeNull();
    expect(await response.text()).toBe('console.log(1)');
  });

  it('answers 404 for missing files, unknown types and anything outside the root', async () => {
    for (const url of [
      'oriel://chrome/missing.js',
      'oriel://chrome/notes.exe',
      'oriel://chrome/%2e%2e/secret.txt',
      'oriel://settings/',
    ]) {
      expect((await handle(new Request(url))).status, url).toBe(404);
    }
  });

  it('serves a site icon by its key, as an image that can run nothing', async () => {
    const key = 'a'.repeat(32);
    const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47]);
    const asked: string[] = [];
    const withIcons = createUiProtocolHandler(path.join(root, 'ui'), (wanted) => {
      asked.push(wanted);
      return Promise.resolve(wanted === key ? { bytes: png, type: 'image/png' } : null);
    });

    const response = await withIcons(new Request(`oriel://chrome/_favicon/${key}`));

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(response.headers.get('content-security-policy')).toContain('sandbox');
    expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([...png]);

    expect((await withIcons(new Request(`oriel://chrome/_favicon/${'b'.repeat(32)}`))).status).toBe(
      404,
    );
    // Nothing but a key is ever looked up.
    expect((await withIcons(new Request('oriel://chrome/_favicon/../secret.txt'))).status).toBe(
      404,
    );
    expect((await withIcons(new Request('oriel://chrome/_favicon/main.js'))).status).toBe(404);
    expect(asked).toEqual([key, 'b'.repeat(32)]);
  });

  it('answers 404 for an icon when the lookup fails or there are no icons', async () => {
    const failing = createUiProtocolHandler(path.join(root, 'ui'), () =>
      Promise.reject(new Error('disk')),
    );
    const address = `oriel://chrome/_favicon/${'a'.repeat(32)}`;
    expect((await failing(new Request(address))).status).toBe(404);
    expect((await handle(new Request(address))).status).toBe(404);
  });

  it('answers 405 for anything but GET and HEAD', async () => {
    expect(
      (await handle(new Request('oriel://chrome/', { method: 'POST', body: 'x' }))).status,
    ).toBe(405);
  });
});
