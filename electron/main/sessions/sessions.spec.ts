/**
 * The hidden views' sessions, against a stand-in for Electron's `session`: each is made once, in memory, from a
 * partition of its own, and is shut to everything but its own host.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

type Handler = (request: Request) => Promise<Response>;
type PermissionRequest = (
  contents: unknown,
  permission: string,
  callback: (granted: boolean) => void,
) => void;
type DisplayMedia = (request: unknown, callback: (streams: unknown) => void) => void;
type BeforeRequest = (details: unknown, callback: (answer: { cancel: boolean }) => void) => void;
type Prevented = (event: { preventDefault: () => void }) => void;

/** What a stand-in session has had set on it. */
interface Recorded {
  readonly partition: string;
  readonly handlers: Map<string, Handler>;
  readonly events: Map<string, Prevented>;
  permissionRequest: PermissionRequest | null;
  permissionCheck: (() => boolean) | null;
  devicePermission: (() => boolean) | null;
  displayMedia: DisplayMedia | null;
  spellChecker: boolean;
  filter: { urls: string[] } | null;
  beforeRequest: BeforeRequest | null;
}

/** A session that records what is set on it. */
function fakeSession(partition: string) {
  const recorded: Recorded = {
    partition,
    handlers: new Map(),
    events: new Map(),
    permissionRequest: null,
    permissionCheck: null,
    devicePermission: null,
    displayMedia: null,
    spellChecker: true,
    filter: null,
    beforeRequest: null,
  };
  return Object.assign(recorded, {
    protocol: {
      handle: vi.fn((scheme: string, handler: Handler) => recorded.handlers.set(scheme, handler)),
    },
    setPermissionRequestHandler(handler: PermissionRequest) {
      recorded.permissionRequest = handler;
    },
    setPermissionCheckHandler(handler: () => boolean) {
      recorded.permissionCheck = handler;
    },
    setDevicePermissionHandler(handler: () => boolean) {
      recorded.devicePermission = handler;
    },
    setDisplayMediaRequestHandler(handler: DisplayMedia) {
      recorded.displayMedia = handler;
    },
    setSpellCheckerEnabled(enabled: boolean) {
      recorded.spellChecker = enabled;
    },
    on(event: string, listener: Prevented) {
      recorded.events.set(event, listener);
    },
    webRequest: {
      onBeforeRequest(filter: { urls: string[] }, listener: BeforeRequest) {
        recorded.filter = filter;
        recorded.beforeRequest = listener;
      },
    },
  });
}

const electron = vi.hoisted(() => ({
  made: [] as ReturnType<typeof fakeSession>[],
}));

/** The engines' folder, with every name either session could be asked for, the binaries included. */
const root = vi.hoisted(() => ({ folder: '' }));
root.folder = mkdtempSync(path.join(tmpdir(), 'oriel-sessions-'));
for (const name of [
  'engine.html',
  'engine.js',
  'bergamot-translator.js',
  'bergamot-translator.wasm',
  'reader.html',
  'reader.js',
  'ort.js',
  'ort.wasm',
]) {
  writeFileSync(path.join(root.folder, name), name);
}
/** The extension host's folder, with Oriel's three names and an extension file that is never served from it. */
const hostRoot = vi.hoisted(() => ({ folder: '' }));
hostRoot.folder = mkdtempSync(path.join(tmpdir(), 'oriel-sessions-ext-'));
for (const name of ['host.html', 'host.js', 'runtime.js', 'background.js']) {
  writeFileSync(path.join(hostRoot.folder, name), name);
}
afterAll(() => {
  rmSync(root.folder, { recursive: true, force: true });
  rmSync(hostRoot.folder, { recursive: true, force: true });
});

vi.mock('../paths', () => ({
  get ENGINES_ROOT() {
    return root.folder;
  },
  get EXTENSION_HOST_ROOT() {
    return hostRoot.folder;
  },
  UI_ROOT: '/nowhere',
}));

vi.mock('electron', () => ({
  session: {
    fromPartition: vi.fn((partition: string) => {
      const made = fakeSession(partition);
      electron.made.push(made);
      return made;
    }),
  },
}));

const { createEngineSession, createExtensionSession, createReaderSession } =
  await import('./sessions');

/** The stand-in behind a session `create` gave. */
const madeFor = (value: unknown): ReturnType<typeof fakeSession> => {
  const made = electron.made.find((candidate) => candidate === value);
  if (made === undefined) {
    throw new Error('Not a session of this stand-in.');
  }
  return made;
};

const status = async (made: ReturnType<typeof fakeSession>, url: string): Promise<number> => {
  const handler = made.handlers.get('oriel');
  if (handler === undefined) {
    throw new Error('No handler for oriel:.');
  }
  return (await handler(new Request(url))).status;
};

describe('createReaderSession', () => {
  it("is made once, in memory, from a partition that is not the engine's", () => {
    const reader = createReaderSession();
    expect(createReaderSession()).toBe(reader);
    const engine = createEngineSession();
    expect(engine).not.toBe(reader);
    const { partition } = madeFor(reader);
    expect(partition).toBe('oriel-reader');
    expect(partition).not.toMatch(/^persist:/);
    expect(partition).not.toBe(madeFor(engine).partition);
    expect(electron.made.filter((made) => made.partition === 'oriel-reader')).toHaveLength(1);
  });

  it("serves the reader's three names and refuses the engine's, as the engine's session does the other way", async () => {
    const reader = madeFor(createReaderSession());
    const engine = madeFor(createEngineSession());
    expect([...reader.handlers.keys()]).toEqual(['oriel']);
    const readers = [
      'oriel://reader/reader.html',
      'oriel://reader/reader.js',
      'oriel://reader/ort.js',
    ];
    const engines = [
      'oriel://engines/engine.html',
      'oriel://engines/engine.js',
      'oriel://engines/bergamot-translator.js',
    ];
    for (const url of readers) {
      expect(await status(reader, url), url).toBe(200);
      expect(await status(engine, url), url).toBe(404);
    }
    for (const url of engines) {
      expect(await status(engine, url), url).toBe(200);
      expect(await status(reader, url), url).toBe(404);
    }
    for (const url of [
      'oriel://reader/ort.wasm',
      'oriel://reader/bergamot-translator.wasm',
      'oriel://reader/engine.js',
      'oriel://engines/ort.js',
      'oriel://chrome/index.html',
      'oriel://reader/reader.js?x',
    ]) {
      expect(await status(reader, url), url).toBe(404);
    }
    const posted = await reader.handlers.get('oriel')?.(
      new Request('oriel://reader/ort.js', { method: 'POST', body: 'x' }),
    );
    expect(posted?.status).toBe(405);
  });

  it('grants no permission, shares no screen, starts no download and checks no spelling', () => {
    const reader = madeFor(createReaderSession());
    const granted = vi.fn();
    reader.permissionRequest?.({}, 'media', granted);
    expect(granted).toHaveBeenCalledWith(false);
    expect(reader.permissionCheck?.()).toBe(false);
    expect(reader.devicePermission?.()).toBe(false);
    const shared = vi.fn();
    reader.displayMedia?.({}, shared);
    expect(shared).toHaveBeenCalledWith(null);
    expect(reader.spellChecker).toBe(false);
    const download = { preventDefault: vi.fn() };
    reader.events.get('will-download')?.(download);
    expect(download.preventDefault).toHaveBeenCalled();
  });

  it('cancels every request to the network', () => {
    const reader = madeFor(createReaderSession());
    expect(reader.filter).toEqual({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] });
    const answer = vi.fn();
    reader.beforeRequest?.({ url: 'https://example.com/' }, answer);
    expect(answer).toHaveBeenCalledWith({ cancel: true });
  });
});

describe('createEngineSession', () => {
  it('is made once, from its own partition in memory, and shut as before', () => {
    const engine = createEngineSession();
    expect(createEngineSession()).toBe(engine);
    const made = madeFor(engine);
    expect(made.partition).toBe('oriel-engines');
    expect(
      electron.made.filter((candidate) => candidate.partition === 'oriel-engines'),
    ).toHaveLength(1);
    const granted = vi.fn();
    made.permissionRequest?.({}, 'geolocation', granted);
    expect(granted).toHaveBeenCalledWith(false);
    expect(made.permissionCheck?.()).toBe(false);
    expect(made.devicePermission?.()).toBe(false);
    expect(made.spellChecker).toBe(false);
    const answer = vi.fn();
    made.beforeRequest?.({ url: 'wss://example.com/' }, answer);
    expect(answer).toHaveBeenCalledWith({ cancel: true });
  });
});

/** A served set holding one module. */
const servedSet = (body: string) => ({
  background: 'background.js',
  files: new Map([['background.js', new TextEncoder().encode(body)]]),
});

describe('createExtensionSession', () => {
  it('is made once for each id, in memory, under oriel-ext-<id>, whatever getter a later call gives', () => {
    const first = createExtensionSession('alpha', () => servedSet('a'));
    expect(createExtensionSession('alpha', () => null)).toBe(first);
    const made = madeFor(first);
    expect(made.partition).toBe('oriel-ext-alpha');
    expect(made.partition).not.toMatch(/^persist:/);
    expect(electron.made.filter((one) => one.partition === 'oriel-ext-alpha')).toHaveLength(1);
    expect([...made.handlers.keys()]).toEqual(['oriel']);
  });

  it('gives two extensions two sessions, neither the engine’s nor the reader’s', () => {
    const alpha = createExtensionSession('alpha', () => null);
    const beta = createExtensionSession('beta-2', () => null);
    expect(beta).not.toBe(alpha);
    expect(madeFor(beta).partition).toBe('oriel-ext-beta-2');
    for (const other of [createEngineSession(), createReaderSession()]) {
      expect(alpha).not.toBe(other);
      expect(beta).not.toBe(other);
    }
  });

  it('refuses an id that is not an extension’s, and makes no session for it', () => {
    const before = electron.made.length;
    for (const id of [
      '',
      'A',
      'a',
      'Alpha',
      '1alpha',
      'alpha_beta',
      'alpha/beta',
      '../alpha',
      'persist:alpha',
      'alpha beta',
      'a'.repeat(33),
    ]) {
      expect(() => createExtensionSession(id, () => null), id).toThrow();
    }
    expect(electron.made.length).toBe(before);
  });

  it('serves the getter the session was made with: the bytes it holds at each request', async () => {
    let now: ReturnType<typeof servedSet> | null = null;
    const made = madeFor(createExtensionSession('gamma', () => now));
    expect(await status(made, 'oriel://ext-host/ext/background.js')).toBe(404);
    now = servedSet('from the set');
    const handler = made.handlers.get('oriel');
    const answer = await handler?.(new Request('oriel://ext-host/ext/background.js'));
    expect(answer?.status).toBe(200);
    expect(await answer?.text()).toBe('from the set');
    for (const url of [
      'oriel://ext-host/host.html',
      'oriel://ext-host/host.js',
      'oriel://ext-host/runtime.js',
    ]) {
      expect(await status(made, url), url).toBe(200);
    }
    expect(await status(made, 'oriel://ext-host/background.js')).toBe(404);
  });

  it('is shut as the engine’s is: no permission, no device, no screen, no spelling, no download, no network', () => {
    const made = madeFor(createExtensionSession('delta', () => null));
    const granted = vi.fn();
    made.permissionRequest?.({}, 'notifications', granted);
    expect(granted).toHaveBeenCalledWith(false);
    expect(made.permissionCheck?.()).toBe(false);
    expect(made.devicePermission?.()).toBe(false);
    const shared = vi.fn();
    made.displayMedia?.({}, shared);
    expect(shared).toHaveBeenCalledWith(null);
    expect(made.spellChecker).toBe(false);
    const download = { preventDefault: vi.fn() };
    made.events.get('will-download')?.(download);
    expect(download.preventDefault).toHaveBeenCalled();
    expect(made.filter).toEqual({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] });
    const answer = vi.fn();
    made.beforeRequest?.({ url: 'wss://example.com/' }, answer);
    expect(answer).toHaveBeenCalledWith({ cancel: true });
  });
});

describe('no hidden session serves another’s host', () => {
  it('in all six directions', async () => {
    const engine = madeFor(createEngineSession());
    const reader = madeFor(createReaderSession());
    const extension = madeFor(createExtensionSession('epsilon', () => servedSet('x')));
    const own = {
      engine: ['oriel://engines/engine.html', 'oriel://engines/engine.js'],
      reader: ['oriel://reader/reader.html', 'oriel://reader/ort.js'],
      extension: [
        'oriel://ext-host/host.html',
        'oriel://ext-host/runtime.js',
        'oriel://ext-host/ext/background.js',
      ],
    };
    const sessions = { engine, reader, extension };
    for (const [name, made] of Object.entries(sessions)) {
      for (const [host, urls] of Object.entries(own)) {
        for (const url of urls) {
          expect(await status(made, url), `${name} asked for ${url}`).toBe(
            host === name ? 200 : 404,
          );
        }
      }
    }
  });
});
