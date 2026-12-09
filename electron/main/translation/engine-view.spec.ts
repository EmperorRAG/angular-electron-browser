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

vi.mock('../sessions/sessions', () => ({ createEngineSession: () => ({}) }));

const { heldEngineViews, openEngineView } = await import('./engine-view');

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

describe('openEngineView holds its view', () => {
  beforeEach(() => {
    electron.load = () => Promise.resolve();
  });

  it('from the moment it is made, while its page loads', async () => {
    const before = heldEngineViews();
    let loaded = (): void => undefined;
    electron.load = () =>
      new Promise<void>((resolve) => {
        loaded = resolve;
      });
    const opening = openEngineView();
    expect(heldEngineViews()).toBe(before + 1);
    loaded();
    const link = await opening;
    expect(heldEngineViews()).toBe(before + 1);
    link.end();
    expect(heldEngineViews()).toBe(before);
  });

  it('until its link ends, and no longer', async () => {
    const before = heldEngineViews();
    const first = await openEngineView();
    const second = await openEngineView();
    expect(heldEngineViews()).toBe(before + 2);
    first.end();
    expect(heldEngineViews()).toBe(before + 1);
    first.end();
    expect(heldEngineViews()).toBe(before + 1);
    second.end();
    expect(heldEngineViews()).toBe(before);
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
      const before = heldEngineViews();
      const link = await openEngineView();
      expect(heldEngineViews()).toBe(before + 1);
      fire(lastContents());
      await link.gone;
      await settle();
      expect(heldEngineViews()).toBe(before);
    });
  }

  it("until main's end of its port is closed, and no longer", async () => {
    const before = heldEngineViews();
    const link = await openEngineView();
    expect(heldEngineViews()).toBe(before + 1);
    electron.ports.at(-1)?.emit('close');
    await link.gone;
    await settle();
    expect(heldEngineViews()).toBe(before);
  });

  it('and lets it go when its page does not load', async () => {
    const before = heldEngineViews();
    electron.load = () => Promise.reject(new Error('no page'));
    await expect(openEngineView()).rejects.toThrow('no page');
    expect(heldEngineViews()).toBe(before);
    expect(lastContents().close).toHaveBeenCalled();
  });
});
