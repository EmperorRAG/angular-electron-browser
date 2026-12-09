/**
 * The port's way from main to the page: the engine view's preload takes it and posts it to its window, and the
 * page takes it from there. Both files run here against a stand-in window and a stand-in `ipcRenderer`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ENGINE_PORT_CHANNEL } from './engine-protocol';

const ipc = vi.hoisted(() => ({
  on: vi.fn<(channel: string, listener: (event: { ports: unknown[] }) => void) => void>(),
  once: vi.fn(),
}));
vi.mock('electron', () => ({ ipcRenderer: ipc }));

type Listener = (event: { source: unknown; data: unknown; ports: readonly unknown[] }) => void;

function fakeWindow() {
  const listeners = new Set<Listener>();
  const win = {
    location: { origin: 'oriel://engines' },
    posted: [] as { data: unknown; origin: string; ports: readonly unknown[] }[],
    postMessage: (data: unknown, origin: string, ports: readonly unknown[]) => {
      win.posted.push({ data, origin, ports });
      win.dispatch({ source: win, data, ports });
    },
    dispatch: (event: Parameters<Listener>[0]) => {
      for (const listener of [...listeners]) {
        listener(event);
      }
    },
    addEventListener: (_type: string, listener: Listener) => listeners.add(listener),
    removeEventListener: (_type: string, listener: Listener) => listeners.delete(listener),
  };
  return win;
}

function fakePort() {
  return {
    onmessage: null as ((event: { data: unknown }) => void) | null,
    postMessage: vi.fn(),
  };
}

let win: ReturnType<typeof fakeWindow>;
let root: { dataset: Record<string, string> };

beforeEach(() => {
  vi.resetModules();
  ipc.on.mockReset();
  ipc.once.mockReset();
  win = fakeWindow();
  root = { dataset: {} };
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', { documentElement: root });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Loads the preload, then the page, as the view does, and returns what main's port reaches. */
async function load(): Promise<(event: { ports: unknown[] }) => void> {
  await import('../preload/engine-preload');
  await import('./engine-page');
  expect(ipc.on).toHaveBeenCalledTimes(1);
  const [, listener] = ipc.on.mock.calls[0] ?? [];
  if (listener === undefined) {
    throw new Error('no listener');
  }
  return listener;
}

describe('the engine view’s port', () => {
  it('is taken by the preload on the channel the protocol names, the same text twice', async () => {
    await load();
    expect(ENGINE_PORT_CHANNEL).toBe('engine:port');
    expect(ipc.on.mock.calls[0]?.[0]).toBe(ENGINE_PORT_CHANNEL);
    expect(ipc.once).not.toHaveBeenCalled();
  });

  it('goes from main through the preload to the page, which answers on it', async () => {
    const fromMain = await load();
    expect(root.dataset['state']).toBe('starting');
    const port = fakePort();
    fromMain({ ports: [port] });
    expect(win.posted).toEqual([{ data: ENGINE_PORT_CHANNEL, origin: '*', ports: [port] }]);
    expect(port.onmessage).toBeTypeOf('function');
    port.onmessage?.({ data: { type: 'start', wasm: null } });
    await vi.waitFor(() => expect(port.postMessage).toHaveBeenCalledWith({ type: 'ready' }));
    expect(root.dataset['state']).toBe('ready');
  });

  it('is taken once: the first port of the first message from the window itself with that text', async () => {
    await load();
    const first = fakePort();
    const second = fakePort();
    win.dispatch({ source: {}, data: ENGINE_PORT_CHANNEL, ports: [second] });
    win.dispatch({ source: null, data: ENGINE_PORT_CHANNEL, ports: [second] });
    win.dispatch({ source: win, data: 'other', ports: [second] });
    win.dispatch({ source: win, data: { channel: ENGINE_PORT_CHANNEL }, ports: [second] });
    expect(second.onmessage).toBeNull();
    win.dispatch({ source: win, data: ENGINE_PORT_CHANNEL, ports: [first, second] });
    win.dispatch({ source: win, data: ENGINE_PORT_CHANNEL, ports: [second] });
    expect(first.onmessage).toBeTypeOf('function');
    expect(second.onmessage).toBeNull();
  });

  it('works on nothing the guard refuses, and answers it only as the kind it claims', async () => {
    const fromMain = await load();
    const port = fakePort();
    fromMain({ ports: [port] });
    port.onmessage?.({ data: '{"type":"start","wasm":null}' });
    port.onmessage?.({ data: { type: 'drop' } });
    port.onmessage?.({ data: { type: 'start', wasm: 'not bytes' } });
    await vi.waitFor(() =>
      expect(port.postMessage).toHaveBeenCalledWith({
        type: 'failed',
        what: 'start',
        id: null,
        pair: null,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(port.postMessage).toHaveBeenCalledTimes(1);
    expect(root.dataset['state']).toBe('failed');
  });
});
