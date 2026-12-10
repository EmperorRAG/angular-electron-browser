// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import {
  HOST_LIMITS,
  HOST_PORT_CHANNEL,
  isToHost as realIsToHost,
  type FromHost,
  type ToHost,
} from './ext-protocol';
import {
  createHostRelay,
  takePort,
  type HostState,
  type HostWorker,
  type PortWindow,
  type WindowMessage,
  type WorkerListeners,
} from './host-page';

const record = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null;

/** The spec's own guards: the lead commit's answer false until P3 writes them. */
function isToHost(value: unknown): value is ToHost {
  if (!record(value)) {
    return false;
  }
  if (value['type'] === 'start') {
    return record(value['extension']) && typeof value['extension']['id'] === 'string';
  }
  return value['type'] === 'result' && typeof value['n'] === 'number';
}

function isFromHost(value: unknown): value is FromHost {
  if (!record(value)) {
    return false;
  }
  switch (value['type']) {
    case 'ready':
      return Object.keys(value).length === 1;
    case 'call':
      return (
        typeof value['n'] === 'number' &&
        typeof value['api'] === 'string' &&
        typeof value['op'] === 'string' &&
        'args' in value
      );
    case 'done':
      return typeof value['e'] === 'number';
    case 'failed':
      return ['script', 'shape', 'size', 'ports', 'rate'].includes(String(value['what']));
    default:
      return false;
  }
}

/** Counts `JSON.stringify(data).length`; past 1,000 units a message is too large for the spec. */
const measure = vi.fn((value: unknown): number | null => {
  const text = JSON.stringify(value);
  return text === undefined || text.length > 1_000 ? null : text.length;
});

interface FakeWorker extends HostWorker {
  readonly id: string;
  readonly posted: unknown[];
  readonly terminate: ReturnType<typeof vi.fn<() => void>>;
  on: WorkerListeners | null;
}

function setUp(guard: (value: unknown) => value is ToHost = isToHost) {
  const toMain: FromHost[] = [];
  const workers: FakeWorker[] = [];
  const states: HostState[] = [];
  let clock = 0;
  const relay = createHostRelay({
    post: (message) => toMain.push(message),
    makeWorker: (id) => {
      const worker: FakeWorker = {
        id,
        posted: [],
        on: null,
        postMessage: (data) => worker.posted.push(data),
        terminate: vi.fn<() => void>(),
        listen: (on) => {
          worker.on = on;
        },
      };
      workers.push(worker);
      return worker;
    },
    isToHost: guard,
    isFromHost,
    measure,
    now: () => clock,
    mark: (state) => states.push(state),
  });
  const worker = (): FakeWorker => {
    const found = workers[0];
    if (found === undefined || found.on === null) {
      throw new Error('no worker');
    }
    return found;
  };
  return {
    relay,
    toMain,
    workers,
    states,
    worker,
    /** A message from the worker. */
    say: (data: unknown, ports = 0) => worker().on?.message(data, ports),
    tick: (ms: number) => {
      clock += ms;
    },
  };
}

const START: ToHost = {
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
const RESULT: ToHost = { type: 'result', n: 1, ok: true, value: 'yes' };
const CALL: FromHost = { type: 'call', n: 1, api: 'action', op: 'setView', args: {} };

function started() {
  const host = setUp();
  host.relay.fromMain(START);
  return host;
}

describe('the port', () => {
  function fakeWindow() {
    const listeners = new Set<(event: WindowMessage) => void>();
    const win: PortWindow & { dispatch(event: WindowMessage): void; count(): number } = {
      addEventListener: (_type, listener) => listeners.add(listener),
      removeEventListener: (_type, listener) => listeners.delete(listener),
      dispatch: (event) => {
        for (const listener of [...listeners]) {
          listener(event);
        }
      },
      count: () => listeners.size,
    };
    return win;
  }

  it('is the first port of the first message from the window itself whose data is the channel’s name', () => {
    const win = fakeWindow();
    const taken: unknown[] = [];
    takePort(win, (port) => taken.push(port));
    const first = { name: 'first' };
    const second = { name: 'second' };
    win.dispatch({ source: {}, data: HOST_PORT_CHANNEL, ports: [second] });
    win.dispatch({ source: null, data: HOST_PORT_CHANNEL, ports: [second] });
    win.dispatch({ source: win, data: 'engine:port ', ports: [second] });
    win.dispatch({ source: win, data: { channel: HOST_PORT_CHANNEL }, ports: [second] });
    win.dispatch({ source: win, data: HOST_PORT_CHANNEL, ports: [] });
    expect(taken).toEqual([]);
    win.dispatch({ source: win, data: HOST_PORT_CHANNEL, ports: [first, second] });
    win.dispatch({ source: win, data: HOST_PORT_CHANNEL, ports: [second] });
    expect(taken).toEqual([first]);
    expect(win.count()).toBe(0);
  });

  it('is the text the engine’s preload posts', () => {
    expect(HOST_PORT_CHANNEL).toBe('engine:port');
  });
});

describe('from main', () => {
  it('relays nothing before `start`', () => {
    const host = setUp();
    host.relay.fromMain(RESULT);
    host.relay.fromMain({ type: 'event', e: 1, name: 'commands.command', data: { id: 'x' } });
    expect(host.workers).toEqual([]);
    expect(host.toMain).toEqual([]);
    expect(host.states).toEqual([]);
  });

  it('makes one worker at `start`, named after the extension, and forwards the `start` to it', () => {
    const host = started();
    expect(host.workers.map((worker) => worker.id)).toEqual(['sample']);
    expect(host.worker().posted).toEqual([START]);
    expect(host.states).toEqual(['running']);
    host.relay.fromMain(START);
    expect(host.workers).toHaveLength(1);
    expect(host.worker().posted).toEqual([START]);
  });

  it('forwards what passes the guard, and drops what fails it', () => {
    const host = started();
    host.relay.fromMain(RESULT);
    host.relay.fromMain({ type: 'result' });
    host.relay.fromMain('{"type":"result","n":1}');
    host.relay.fromMain(null);
    expect(host.worker().posted).toEqual([START, RESULT]);
    expect(host.toMain).toEqual([]);
  });

  it('forwards a failed result with its detail unchanged, under the real guard', () => {
    const host = setUp(realIsToHost);
    host.relay.fromMain(START);
    const detailed: ToHost = {
      type: 'result',
      n: 1,
      ok: false,
      error: 'permission',
      detail: 'site-asked',
    };
    host.relay.fromMain(detailed);
    host.relay.fromMain({ ...detailed, n: 2, detail: () => 'site-asked' });
    expect(host.worker().posted).toEqual([START, detailed]);
  });

  it('drops a `start` that fails the guard, and makes no worker for it', () => {
    const host = setUp();
    host.relay.fromMain({ type: 'start', extension: { id: 7 } });
    expect(host.workers).toEqual([]);
  });
});

describe('from the worker', () => {
  it('relays a message that passes as a copy of its data, with nothing else', () => {
    const host = started();
    host.say(CALL);
    host.say({ type: 'ready' });
    host.say({ type: 'done', e: 3 });
    expect(host.toMain).toEqual([CALL, { type: 'ready' }, { type: 'done', e: 3 }]);
    expect(measure).toHaveBeenCalledWith(CALL, HOST_LIMITS.message);
  });

  it('ends at a message that carries a port, and relays nothing after it, either way', () => {
    const host = started();
    host.say(CALL, 1);
    expect(host.toMain).toEqual([{ type: 'failed', what: 'ports' }]);
    expect(host.worker().terminate).toHaveBeenCalledTimes(1);
    host.say(CALL);
    host.relay.fromMain(RESULT);
    expect(host.toMain).toEqual([{ type: 'failed', what: 'ports' }]);
    expect(host.worker().posted).toEqual([START]);
    expect(host.states).toEqual(['running', 'failed']);
  });

  it('ends at the 401st message at once: the bucket holds 400', () => {
    const host = started();
    for (let i = 0; i < HOST_LIMITS.burst; i += 1) {
      host.say(CALL);
    }
    expect(host.toMain).toHaveLength(400);
    expect(host.toMain.some((message) => message.type === 'failed')).toBe(false);
    host.say(CALL);
    expect(host.toMain.at(-1)).toEqual({ type: 'failed', what: 'rate' });
    expect(host.toMain).toHaveLength(401);
  });

  it('lets 200 messages a second through for three seconds', () => {
    const host = started();
    for (let second = 0; second < 3; second += 1) {
      for (let i = 0; i < HOST_LIMITS.perSecond; i += 1) {
        host.say(CALL);
        host.tick(1000 / HOST_LIMITS.perSecond);
      }
    }
    expect(host.toMain).toHaveLength(600);
    expect(host.toMain.every((message) => message.type === 'call')).toBe(true);
  });

  it('refills the bucket over time, never past 400', () => {
    const host = started();
    for (let i = 0; i < HOST_LIMITS.burst; i += 1) {
      host.say(CALL);
    }
    host.tick(60_000);
    for (let i = 0; i < HOST_LIMITS.burst; i += 1) {
      host.say(CALL);
    }
    expect(host.toMain.filter((message) => message.type === 'failed')).toEqual([]);
    host.say(CALL);
    expect(host.toMain.at(-1)).toEqual({ type: 'failed', what: 'rate' });
  });

  it('ends at a shape the guard refuses', () => {
    const host = started();
    host.say({ type: 'call', n: 1 });
    expect(host.toMain).toEqual([{ type: 'failed', what: 'shape' }]);
    expect(host.worker().terminate).toHaveBeenCalledTimes(1);
  });

  it('takes a `failed` from the worker only when it says its script threw', () => {
    for (const what of ['size', 'shape', 'ports', 'rate']) {
      const host = started();
      host.say({ type: 'failed', what });
      expect(host.toMain, what).toEqual([{ type: 'failed', what: 'shape' }]);
    }
    const host = started();
    host.say({ type: 'failed', what: 'script' });
    expect(host.toMain).toEqual([{ type: 'failed', what: 'script' }]);
    expect(host.worker().terminate).toHaveBeenCalledTimes(1);
    expect(host.states).toEqual(['running', 'failed']);
    host.say(CALL);
    host.worker().on?.error();
    expect(host.toMain).toEqual([{ type: 'failed', what: 'script' }]);
  });

  it('ends at a message too large', () => {
    const host = started();
    host.say({ ...CALL, args: 'x'.repeat(2_000) });
    expect(host.toMain).toEqual([{ type: 'failed', what: 'size' }]);
  });

  describe('checks in their order: ports, rate, shape, size', () => {
    /** A worker that has spent the bucket on good messages, with no time passed. */
    function emptied() {
      const host = started();
      for (let i = 0; i < HOST_LIMITS.burst; i += 1) {
        host.say(CALL);
      }
      expect(host.toMain).toHaveLength(HOST_LIMITS.burst);
      return host;
    }

    it('names `ports` for a message with a port while the bucket is empty', () => {
      const host = emptied();
      host.say({ type: 'nonsense', text: 'x'.repeat(2_000) }, 1);
      expect(host.toMain.at(-1)).toEqual({ type: 'failed', what: 'ports' });
      expect(host.toMain).toHaveLength(HOST_LIMITS.burst + 1);
    });

    it('names `rate` for a bad shape while the bucket is empty', () => {
      const host = emptied();
      host.say({ type: 'nonsense', text: 'x'.repeat(2_000) });
      expect(host.toMain.at(-1)).toEqual({ type: 'failed', what: 'rate' });
      expect(host.toMain).toHaveLength(HOST_LIMITS.burst + 1);
    });

    it('names `shape` for a bad shape that is also too large', () => {
      const host = started();
      host.say({ type: 'nonsense', text: 'x'.repeat(2_000) });
      expect(host.toMain).toEqual([{ type: 'failed', what: 'shape' }]);
    });
  });

  it('ends at a message it cannot read, and at the worker’s own error', () => {
    const unread = started();
    unread.worker().on?.messageerror();
    expect(unread.toMain).toEqual([{ type: 'failed', what: 'shape' }]);
    const thrown = started();
    thrown.worker().on?.error();
    expect(thrown.toMain).toEqual([{ type: 'failed', what: 'script' }]);
    expect(thrown.worker().terminate).toHaveBeenCalledTimes(1);
  });

  it('says `failed` once, whatever follows', () => {
    const host = started();
    host.say(CALL, 2);
    host.say({ type: 'nonsense' });
    host.worker().on?.messageerror();
    host.worker().on?.error();
    for (let i = 0; i < 500; i += 1) {
      host.say(CALL);
    }
    expect(host.toMain).toEqual([{ type: 'failed', what: 'ports' }]);
    expect(host.worker().terminate).toHaveBeenCalledTimes(1);
    expect(host.states).toEqual(['running', 'failed']);
  });
});

describe('the page', () => {
  it('runs one script, host.js, and starts in the state `starting`', async () => {
    const { readFileSync } = await import('node:fs');
    const html = readFileSync('electron/extension-host/host.html', 'utf8');
    expect(html.match(/<script\b[^>]*>/g)).toEqual(['<script src="host.js">']);
    expect(html).toMatch(/<html lang="en" data-state="starting">/);
    expect(html).not.toMatch(/<link\b|<style\b|\son\w+=/i);
  });
});
