import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Electron's parts, as far as `openEngineView` uses them: a view with its contents, and a channel of two
 * ports. Each records its listeners, so a test can fire what Electron would.
 */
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
  const contents = {
    ...events,
    loadURL: vi.fn(load),
    setWindowOpenHandler: vi.fn(),
    setBackgroundThrottling: vi.fn(),
    setWebRTCIPHandlingPolicy: vi.fn(),
    postMessage: vi.fn(),
    isDestroyed: () => destroyed,
    // Electron destroys the contents a little after `close()`, not in the call.
    close: vi.fn(() => {
      setImmediate(() => {
        destroyed = true;
        events.emit('destroyed');
      });
    }),
  };
  return contents;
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

/** The two sessions, told apart by what they are. */
const sessions = vi.hoisted(() => ({ engine: { kind: 'engine' }, reader: { kind: 'reader' } }));
vi.mock('../sessions/sessions', () => ({
  createEngineSession: () => sessions.engine,
  createReaderSession: () => sessions.reader,
}));

const { WebContentsView } = await import('electron');
const { heldEngineViews, heldReaderViews, openEngineView, openHiddenView, openReaderView } =
  await import('./engine-view');
const { ENGINE_PRELOAD_PATH } = await import('../paths');

/** The contents of the view opened last. */
const lastContents = (): ReturnType<typeof fakeContents> => {
  const view = electron.views.at(-1);
  if (view === undefined) {
    throw new Error('No view was made.');
  }
  return view.webContents;
};

/** Lets the promises of `gone` run. */
const settle = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

for (const [name, open, held, other] of [
  ['openEngineView', openEngineView, heldEngineViews, heldReaderViews],
  ['openReaderView', openReaderView, heldReaderViews, heldEngineViews],
] as const) {
  describe(`${name} holds its view`, () => {
    beforeEach(() => {
      electron.load = () => Promise.resolve();
    });

    it('from the moment it is made, while its page loads', async () => {
      const before = held();
      let loaded = (): void => undefined;
      electron.load = () =>
        new Promise<void>((resolve) => {
          loaded = resolve;
        });
      const opening = open();
      expect(held()).toBe(before + 1);
      loaded();
      const link = await opening;
      expect(held()).toBe(before + 1);
      link.end();
      expect(held()).toBe(before);
    });

    it('until its link ends, and no longer', async () => {
      const before = held();
      const first = await open();
      const second = await open();
      expect(held()).toBe(before + 2);
      first.end();
      expect(held()).toBe(before + 1);
      first.end();
      expect(held()).toBe(before + 1);
      second.end();
      expect(held()).toBe(before);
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
      it(`until ${name}, and no longer`, async () => {
        const before = held();
        const link = await open();
        expect(held()).toBe(before + 1);
        fire(lastContents());
        await link.gone;
        await settle();
        expect(held()).toBe(before);
      });
    }

    it("until main's end of its port is closed, and no longer", async () => {
      const before = held();
      const link = await open();
      expect(held()).toBe(before + 1);
      electron.ports.at(-1)?.emit('close');
      await link.gone;
      await settle();
      expect(held()).toBe(before);
    });

    it('and lets it go when its page does not load', async () => {
      const before = held();
      electron.load = () => Promise.reject(new Error('no page'));
      await expect(open()).rejects.toThrow('no page');
      expect(held()).toBe(before);
      expect(lastContents().close).toHaveBeenCalled();
    });

    it('and counts it apart from the views of the other kind', async () => {
      const before = held();
      const others = other();
      const link = await open();
      expect(held()).toBe(before + 1);
      expect(other()).toBe(others);
      link.end();
      expect(held()).toBe(before);
    });
  });
}

describe('the two kinds of view', () => {
  beforeEach(() => {
    electron.load = () => Promise.resolve();
  });

  /** The options the view opened last was made with. */
  const lastOptions = (): { webPreferences: Record<string, unknown> } => {
    const calls = vi.mocked(WebContentsView).mock.calls;
    const options = calls.at(-1)?.[0];
    if (options?.webPreferences === undefined) {
      throw new Error('No view was made.');
    }
    return options as { webPreferences: Record<string, unknown> };
  };

  it('load each its own page, in its own session, with the same preload and the same locks', async () => {
    const engine = await openEngineView();
    const engineOptions = lastOptions();
    expect(lastContents().loadURL).toHaveBeenCalledWith('oriel://engines/engine.html');
    expect(engineOptions.webPreferences['session']).toBe(sessions.engine);
    const reader = await openReaderView();
    const readerOptions = lastOptions();
    expect(lastContents().loadURL).toHaveBeenCalledWith('oriel://reader/reader.html');
    expect(readerOptions.webPreferences['session']).toBe(sessions.reader);
    const { session: _engineSession, ...engineRest } = engineOptions.webPreferences;
    const { session: _readerSession, ...readerRest } = readerOptions.webPreferences;
    expect(readerRest).toEqual(engineRest);
    expect(readerRest).toMatchObject({
      preload: ENGINE_PRELOAD_PATH,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webviewTag: false,
      webSecurity: true,
    });
    engine.end();
    reader.end();
  });

  it('let WebRTC gather nothing over UDP, set before the page loads, in both kinds', async () => {
    for (const open of [openEngineView, openReaderView]) {
      let loaded = (): void => undefined;
      electron.load = () =>
        new Promise<void>((resolve) => {
          loaded = resolve;
        });
      const opening = open();
      const contents = lastContents();
      expect(contents.setWebRTCIPHandlingPolicy).toHaveBeenCalledWith('disable_non_proxied_udp');
      expect(contents.setWebRTCIPHandlingPolicy.mock.invocationCallOrder[0]).toBeLessThan(
        contents.loadURL.mock.invocationCallOrder[0] ?? 0,
      );
      loaded();
      (await opening).end();
    }
  });

  it('go nowhere: every navigation, redirect, webview and new window of the reader is refused', async () => {
    const reader = await openReaderView();
    const contents = lastContents();
    for (const event of [
      'will-navigate',
      'will-frame-navigate',
      'will-redirect',
      'will-attach-webview',
    ]) {
      const prevented = { preventDefault: vi.fn() };
      contents.emit(event, prevented);
      expect(prevented.preventDefault, event).toHaveBeenCalled();
    }
    const opener = contents.setWindowOpenHandler.mock.calls[0]?.[0] as () => unknown;
    expect(opener()).toEqual({ action: 'deny' });
    reader.end();
  });

  it("turn throttling off after the load, then hand the page its port on the engine's channel", async () => {
    let loaded = (): void => undefined;
    electron.load = () =>
      new Promise<void>((resolve) => {
        loaded = resolve;
      });
    const opening = openReaderView();
    const contents = lastContents();
    expect(contents.setBackgroundThrottling).not.toHaveBeenCalled();
    expect(contents.postMessage).not.toHaveBeenCalled();
    loaded();
    const reader = await opening;
    expect(contents.setBackgroundThrottling).toHaveBeenCalledWith(false);
    expect(contents.postMessage).toHaveBeenCalledWith('engine:port', null, [expect.anything()]);
    reader.end();
  });

  it("pass what is posted to main's end of the port, and what the port hears to the listener, once", async () => {
    const reader = await openReaderView();
    const port = electron.ports.at(-1);
    reader.post({ type: 'drop', from: 'ja' });
    expect(port?.postMessage).toHaveBeenCalledWith({ type: 'drop', from: 'ja' });
    const heard = vi.fn();
    reader.listen(heard);
    reader.listen(vi.fn());
    expect(port?.start).toHaveBeenCalledTimes(1);
    port?.emit('message', { data: { type: 'ready' }, ports: [] });
    expect(heard).toHaveBeenCalledWith({ type: 'ready' }, 0);
    reader.end();
    expect(port?.close).toHaveBeenCalled();
    expect(lastContents().close).toHaveBeenCalled();
  });
});

describe('listen', () => {
  it("hands on each message's data with the number of ports it carried, and closes every one of them", async () => {
    const engine = await openEngineView();
    const port = electron.ports.at(-1);
    const heard = vi.fn();
    engine.listen(heard);
    const sent = [fakePort(), fakePort()];
    port?.emit('message', { data: { type: 'ready' }, ports: sent });
    expect(heard).toHaveBeenCalledWith({ type: 'ready' }, 2);
    for (const one of sent) {
      expect(one.close).toHaveBeenCalledTimes(1);
    }
    expect(vi.mocked(sent[0]?.close).mock.invocationCallOrder[0]).toBeLessThan(
      heard.mock.invocationCallOrder[0] ?? 0,
    );
    port?.emit('message', { data: 'plain', ports: [] });
    expect(heard).toHaveBeenLastCalledWith('plain', 0);
    engine.end();
  });
});

describe('openHiddenView', () => {
  beforeEach(() => {
    electron.load = () => Promise.resolve();
  });

  it('makes a view of any kind: its session, its page, and its own count of held views', async () => {
    const own = { kind: 'own' };
    const held = new Set<never>();
    const engines = heldEngineViews();
    const readers = heldReaderViews();
    const link = await openHiddenView<{ type: 'x' }>({
      session: () => own as never,
      url: 'oriel://ext-host/host.html',
      held,
    });
    const options = vi.mocked(WebContentsView).mock.calls.at(-1)?.[0];
    expect(options?.webPreferences?.session).toBe(own);
    expect(options?.webPreferences?.preload).toBe(ENGINE_PRELOAD_PATH);
    const contents = lastContents();
    expect(contents.loadURL).toHaveBeenCalledWith('oriel://ext-host/host.html');
    expect(contents.setWebRTCIPHandlingPolicy.mock.invocationCallOrder[0]).toBeLessThan(
      contents.loadURL.mock.invocationCallOrder[0] ?? 0,
    );
    expect(held.size).toBe(1);
    expect(heldEngineViews()).toBe(engines);
    expect(heldReaderViews()).toBe(readers);
    link.end();
    expect(held.size).toBe(0);
  });
});
