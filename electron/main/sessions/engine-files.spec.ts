import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { engineContentSecurityPolicy } from './csp';
import {
  createEngineProtocolHandler,
  ENGINE_PAGE_URL,
  ENGINES_HOST,
  resolveEngineFile,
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
});
