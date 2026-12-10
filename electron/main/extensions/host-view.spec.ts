/**
 * An extension's host view, against stand-ins for Electron's view and port: made by the hidden views' one maker,
 * in the extension's own session, at the host's page, held while it lives, and serving the bytes it was given
 * from before its page loads until it is over.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServedFiles } from './types';

function emitter() {
  const listeners = new Map<string, ((...args: unknown[]) => void)[]>();
  const add = (event: string, listener: (...args: unknown[]) => void): void => {
    listeners.set(event, [...(listeners.get(event) ?? []), listener]);
  };
  return {
    on: vi.fn(add),
    once: vi.fn(add),
    emit(event: string, ...args: unknown[]): void {
      for (const listener of listeners.get(event) ?? []) {
        listener(...args);
      }
    },
  };
}

function fakeContents(load: () => Promise<void>) {
  const events = emitter();
  let destroyed = false;
  return {
    ...events,
    loadURL: vi.fn(load),
    setWindowOpenHandler: vi.fn(),
    setBackgroundThrottling: vi.fn(),
    setWebRTCIPHandlingPolicy: vi.fn(),
    postMessage: vi.fn(),
    isDestroyed: () => destroyed,
    close: vi.fn(() => {
      setImmediate(() => {
        destroyed = true;
        events.emit('destroyed');
      });
    }),
  };
}

function fakePort() {
  return { ...emitter(), start: vi.fn(), postMessage: vi.fn(), close: vi.fn() };
}

const electron = vi.hoisted(() => ({
  views: [] as { webContents: ReturnType<typeof fakeContents> }[],
  ports: [] as ReturnType<typeof fakePort>[],
  load: (): Promise<void> => Promise.resolve(),
}));

vi.mock('electron', () => ({
  WebContentsView: vi.fn(function (this: unknown) {
    const view = { webContents: fakeContents(() => electron.load()) };
    electron.views.push(view);
    return view;
  }),
  MessageChannelMain: vi.fn(function (this: unknown) {
    const port1 = fakePort();
    electron.ports.push(port1);
    return { port1, port2: fakePort() };
  }),
}));

/** The sessions asked for: each extension's id with the getter it was given, and the engine's and reader's. */
const sessions = vi.hoisted(() => ({
  engine: { kind: 'engine' },
  reader: { kind: 'reader' },
  extensions: [] as { id: string; served: () => ServedFiles | null; session: object }[],
}));
vi.mock('../sessions/sessions', () => ({
  createEngineSession: () => sessions.engine,
  createReaderSession: () => sessions.reader,
  createExtensionSession: (id: string, served: () => ServedFiles | null) => {
    if (!/^[a-z][a-z0-9-]{1,31}$/.test(id)) {
      throw new Error('Not an extension id.');
    }
    const session = { kind: 'extension', id };
    sessions.extensions.push({ id, served, session });
    return session;
  },
}));

const { WebContentsView } = await import('electron');
const { heldExtensionViews, openExtensionHost } = await import('./host-view');
const { heldEngineViews, heldReaderViews, openEngineView } =
  await import('../translation/engine-view');
const { ENGINE_PRELOAD_PATH } = await import('../paths');
const { HOST_PORT_CHANNEL } = await import('../../extension-host/ext-protocol');

const lastContents = (): ReturnType<typeof fakeContents> => {
  const view = electron.views.at(-1);
  if (view === undefined) {
    throw new Error('No view was made.');
  }
  return view.webContents;
};

const lastOptions = (): { webPreferences: Record<string, unknown> } => {
  const options = vi.mocked(WebContentsView).mock.calls.at(-1)?.[0];
  if (options?.webPreferences === undefined) {
    throw new Error('No view was made.');
  }
  return options as { webPreferences: Record<string, unknown> };
};

/** The files the session of the host opened last serves now: the very map that host was given. */
const filesNow = (): ReadonlyMap<string, Uint8Array> | undefined => servedNow()?.files;

/** What the session of the host opened last serves now. */
const servedNow = (): ServedFiles | null => {
  const asked = sessions.extensions.at(-1);
  if (asked === undefined) {
    throw new Error('No extension session was asked for.');
  }
  return asked.served();
};

const settle = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

const files = (): ServedFiles => ({
  background: 'background.js',
  files: new Map([['background.js', new Uint8Array([1, 2, 3])]]),
});

/** A load that waits for the test, and what the host's session served while it waited. */
function waitingLoad(): { readonly done: () => void; readonly seen: () => ServedFiles | null } {
  let done = (): void => undefined;
  let seen: ServedFiles | null = null;
  electron.load = () => {
    seen = servedNow();
    // One view waits; the views after it load at once.
    electron.load = () => Promise.resolve();
    return new Promise<void>((resolve) => {
      done = resolve;
    });
  };
  return { done: () => done(), seen: () => seen };
}

beforeEach(() => {
  electron.load = () => Promise.resolve();
});

describe('openExtensionHost', () => {
  it("opens a view at the host's page, in the extension's own session, with the engine's preload and locks", async () => {
    const link = await openExtensionHost('alpha', files());
    expect(lastContents().loadURL).toHaveBeenCalledWith('oriel://ext-host/host.html');
    const options = lastOptions();
    expect(sessions.extensions.at(-1)?.id).toBe('alpha');
    expect(options.webPreferences['session']).toBe(sessions.extensions.at(-1)?.session);
    expect(options.webPreferences).toMatchObject({
      preload: ENGINE_PRELOAD_PATH,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webviewTag: false,
      webSecurity: true,
      disableDialogs: true,
    });
    link.end();
  });

  it("is made with exactly the engine view's preferences but its session", async () => {
    const engine = await openEngineView();
    const { session: _engine, ...engineRest } = lastOptions().webPreferences;
    const host = await openExtensionHost('alpha', files());
    const { session: _host, ...hostRest } = lastOptions().webPreferences;
    expect(hostRest).toEqual(engineRest);
    engine.end();
    host.end();
  });

  it('keeps WebRTC off UDP before the page loads, and hands the page its port on the host channel', async () => {
    const load = waitingLoad();
    const opening = openExtensionHost('alpha', files());
    const contents = lastContents();
    expect(contents.setWebRTCIPHandlingPolicy).toHaveBeenCalledWith('disable_non_proxied_udp');
    expect(contents.setWebRTCIPHandlingPolicy.mock.invocationCallOrder[0]).toBeLessThan(
      contents.loadURL.mock.invocationCallOrder[0] ?? 0,
    );
    expect(contents.postMessage).not.toHaveBeenCalled();
    load.done();
    const link = await opening;
    expect(HOST_PORT_CHANNEL).toBe('engine:port');
    expect(contents.postMessage).toHaveBeenCalledWith(HOST_PORT_CHANNEL, null, [expect.anything()]);
    expect(contents.setBackgroundThrottling).toHaveBeenCalledWith(false);
    link.end();
  });

  it('is counted among the hosts alone, from the moment it is made until its link ends', async () => {
    const before = heldExtensionViews();
    const engines = heldEngineViews();
    const readers = heldReaderViews();
    const load = waitingLoad();
    const opening = openExtensionHost('alpha', files());
    expect(heldExtensionViews()).toBe(before + 1);
    load.done();
    const link = await opening;
    expect(heldExtensionViews()).toBe(before + 1);
    expect(heldEngineViews()).toBe(engines);
    expect(heldReaderViews()).toBe(readers);
    const other = await openExtensionHost('beta', files());
    expect(heldExtensionViews()).toBe(before + 2);
    link.end();
    expect(heldExtensionViews()).toBe(before + 1);
    other.end();
    expect(heldExtensionViews()).toBe(before);
  });

  for (const [name, fire] of [
    [
      'its process is gone',
      (contents: ReturnType<typeof fakeContents>) => contents.emit('render-process-gone'),
    ],
    [
      'its contents are destroyed',
      (contents: ReturnType<typeof fakeContents>) => contents.emit('destroyed'),
    ],
  ] as const) {
    it(`is let go, with its set, when ${name}`, async () => {
      const before = heldExtensionViews();
      const set = files();
      const link = await openExtensionHost('alpha', set);
      expect(filesNow()).toBe(set.files);
      fire(lastContents());
      await link.gone;
      await settle();
      expect(heldExtensionViews()).toBe(before);
      expect(servedNow()).toBeNull();
    });
  }

  it('serves its set from before the page loads until its link ends', async () => {
    const set = files();
    const load = waitingLoad();
    const opening = openExtensionHost('alpha', set);
    load.done();
    const link = await opening;
    expect(load.seen()?.files).toBe(set.files);
    expect(filesNow()).toBe(set.files);
    link.end();
    expect(servedNow()).toBeNull();
  });

  it("leaves a newer host's set alone when the older one ends", async () => {
    const older = files();
    const newer = files();
    const first = await openExtensionHost('alpha', older);
    const second = await openExtensionHost('alpha', newer);
    expect(filesNow()).toBe(newer.files);
    first.end();
    await first.gone;
    await settle();
    expect(filesNow()).toBe(newer.files);
    second.end();
    expect(servedNow()).toBeNull();
  });

  it("leaves a newer host's set alone when the older one ends, though both were given the same files", async () => {
    const same = files();
    const first = await openExtensionHost('alpha', same);
    const second = await openExtensionHost('alpha', same);
    first.end();
    await first.gone;
    await settle();
    expect(filesNow()).toBe(same.files);
    expect(servedNow()?.background).toBe('background.js');
    second.end();
    expect(servedNow()).toBeNull();
  });

  it('rejects when its page does not load, lets the view go and takes its set away', async () => {
    const before = heldExtensionViews();
    let seen: ServedFiles | null = null;
    electron.load = () => {
      seen = servedNow();
      return Promise.reject(new Error('no page'));
    };
    const set = files();
    await expect(openExtensionHost('alpha', set)).rejects.toThrow('no page');
    expect((seen as ServedFiles | null)?.files).toBe(set.files);
    expect(heldExtensionViews()).toBe(before);
    expect(lastContents().close).toHaveBeenCalled();
    expect(servedNow()).toBeNull();
  });

  it('rejects an id that is not an extension’s, and holds nothing for it', async () => {
    const before = heldExtensionViews();
    const views = electron.views.length;
    const asked = sessions.extensions.length;
    await expect(openExtensionHost('../alpha', files())).rejects.toThrow();
    expect(heldExtensionViews()).toBe(before);
    expect(electron.views.length).toBe(views);
    // Refused before anything: no session was asked for, so nothing could serve a set under that id.
    expect(sessions.extensions.length).toBe(asked);
  });

  it('passes what main posts to its port, and what the port hears, with the number of ports, which it closes', async () => {
    const link = await openExtensionHost('alpha', files());
    const port = electron.ports.at(-1);
    link.post({ type: 'event', e: 1, name: 'commands.command', data: { id: 'x' } });
    expect(port?.postMessage).toHaveBeenCalledWith({
      type: 'event',
      e: 1,
      name: 'commands.command',
      data: { id: 'x' },
    });
    const heard = vi.fn();
    link.listen(heard);
    const sent = fakePort();
    port?.emit('message', { data: { type: 'ready' }, ports: [sent] });
    expect(heard).toHaveBeenCalledWith({ type: 'ready' }, 1);
    expect(sent.close).toHaveBeenCalled();
    link.end();
    expect(port?.close).toHaveBeenCalled();
    expect(lastContents().close).toHaveBeenCalled();
  });
});
