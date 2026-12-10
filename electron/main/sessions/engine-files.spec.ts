import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { engineContentSecurityPolicy } from './csp';
import {
  createEngineProtocolHandler,
  createReaderProtocolHandler,
  ENGINE_PAGE_URL,
  ENGINES_HOST,
  READER_HOST,
  READER_PAGE_URL,
  resolveEngineFile,
  resolveReaderFile,
} from './engine-files';

const ROOT = path.resolve('/opt/oriel/dist/engines');

describe('resolveEngineFile', () => {
  it('names the three files, each with its type', () => {
    expect(resolveEngineFile(ROOT, ENGINE_PAGE_URL)).toEqual({
      file: path.join(ROOT, 'engine.html'),
      type: 'text/html; charset=utf-8',
    });
    expect(resolveEngineFile(ROOT, 'oriel://engines/engine.js')).toEqual({
      file: path.join(ROOT, 'engine.js'),
      type: 'text/javascript; charset=utf-8',
    });
    expect(resolveEngineFile(ROOT, 'oriel://engines/bergamot-translator.js')).toEqual({
      file: path.join(ROOT, 'bergamot-translator.js'),
      type: 'text/javascript; charset=utf-8',
    });
  });

  it('takes a fragment, which is never sent', () => {
    expect(resolveEngineFile(ROOT, 'oriel://engines/engine.js#x')?.file).toBe(
      path.join(ROOT, 'engine.js'),
    );
  });

  it('refuses everything else', () => {
    for (const url of [
      'oriel://engines/',
      'oriel://engines',
      'oriel://engines/bergamot-translator.wasm',
      'oriel://engines/engine.json',
      'oriel://engines/ENGINE.HTML',
      'oriel://engines/engine.html/',
      'oriel://engines/sub/engine.js',
      'oriel://engines/%65ngine.js',
      'oriel://engines/engine%2ejs',
      'oriel://engines/..%2fbrowser%2findex.html',
      'oriel://engines/../browser/index.html',
      'oriel://engines/engine.js%00',
      'oriel://engines/engine.js?v=1',
      'oriel://engines:8080/engine.js',
      'oriel://user@engines/engine.js',
      'oriel://user:pass@engines/engine.js',
      // A password without a user name.
      'oriel://:secret@engines/engine.js',
      'oriel://chrome/engine.js',
      'oriel://engines.example/engine.js',
      'https://engines/engine.js',
      'file:///opt/oriel/dist/engines/engine.js',
      'oriel:engine.js',
      'not a url',
      '',
    ]) {
      expect(resolveEngineFile(ROOT, url), url).toBeNull();
    }
  });

  it('serves at its own host', () => {
    expect(ENGINES_HOST).toBe('engines');
    expect(ENGINE_PAGE_URL).toBe('oriel://engines/engine.html');
  });
});

describe('createEngineProtocolHandler', () => {
  const read = vi.fn(async (file: string): Promise<Uint8Array> => new TextEncoder().encode(file));

  it('serves a file with its type, nosniff, no caching and the policy', async () => {
    const handler = createEngineProtocolHandler(ROOT, read);
    const response = await handler(new Request('oriel://engines/engine.js'));
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(path.join(ROOT, 'engine.js'));
    expect(response.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-dns-prefetch-control')).toBe('off');
    expect(response.headers.get('content-security-policy')).toBe(engineContentSecurityPolicy());
  });

  it('refuses another name without reading anything', async () => {
    read.mockClear();
    const handler = createEngineProtocolHandler(ROOT, read);
    for (const url of ['oriel://engines/bergamot-translator.wasm', 'oriel://chrome/index.html']) {
      const response = await handler(new Request(url));
      expect(response.status).toBe(404);
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    }
    expect(read).not.toHaveBeenCalled();
  });

  it('refuses a method other than GET and HEAD', async () => {
    const handler = createEngineProtocolHandler(ROOT, read);
    const response = await handler(
      new Request('oriel://engines/engine.js', { method: 'POST', body: 'x' }),
    );
    expect(response.status).toBe(405);
  });

  it('answers 404 when a file cannot be read', async () => {
    const handler = createEngineProtocolHandler(ROOT, () => Promise.reject(new Error('gone')));
    expect((await handler(new Request(ENGINE_PAGE_URL))).status).toBe(404);
  });
});

describe('resolveReaderFile', () => {
  it('names the three files, each with its type', () => {
    expect(resolveReaderFile(ROOT, READER_PAGE_URL)).toEqual({
      file: path.join(ROOT, 'reader.html'),
      type: 'text/html; charset=utf-8',
    });
    expect(resolveReaderFile(ROOT, 'oriel://reader/reader.js')).toEqual({
      file: path.join(ROOT, 'reader.js'),
      type: 'text/javascript; charset=utf-8',
    });
    expect(resolveReaderFile(ROOT, 'oriel://reader/ort.js')).toEqual({
      file: path.join(ROOT, 'ort.js'),
      type: 'text/javascript; charset=utf-8',
    });
  });

  it('takes a fragment, which is never sent', () => {
    expect(resolveReaderFile(ROOT, 'oriel://reader/ort.js#x')?.file).toBe(
      path.join(ROOT, 'ort.js'),
    );
  });

  it("refuses everything else: the binary, the engine's names, the engine's host", () => {
    for (const url of [
      'oriel://reader/',
      'oriel://reader',
      'oriel://reader/ort.wasm',
      'oriel://reader/ort-wasm-simd-threaded.wasm',
      'oriel://reader/ort.mjs',
      'oriel://reader/ort.js.map',
      'oriel://reader/READER.HTML',
      'oriel://reader/reader.html/',
      'oriel://reader/sub/ort.js',
      'oriel://reader/%6Frt.js',
      'oriel://reader/ort%2ejs',
      'oriel://reader/..%2fengines%2fengine.js',
      'oriel://reader/../engines/engine.js',
      'oriel://reader/ort.js%00',
      'oriel://reader/ort.js?v=1',
      'oriel://reader:8080/ort.js',
      'oriel://user@reader/ort.js',
      'oriel://:secret@reader/ort.js',
      // The engine's three names, at either host.
      'oriel://reader/engine.html',
      'oriel://reader/engine.js',
      'oriel://reader/bergamot-translator.js',
      'oriel://engines/reader.html',
      'oriel://engines/reader.js',
      'oriel://engines/ort.js',
      ENGINE_PAGE_URL,
      'oriel://chrome/reader.js',
      'oriel://reader.example/reader.js',
      'https://reader/reader.js',
      'file:///opt/oriel/dist/engines/reader.js',
      'oriel:reader.js',
      'not a url',
      '',
    ]) {
      expect(resolveReaderFile(ROOT, url), url).toBeNull();
    }
  });

  it("is not the engine's: the engine's resolver refuses the reader's names", () => {
    for (const url of [
      READER_PAGE_URL,
      'oriel://reader/reader.js',
      'oriel://reader/ort.js',
      'oriel://engines/ort.js',
      'oriel://engines/reader.html',
    ]) {
      expect(resolveEngineFile(ROOT, url), url).toBeNull();
    }
  });

  it('serves at its own host', () => {
    expect(READER_HOST).toBe('reader');
    expect(READER_PAGE_URL).toBe('oriel://reader/reader.html');
  });
});

describe('createReaderProtocolHandler', () => {
  const read = vi.fn(async (file: string): Promise<Uint8Array> => new TextEncoder().encode(file));

  it("serves a file with its type, nosniff, no caching and the engine's policy", async () => {
    const handler = createReaderProtocolHandler(ROOT, read);
    for (const [name, type] of [
      ['reader.html', 'text/html; charset=utf-8'],
      ['reader.js', 'text/javascript; charset=utf-8'],
      ['ort.js', 'text/javascript; charset=utf-8'],
    ] as const) {
      const response = await handler(new Request(`oriel://reader/${name}`));
      expect(response.status, name).toBe(200);
      expect(await response.text()).toBe(path.join(ROOT, name));
      expect(response.headers.get('content-type')).toBe(type);
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('x-dns-prefetch-control')).toBe('off');
      expect(response.headers.get('content-security-policy')).toBe(engineContentSecurityPolicy());
    }
  });

  it("refuses the binary and the engine's files without reading anything", async () => {
    read.mockClear();
    const handler = createReaderProtocolHandler(ROOT, read);
    for (const url of [
      'oriel://reader/ort.wasm',
      ENGINE_PAGE_URL,
      'oriel://engines/engine.js',
      'oriel://engines/bergamot-translator.js',
      'oriel://reader/engine.js',
      'oriel://chrome/index.html',
    ]) {
      const response = await handler(new Request(url));
      expect(response.status, url).toBe(404);
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    }
    expect(read).not.toHaveBeenCalled();
  });

  it("is refused by the engine's handler, which reads nothing of it", async () => {
    read.mockClear();
    const handler = createEngineProtocolHandler(ROOT, read);
    for (const url of [READER_PAGE_URL, 'oriel://reader/reader.js', 'oriel://reader/ort.js']) {
      expect((await handler(new Request(url))).status, url).toBe(404);
    }
    expect(read).not.toHaveBeenCalled();
  });

  it('refuses a method other than GET and HEAD', async () => {
    const handler = createReaderProtocolHandler(ROOT, read);
    const response = await handler(
      new Request('oriel://reader/ort.js', { method: 'POST', body: 'x' }),
    );
    expect(response.status).toBe(405);
  });

  it('answers 404 when a file cannot be read', async () => {
    const handler = createReaderProtocolHandler(ROOT, () => Promise.reject(new Error('gone')));
    expect((await handler(new Request(READER_PAGE_URL))).status).toBe(404);
  });
});

describe('engineContentSecurityPolicy', () => {
  const directives = (): Map<string, string> =>
    new Map(
      engineContentSecurityPolicy()
        .split(';')
        .map((part) => part.trim())
        .map((part) => [part.split(' ')[0] ?? '', part.split(' ').slice(1).join(' ')]),
    );

  it("allows the page's own scripts and WebAssembly, and nothing else", () => {
    const policy = directives();
    expect(policy.get('default-src')).toBe("'none'");
    expect(policy.get('script-src')).toBe("'self' 'wasm-unsafe-eval'");
    expect(policy.get('worker-src')).toBe("'none'");
    expect(policy.get('base-uri')).toBe("'none'");
    expect(policy.get('form-action')).toBe("'none'");
    expect(policy.get('frame-ancestors')).toBe("'none'");
    expect(engineContentSecurityPolicy()).not.toMatch(/'unsafe-eval'|unsafe-inline|connect-src|\*/);
  });

  it('names only directives this Chromium knows: not webrtc, which it reports as unknown', () => {
    expect([...directives().keys()]).toEqual([
      'default-src',
      'script-src',
      'worker-src',
      'base-uri',
      'form-action',
      'frame-ancestors',
    ]);
  });
});
