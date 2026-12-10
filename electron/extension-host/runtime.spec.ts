import { beforeEach, describe, expect, it, vi } from 'vitest';
import { API_TABLE, EVENT_TABLE } from './api-table';
import { HOST_LIMITS, type FromHost, type HostStart } from './ext-protocol';

// The worker's own wiring runs when the module loads: it gets a stand-in `self` of its own.
const booted = vi.hoisted(() => {
  const heard: ((event: { data: unknown }) => void)[] = [];
  const posted: unknown[] = [];
  const stand = {
    location: { href: 'oriel://ext-host/runtime.js' },
    postMessage: (data: unknown) => posted.push(data),
    addEventListener: (_type: string, listener: (event: { data: unknown }) => void) =>
      heard.push(listener),
  };
  (globalThis as Record<string, unknown>)['self'] = stand;
  return { heard, posted };
});

// The lead commit's `measureJson` answers null until P3 writes it: the spec measures plain JSON itself, by P3's
// rules (8 for any value but a string or a key, containers counted as depth from the top, entries of the whole
// value together), so that the runtime is held to the limits the host's page applies.
vi.mock('./json-value', () => ({
  measureJson: (
    value: unknown,
    limits: { units: number; depth: number; entries: number },
  ): number | null => {
    let units = 0;
    let entries = 0;
    const walk = (item: unknown, level: number): boolean => {
      if (item === null || typeof item === 'boolean') {
        units += 8;
      } else if (typeof item === 'number') {
        if (!Number.isFinite(item)) {
          return false;
        }
        units += 8;
      } else if (typeof item === 'string') {
        units += item.length;
      } else if (typeof item !== 'object' || level + 1 > limits.depth) {
        return false;
      } else {
        units += 8;
        const pairs = Object.entries(item);
        entries += pairs.length;
        if (entries > limits.entries) {
          return false;
        }
        for (const [key, inner] of pairs) {
          units += Array.isArray(item) ? 0 : key.length;
          if (!walk(inner, level + 1)) {
            return false;
          }
        }
      }
      return units <= limits.units;
    };
    return walk(value, 0) ? units : null;
  },
}));

const { createRuntime, takeAway } = await import('./runtime');

const EXTENSION: HostStart = {
  id: 'sample',
  name: 'Sample',
  version: '1.2.3',
  granted: ['automation'],
  background: 'background.js',
  commands: ['go'],
};

interface Fixture {
  readonly posted: FromHost[];
  readonly imported: string[];
  readonly self: { location: { href: string }; oriel?: unknown };
  readonly heard: (data: unknown) => void;
  /** Settles the import. */
  readonly load: { resolve: () => void; reject: (error: unknown) => void };
}

type Api = Readonly<
  Record<string, Readonly<Record<string, (args: unknown) => Promise<unknown>>>>
> & {
  readonly extension: HostStart;
  readonly on: (name: string, listener: (data: unknown) => unknown) => void;
};

function setUp(href = 'oriel://ext-host/runtime.js'): Fixture {
  const posted: FromHost[] = [];
  const imported: string[] = [];
  const load = {
    resolve: () => undefined,
    reject: (_error: unknown) => undefined,
  } as Fixture['load'];
  const self: Fixture['self'] = { location: { href } };
  const runtime = createRuntime({
    post: (message) => posted.push(message),
    importModule: (address) => {
      imported.push(address);
      return new Promise<void>((resolve, reject) => {
        load.resolve = resolve;
        load.reject = reject;
      });
    },
    self,
  });
  return { posted, imported, self, heard: (data) => runtime.heard(data), load };
}

function started(extension: HostStart = EXTENSION): Fixture & { oriel: Api } {
  const fixture = setUp();
  fixture.heard({ type: 'start', extension });
  return { ...fixture, oriel: fixture.self.oriel as Api };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  booted.posted.length = 0;
});

describe('oriel', () => {
  it('is defined on self at `start`, and not before', () => {
    const fixture = setUp();
    fixture.heard({ type: 'result', n: 1, ok: true, value: 1 });
    expect(fixture.self.oriel).toBeUndefined();
    fixture.heard({ type: 'start', extension: EXTENSION });
    expect(fixture.self.oriel).toBeDefined();
  });

  it('carries the extension as main started it, frozen', () => {
    const { oriel } = started();
    expect(oriel.extension).toEqual(EXTENSION);
    expect(Object.isFrozen(oriel.extension)).toBe(true);
    expect(Object.isFrozen(oriel.extension.granted)).toBe(true);
  });

  it('has every namespace and operation of the table, and nothing else', () => {
    const { oriel } = started();
    const expected = Object.fromEntries(
      Object.entries(API_TABLE).map(([api, ops]) => [api, Object.keys(ops).sort()]),
    );
    const found = Object.fromEntries(
      Object.keys(oriel)
        .filter((key) => key !== 'extension' && key !== 'on')
        .map((api) => [api, Object.keys(oriel[api] ?? {}).sort()]),
    );
    expect(found).toEqual(expected);
    expect(Object.keys(oriel).sort()).toEqual(
      ['extension', 'on', ...Object.keys(API_TABLE)].sort(),
    );
    for (const [api, ops] of Object.entries(expected)) {
      for (const op of ops) {
        expect(oriel[api]?.[op], `${api}.${op}`).toBeTypeOf('function');
      }
    }
  });

  it('is frozen deep, and cannot be redefined or deleted on self', () => {
    const { oriel, self } = started();
    const target = oriel as unknown as Record<string, Record<string, unknown>>;
    expect(() => {
      (target['action'] as Record<string, unknown>)['setView'] = () => 1;
    }).toThrow(TypeError);
    expect(() => {
      (target['extension'] as Record<string, unknown>)['id'] = 'other';
    }).toThrow(TypeError);
    expect(() => {
      target['storage'] = {};
    }).toThrow(TypeError);
    expect(() => {
      (target['on'] as unknown as Record<string, unknown>)['extra'] = 1;
    }).toThrow(TypeError);
    expect(oriel.extension.id).toBe('sample');
    expect(() => {
      (self as Record<string, unknown>)['oriel'] = {};
    }).toThrow(TypeError);
    expect(() => delete (self as Record<string, unknown>)['oriel']).toThrow(TypeError);
    expect(() => Object.defineProperty(self, 'oriel', { value: {} })).toThrow(TypeError);
    expect(self.oriel).toBe(oriel);
    expect(Object.getOwnPropertyDescriptor(self, 'oriel')).toMatchObject({
      writable: false,
      configurable: false,
      enumerable: true,
    });
  });

  it('takes the first `start` alone', () => {
    const fixture = started();
    const first = fixture.oriel;
    fixture.heard({ type: 'start', extension: { ...EXTENSION, id: 'other' } });
    expect(fixture.self.oriel).toBe(first);
    expect(fixture.imported).toHaveLength(1);
  });
});

describe('calls', () => {
  it('are numbered 1, 2, 3 in the order made, also before `ready`', () => {
    const { oriel, posted } = started();
    void oriel['action']?.['setView']?.({ lines: [], buttons: [], badge: null });
    void oriel['endpoint']?.['send']?.({ client: 'a', data: [1, 'two'] });
    void oriel['endpoint']?.['end']?.({ client: 'a' });
    expect(posted).toEqual([
      {
        type: 'call',
        n: 1,
        api: 'action',
        op: 'setView',
        args: { lines: [], buttons: [], badge: null },
      },
      { type: 'call', n: 2, api: 'endpoint', op: 'send', args: { client: 'a', data: [1, 'two'] } },
      { type: 'call', n: 3, api: 'endpoint', op: 'end', args: { client: 'a' } },
    ]);
  });

  it('settle by their own result, out of order', async () => {
    const { oriel, heard } = started();
    const one = oriel['endpoint']?.['end']?.({ client: 'a' });
    const two = oriel['endpoint']?.['end']?.({ client: 'b' });
    heard({ type: 'result', n: 2, ok: true, value: 'second' });
    heard({ type: 'result', n: 1, ok: true, value: { first: true } });
    await expect(two).resolves.toBe('second');
    await expect(one).resolves.toEqual({ first: true });
  });

  it('reject with an OrielFailure that carries the error', async () => {
    const { oriel, heard } = started();
    const call = oriel['endpoint']?.['send']?.({ client: 'a', data: null });
    heard({ type: 'result', n: 1, ok: false, error: 'permission' });
    const failure: unknown = await call?.catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).toMatchObject({ message: 'permission', error: 'permission' });
    expect((failure as { detail?: unknown }).detail).toBeUndefined();
    expect(failure).not.toHaveProperty('code');
  });

  it('reject with an OrielFailure that carries main’s error and detail, frozen', async () => {
    const { oriel, heard } = started();
    const one = oriel['endpoint']?.['send']?.({ client: 'a', data: null });
    const two = oriel['endpoint']?.['send']?.({ client: 'a', data: null });
    const three = oriel['endpoint']?.['send']?.({ client: 'a', data: null });
    heard({ type: 'result', n: 1, ok: false, error: 'permission', detail: 'site-asked' });
    heard({ type: 'result', n: 2, ok: false, error: 'failed', detail: { code: 'gone', at: [1] } });
    heard({ type: 'result', n: 3, ok: false, error: 'busy', detail: null });
    const first: unknown = await one?.catch((error: unknown) => error);
    expect(first).toBeInstanceOf(Error);
    expect(first).toMatchObject({
      message: 'permission',
      error: 'permission',
      detail: 'site-asked',
    });
    expect(Object.isFrozen(first)).toBe(true);
    expect(() => {
      (first as { detail: unknown }).detail = 'not-yours';
    }).toThrow(TypeError);
    expect((first as { detail: unknown }).detail).toBe('site-asked');
    const second: unknown = await two?.catch((error: unknown) => error);
    expect(second).toMatchObject({ error: 'failed', detail: { code: 'gone', at: [1] } });
    expect(Object.isFrozen((second as { detail: object }).detail)).toBe(true);
    const third: unknown = await three?.catch((error: unknown) => error);
    expect(third).toMatchObject({ error: 'busy' });
    expect(Object.hasOwn(third as object, 'detail')).toBe(true);
    expect((third as { detail: unknown }).detail).toBeNull();
  });

  it('ignore a result they do not wait for, and a second result of the same call', async () => {
    const { oriel, heard } = started();
    const call = oriel['endpoint']?.['end']?.({ client: 'a' });
    heard({ type: 'result', n: 9, ok: true, value: 'stray' });
    heard({ type: 'result', n: 1, ok: true, value: 'mine' });
    heard({ type: 'result', n: 1, ok: false, error: 'failed' });
    await expect(call).resolves.toBe('mine');
  });

  it('reject at once with `arguments`, and post nothing, for a function or a cycle', async () => {
    const { oriel, posted } = started();
    const cycle: Record<string, unknown> = {};
    cycle['self'] = cycle;
    for (const args of [{ f: () => 1 }, cycle, undefined, Number.NaN, { big: 1n }]) {
      const failure: unknown = await oriel['endpoint']?.['send']?.(args).catch((e: unknown) => e);
      expect(failure).toMatchObject({ message: 'arguments', error: 'arguments' });
    }
    expect(posted).toEqual([]);
    void oriel['endpoint']?.['end']?.({ client: 'a' });
    expect(posted).toEqual([
      { type: 'call', n: 1, api: 'endpoint', op: 'end', args: { client: 'a' } },
    ]);
  });

  it('measure the whole message, as the host’s page does, and number only a call that passes', async () => {
    const { oriel, posted } = started();
    /** `levels` containers, one inside the other. */
    const nested = (levels: number): unknown => {
      let inner: unknown = 'core';
      for (let i = 0; i < levels; i += 1) {
        inner = { in: inner };
      }
      return inner;
    };
    const depth = HOST_LIMITS.message.depth;
    // Within the depth alone, but the message that carries it is one deeper.
    const deep: unknown = await oriel['endpoint']
      ?.['send']?.(nested(depth))
      .catch((e: unknown) => e);
    expect(deep).toMatchObject({ message: 'arguments', error: 'arguments' });
    // Within the entries alone, but the message adds five of its own.
    const wide = Object.fromEntries(
      Array.from({ length: HOST_LIMITS.message.entries - 2 }, (_, i) => [`k${i}`, 0]),
    );
    const many: unknown = await oriel['endpoint']?.['send']?.(wide).catch((e: unknown) => e);
    expect(many).toMatchObject({ message: 'arguments', error: 'arguments' });
    expect(posted).toEqual([]);
    void oriel['endpoint']?.['send']?.(nested(depth - 1));
    expect(posted).toEqual([
      { type: 'call', n: 1, api: 'endpoint', op: 'send', args: nested(depth - 1) },
    ]);
  });
});

describe('events', () => {
  it('take only the table’s names', () => {
    const { oriel } = started();
    expect(() => oriel.on('nothing.here', () => undefined)).toThrow(TypeError);
    expect(() => oriel.on('toString', () => undefined)).toThrow(TypeError);
    for (const name of Object.keys(EVENT_TABLE)) {
      expect(() => oriel.on(name, () => undefined), name).not.toThrow();
    }
  });

  it('are done once, after every listener settled, one throwing and one slow', async () => {
    const { oriel, heard, posted, load } = started();
    load.resolve();
    await tick();
    expect(posted).toEqual([{ type: 'ready' }]);
    const heardBy: unknown[] = [];
    let finish = () => undefined as void;
    oriel.on('commands.command', (data) => {
      heardBy.push(['throws', data]);
      throw new Error('listener');
    });
    oriel.on(
      'commands.command',
      (data) =>
        new Promise<void>((resolve) => {
          heardBy.push(['slow', data]);
          finish = resolve;
        }),
    );
    heard({ type: 'event', e: 4, name: 'commands.command', data: { id: 'go' } });
    await tick();
    expect(heardBy).toEqual([
      ['throws', { id: 'go' }],
      ['slow', { id: 'go' }],
    ]);
    expect(posted).toEqual([{ type: 'ready' }]);
    finish();
    await tick();
    expect(posted).toEqual([{ type: 'ready' }, { type: 'done', e: 4 }]);
  });

  it('are done when no listener was registered', async () => {
    const { heard, posted, load } = started();
    load.resolve();
    await tick();
    heard({ type: 'event', e: 1, name: 'endpoint.gone', data: { client: 'a' } });
    await tick();
    expect(posted).toEqual([{ type: 'ready' }, { type: 'done', e: 1 }]);
  });
});

describe('the background module', () => {
  it('is imported from ./ext/ beside runtime.js, then `ready` is said', async () => {
    const { imported, posted, load } = started();
    expect(imported).toEqual(['oriel://ext-host/ext/background.js']);
    expect(posted).toEqual([]);
    load.resolve();
    await tick();
    expect(posted).toEqual([{ type: 'ready' }]);
  });

  it('says `failed` with `script` when it throws, and nothing more', async () => {
    const { oriel, imported, posted, load, heard } = started();
    expect(imported).toHaveLength(1);
    load.reject(new Error('the module threw'));
    await tick();
    expect(posted).toEqual([{ type: 'failed', what: 'script' }]);
    await expect(oriel['endpoint']?.['end']?.({ client: 'a' })).rejects.toMatchObject({
      error: 'stopped',
    });
    heard({ type: 'event', e: 1, name: 'endpoint.gone', data: { client: 'a' } });
    await tick();
    expect(posted).toEqual([{ type: 'failed', what: 'script' }]);
  });

  it('is not imported when its name is off the manifest’s rule', async () => {
    for (const background of [
      '../host.js',
      'a/b.js',
      'Background.js',
      'background.mjs',
      '.js',
      'https://example.com/x.js',
      `${'a'.repeat(60)}.js`,
    ]) {
      const { imported, posted } = started({ ...EXTENSION, background });
      await tick();
      expect(imported, background).toEqual([]);
      expect(posted, background).toEqual([{ type: 'failed', what: 'script' }]);
    }
  });
});

describe('the worker’s wiring', () => {
  it('listens on self and posts on self', async () => {
    expect(booted.heard).toHaveLength(1);
    booted.heard[0]?.({ data: { type: 'start', extension: EXTENSION } });
    const oriel = (globalThis as unknown as { self: { oriel: Api } }).self.oriel;
    void oriel['endpoint']?.['end']?.({ client: 'z' });
    expect(booted.posted).toEqual([
      { type: 'call', n: 1, api: 'endpoint', op: 'end', args: { client: 'z' } },
    ]);
    // Node cannot import an `oriel:` address: the real import fails, as a module that threw does.
    await vi.waitFor(() =>
      expect(booted.posted).toContainEqual({ type: 'failed', what: 'script' }),
    );
  });
});

describe('the worker’s stores (final review, F3)', () => {
  /** A worker's scope as Chromium makes one: the stores as accessors of the global and of its navigator's prototype. */
  function scopeWithStores() {
    const opened: string[] = [];
    const navigatorProto = {};
    for (const name of ['storage', 'storageBuckets']) {
      Object.defineProperty(navigatorProto, name, {
        get: () => (opened.push(name), { name }),
        configurable: true,
        enumerable: true,
      });
    }
    const scopeProto = {};
    Object.defineProperty(scopeProto, 'caches', {
      get: () => (opened.push('caches'), {}),
      configurable: true,
      enumerable: true,
    });
    const scope = Object.create(scopeProto) as Record<string, unknown> & {
      location: { href: string };
      oriel?: unknown;
    };
    scope.location = { href: 'oriel://ext-host/runtime.js' };
    Object.defineProperty(scope, 'indexedDB', {
      get: () => (opened.push('indexedDB'), {}),
      configurable: true,
      enumerable: true,
    });
    Object.defineProperty(scope, 'BroadcastChannel', {
      value: function BroadcastChannel() {},
      writable: true,
      configurable: true,
    });
    scope['navigator'] = Object.create(navigatorProto) as object;
    return { scope, scopeProto, navigatorProto, opened };
  }

  it('are gone before the extension’s script is imported, and their getters with them', () => {
    const { scope, scopeProto, navigatorProto, opened } = scopeWithStores();
    const seen: unknown[] = [];
    const runtime = createRuntime({
      post: () => undefined,
      importModule: () => {
        // What the extension's script finds when it runs.
        seen.push(scope['indexedDB'], scope['caches'], scope['BroadcastChannel']);
        const navigator = scope['navigator'] as Record<string, unknown>;
        seen.push(navigator['storage'], navigator['storageBuckets']);
        return Promise.resolve();
      },
      self: scope,
    });
    runtime.heard({ type: 'start', extension: EXTENSION });
    expect(seen).toEqual([undefined, undefined, undefined, undefined, undefined]);
    expect(opened).toEqual([]);
    // No getter is left on the chain to call back, and none can be put back.
    for (const [at, name] of [
      [scope, 'indexedDB'],
      [scopeProto, 'caches'],
      [navigatorProto, 'storage'],
      [navigatorProto, 'storageBuckets'],
    ] as const) {
      expect(Object.getOwnPropertyDescriptor(at, name)).toEqual({
        value: undefined,
        writable: false,
        enumerable: false,
        configurable: false,
      });
    }
    expect(() => Object.defineProperty(scope, 'caches', { get: () => ({}) })).toThrow(TypeError);
    expect(() => delete scope['indexedDB']).toThrow(TypeError);
  });

  it('a store that cannot be taken starts no script, and says so', () => {
    const { scope } = scopeWithStores();
    Object.defineProperty(scope, 'BroadcastChannel', {
      value: function BroadcastChannel() {},
      configurable: false,
      writable: false,
    });
    const posted: FromHost[] = [];
    const imported: string[] = [];
    const runtime = createRuntime({
      post: (message) => posted.push(message),
      importModule: (address) => (imported.push(address), Promise.resolve()),
      self: scope,
    });
    runtime.heard({ type: 'start', extension: EXTENSION });
    expect(imported).toEqual([]);
    expect(posted).toEqual([{ type: 'failed', what: 'script' }]);
    expect(scope.oriel).toBeUndefined();
  });

  it('takeAway names each place once, also where the name was nowhere', () => {
    const target = {};
    takeAway(target, ['indexedDB']);
    expect(Object.getOwnPropertyDescriptor(target, 'indexedDB')).toMatchObject({
      value: undefined,
      configurable: false,
    });
  });
});
