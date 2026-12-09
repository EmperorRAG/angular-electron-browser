/**
 * The port's way from main to the page: the engine view's preload takes it and posts it to its window, and the
 * page takes it from there. Both files run here against a stand-in window and a stand-in `ipcRenderer`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ipc = vi.hoisted(() => ({
  once: vi.fn<(channel: string, listener: (event: { ports: unknown[] }) => void) => void>(),
  on: vi.fn(),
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
  const [channel, listener] = ipc.once.mock.calls[0] ?? [];
  expect(channel).toBe('engine:port');
  expect(ipc.on).not.toHaveBeenCalled();
  if (listener === undefined) {
    throw new Error('no listener');
  }
  return listener;
}

describe('the engine view’s port', () => {
  it('goes from main through the preload to the page, which answers on it', async () => {
    const fromMain = await load();
    expect(root.dataset['state']).toBe('starting');
    const port = fakePort();
    fromMain({ ports: [port] });
    expect(win.posted).toEqual([
      { data: 'oriel-engine-port', origin: 'oriel://engines', ports: [port] },
    ]);
    expect(port.onmessage).toBeTypeOf('function');
    port.onmessage?.({ data: { type: 'start', wasm: null } });
    await vi.waitFor(() => expect(port.postMessage).toHaveBeenCalledWith({ type: 'ready' }));
    expect(root.dataset['state']).toBe('ready');
  });

  it('is taken once, from the window itself, with that message and one port only', async () => {
    await load();
    const first = fakePort();
    const second = fakePort();
    win.dispatch({ source: {}, data: 'oriel-engine-port', ports: [first] });
    win.dispatch({ source: win, data: 'other', ports: [first] });
    win.dispatch({ source: win, data: 'oriel-engine-port', ports: [first, second] });
    win.dispatch({ source: win, data: 'oriel-engine-port', ports: [] });
    expect(first.onmessage).toBeNull();
    win.dispatch({ source: win, data: 'oriel-engine-port', ports: [first] });
    win.dispatch({ source: win, data: 'oriel-engine-port', ports: [second] });
    expect(first.onmessage).toBeTypeOf('function');
    expect(second.onmessage).toBeNull();
  });

  it('carries only what the guard takes: anything else is dropped unanswered', async () => {
    const fromMain = await load();
    const port = fakePort();
    fromMain({ ports: [port] });
    port.onmessage?.({ data: { type: 'start', wasm: 'not bytes' } });
    port.onmessage?.({ data: '{"type":"start","wasm":null}' });
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(port.postMessage).not.toHaveBeenCalled();
    expect(root.dataset['state']).toBe('starting');
  });
});
