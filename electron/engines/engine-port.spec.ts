/**
 * The port's way from main to the page: the engine view's preload takes it and posts it to its window, and the
 * page takes it from there. Both files run here against a stand-in window and a stand-in `ipcRenderer`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOST_PORT_CHANNEL } from '../extension-host/ext-protocol';
import { ENGINE_PORT_CHANNEL } from './engine-protocol';

const ipc = vi.hoisted(() => ({
  on: vi.fn<(channel: string, listener: (event: { ports: unknown[] }) => void) => void>(),
  once: vi.fn(),
}));
vi.mock('electron', () => ({ ipcRenderer: ipc }));

// The extension host's page takes the engine's preload. The lead commit's guards answer false until P3 writes
// them: here a `start` and a `result` pass, the worker's `ready` and `call` pass, and plain JSON is measured.
vi.mock('../extension-host/ext-protocol', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../extension-host/ext-protocol')>();
  const record = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;
  return {
    ...actual,
    isToHost: (value: unknown) =>
      record(value) &&
      ((value['type'] === 'start' && record(value['extension'])) || value['type'] === 'result'),
    isFromHost: (value: unknown) =>
      record(value) && (value['type'] === 'ready' || value['type'] === 'call'),
  };
});
vi.mock('../extension-host/json-value', () => ({
  measureJson: (value: unknown) => JSON.stringify(value)?.length ?? null,
}));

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

describe('the extension host’s port', () => {
  interface StandInWorker {
    readonly url: unknown;
    readonly options: unknown;
    readonly posted: { data: unknown; rest: unknown[] }[];
    onmessage: ((event: { data: unknown; ports: readonly unknown[] }) => void) | null;
    onmessageerror: (() => void) | null;
    onerror: ((event: { preventDefault(): void }) => void) | null;
    postMessage(data: unknown, ...rest: unknown[]): void;
    terminate(): void;
  }

  /** A stand-in for `Worker`: the page's one `new` of a browser class. */
  function standInWorkers() {
    const made: StandInWorker[] = [];
    const Worker = vi.fn(function (url: unknown, options: unknown) {
      const worker: StandInWorker = {
        url,
        options,
        posted: [],
        onmessage: null,
        onmessageerror: null,
        onerror: null,
        postMessage: (data, ...rest) => worker.posted.push({ data, rest }),
        terminate: vi.fn(),
      };
      made.push(worker);
      return worker;
    });
    vi.stubGlobal('Worker', Worker);
    return made;
  }

  it('is taken on the same channel as the engine’s, the preload’s text', () => {
    expect(HOST_PORT_CHANNEL).toBe(ENGINE_PORT_CHANNEL);
    expect(HOST_PORT_CHANNEL).toBe('engine:port');
  });

  it('goes from main through the preload to the host’s page, and never on to the worker', async () => {
    const made = standInWorkers();
    await import('../preload/engine-preload');
    await import('../extension-host/host-page');
    expect(root.dataset['state']).toBe('starting');
    const [, fromMain] = ipc.on.mock.calls[0] ?? [];
    const port = fakePort();
    fromMain?.({ ports: [port] });
    expect(win.posted).toEqual([{ data: HOST_PORT_CHANNEL, origin: '*', ports: [port] }]);
    expect(port.onmessage).toBeTypeOf('function');
    // A second port is not taken.
    const other = fakePort();
    fromMain?.({ ports: [other] });
    expect(other.onmessage).toBeNull();

    const start = {
      type: 'start',
      extension: {
        id: 'sample',
        name: 'Sample',
        version: '1.0.0',
        granted: [],
        background: 'background.js',
        commands: [],
      },
    };
    port.onmessage?.({ data: { type: 'event', e: 1, name: 'endpoint.gone', data: {} } });
    expect(made).toEqual([]);
    port.onmessage?.({ data: start });
    port.onmessage?.({ data: { type: 'drop' } });
    port.onmessage?.({ data: { type: 'result', n: 1, ok: true, value: 2 } });
    expect(made).toHaveLength(1);
    const [worker] = made;
    expect(worker?.url).toBe('runtime.js');
    expect(worker?.options).toEqual({ type: 'module', name: 'sample' });
    expect(root.dataset['state']).toBe('running');
    expect(worker?.posted).toEqual([
      { data: start, rest: [] },
      { data: { type: 'result', n: 1, ok: true, value: 2 }, rest: [] },
    ]);

    worker?.onmessage?.({ data: { type: 'ready' }, ports: [] });
    expect(port.postMessage.mock.calls).toEqual([[{ type: 'ready' }]]);
    worker?.onmessage?.({ data: { type: 'ready' }, ports: [other] });
    expect(port.postMessage.mock.calls).toEqual([
      [{ type: 'ready' }],
      [{ type: 'failed', what: 'ports' }],
    ]);
    expect(worker?.terminate).toHaveBeenCalledTimes(1);
    expect(root.dataset['state']).toBe('failed');
    port.onmessage?.({ data: { type: 'result', n: 2, ok: true, value: 3 } });
    expect(worker?.posted).toHaveLength(2);
  });
});
