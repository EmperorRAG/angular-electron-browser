import { describe, expect, it, vi } from 'vitest';
import { PAGE_WORLD } from '../../page-script/page-shapes';
import type { PageMethod, ProtocolDoor, TabDoor, ViewDoor } from './doors';
import { AUTOMATION_WORLD, createTabDoor, isAutomationUrl, type TabDoorDeps } from './tab-door';

/** A protocol door that records what is sent, and lets a test attach it and say it detached. */
function fakeProtocol() {
  let attached = false;
  const detachedListeners = new Set<(reason: string) => void>();
  const sent: { method: string; params: unknown }[] = [];
  const protocol: ProtocolDoor<PageMethod> = {
    get attached() {
      return attached;
    },
    attach: vi.fn(() => {
      attached = true;
      return 'attached' as const;
    }),
    detach: vi.fn(() => {
      sent.push({ method: '(detach)', params: null });
      attached = false;
    }),
    send: vi.fn(async (method: PageMethod, params: Readonly<Record<string, unknown>>) => {
      sent.push({ method, params });
      return {};
    }),
    onEvent: vi.fn(() => () => undefined),
    onDetached: vi.fn((listener: (reason: string) => void) => {
      detachedListeners.add(listener);
      return () => detachedListeners.delete(listener);
    }),
  };
  return {
    protocol,
    sent,
    detachedBy: (reason: string) => {
      attached = false;
      detachedListeners.forEach((listener) => listener(reason));
    },
  };
}

function setUp(overrides: Partial<TabDoorDeps> = {}) {
  const fake = fakeProtocol();
  const bounds = { width: 1280, height: 686 };
  const view: ViewDoor<PageMethod> & { readonly marks: unknown } = {
    protocol: fake.protocol,
    size: () => bounds,
    zoom: () => 1,
    capture: async () => null,
    input: () => true,
    // A view door's own member, which a tab door never passes on.
    marks: {},
  };
  const state = { documents: 3, gone: false, onShow: false };
  const shown = new Set<() => void>();
  const calls: string[] = [];
  const deps: TabDoorDeps = {
    view,
    tabId: 'tab-7',
    windowId: '2',
    documents: () => state.documents,
    gone: () => state.gone,
    shows: () => 'web',
    url: () => 'https://example.com/',
    title: () => 'Example',
    onShow: () => state.onShow,
    fit: vi.fn(() => calls.push('fit')),
    navigate: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    reload: vi.fn(),
    activate: vi.fn(),
    close: vi.fn(),
    leaveFullscreen: vi.fn(),
    runIsolated: vi.fn(async () => 'answer'),
    whenShown: (listener) => {
      shown.add(listener);
      return () => shown.delete(listener);
    },
    ...overrides,
  };
  const door = createTabDoor(deps);
  return {
    door,
    deps,
    state,
    fake,
    calls,
    putOnShow: () => shown.forEach((listener) => listener()),
  };
}

describe('the tab door: navigate', () => {
  it.each(['http://example.com/', 'https://example.com/path?q=1#x', 'https://127.0.0.1:4310/'])(
    'takes %s, and hands it to the controller',
    (url) => {
      const { door, deps } = setUp();
      door.navigate(url);
      expect(deps.navigate).toHaveBeenCalledWith(url);
    },
  );

  it.each([
    'file:///etc/passwd',
    'oriel://settings/',
    'view-source:https://example.com/',
    'javascript:alert(1)',
    'data:text/html,<p>hi</p>',
    'blob:https://example.com/5d3c',
    'devtools://devtools/bundled/inspector.html',
    'about:blank',
    'https://user@example.com/',
    'https://user:secret@example.com/',
    'https://:secret@example.com/',
    `https://example.com/${'a'.repeat(2_048)}`,
    'not an address',
    '',
  ])('refuses %s before the controller sees it', (url) => {
    const { door, deps } = setUp();
    expect(() => door.navigate(url)).toThrow(TypeError);
    expect(deps.navigate).not.toHaveBeenCalled();
  });

  it('refuses what is not a string', () => {
    expect(isAutomationUrl(42)).toBe(false);
    expect(isAutomationUrl(null)).toBe(false);
    expect(isAutomationUrl(`https://example.com/${'a'.repeat(2_000)}`)).toBe(true);
  });
});

describe('the tab door: fit (AM-3)', () => {
  it("calls the area's fit, and sends no override while the protocol is not attached", async () => {
    const { door, deps, fake } = setUp();
    await door.fit();
    expect(deps.fit).toHaveBeenCalledTimes(1);
    expect(fake.sent).toEqual([]);
  });

  it("sends the override with the view's size after the area's fit, when attached", async () => {
    const { door, fake, calls } = setUp();
    fake.protocol.attach();
    await door.fit();
    expect(calls).toEqual(['fit']);
    expect(fake.sent).toEqual([
      {
        method: 'Emulation.setDeviceMetricsOverride',
        params: { width: 1280, height: 686, deviceScaleFactor: 0, mobile: false },
      },
    ]);
    expect(fake.protocol.send).toHaveBeenCalledWith(
      'Emulation.setDeviceMetricsOverride',
      expect.anything(),
      1_000,
    );
  });

  it('does nothing for the page on show', async () => {
    const { door, deps, fake, state } = setUp();
    fake.protocol.attach();
    state.onShow = true;
    await door.fit();
    expect(deps.fit).not.toHaveBeenCalled();
    expect(fake.sent).toEqual([]);
  });

  it('clears the override when the tab comes on show, once', async () => {
    const { door, fake, putOnShow } = setUp();
    fake.protocol.attach();
    await door.fit();
    putOnShow();
    putOnShow();
    expect(fake.sent.map((each) => each.method)).toEqual([
      'Emulation.setDeviceMetricsOverride',
      'Emulation.clearDeviceMetricsOverride',
    ]);
    expect(fake.sent[1]?.params).toEqual({});
  });

  it('clears the override before the protocol door detaches', async () => {
    const { door, fake } = setUp();
    door.protocol.attach();
    await door.fit();
    door.protocol.detach();
    expect(fake.sent.map((each) => each.method)).toEqual([
      'Emulation.setDeviceMetricsOverride',
      'Emulation.clearDeviceMetricsOverride',
      '(detach)',
    ]);
    expect(door.protocol.attached).toBe(false);
  });

  it('clears nothing when no override was set, or when the debugger let go by itself', async () => {
    const { door, fake, putOnShow } = setUp();
    door.protocol.attach();
    putOnShow();
    door.protocol.detach();
    expect(fake.sent.map((each) => each.method)).toEqual(['(detach)']);

    const other = setUp();
    other.door.protocol.attach();
    await other.door.fit();
    other.fake.detachedBy('devtools');
    other.putOnShow();
    expect(other.fake.sent.map((each) => each.method)).toEqual([
      'Emulation.setDeviceMetricsOverride',
    ]);
  });
});

describe('the tab door: isolated', () => {
  it(`runs in AUTOMATION_WORLD (${AUTOMATION_WORLD}), never PAGE_WORLD, and adds nothing to the code`, async () => {
    const { door, deps } = setUp();
    await expect(door.isolated('document.title')).resolves.toBe('answer');
    expect(deps.runIsolated).toHaveBeenCalledWith(AUTOMATION_WORLD, 'document.title');
    expect(AUTOMATION_WORLD).not.toBe(PAGE_WORLD);
    expect(AUTOMATION_WORLD).not.toBe(0);
    expect(vi.mocked(deps.runIsolated).mock.calls.every(([world]) => world !== 1999)).toBe(true);
  });

  it('holds to the document of the call: one that comes before the deferred script runs refuses its answer', async () => {
    // Electron runs the script only once a loading page has stopped: the tab may be in its next document then.
    const { door, state } = setUp();
    const answer = door.isolated('1');
    state.documents += 1;
    await expect(answer).rejects.toThrow();
  });

  it('rejects when the document changed while the script ran', async () => {
    const { door, state } = setUp({
      runIsolated: vi.fn(async () => {
        state.documents += 1;
        return 'from the page before';
      }),
    });
    await expect(door.isolated('1')).rejects.toThrow();
  });

  it('rejects for gone contents', async () => {
    const { door, deps, state } = setUp();
    state.gone = true;
    await expect(door.isolated('1')).rejects.toThrow();
    expect(deps.runIsolated).not.toHaveBeenCalled();
  });
});

describe('the tab door: the rest', () => {
  it('holds no member beyond TabDoor', () => {
    const { door } = setUp();
    const members: readonly (keyof TabDoor)[] = [
      'protocol',
      'size',
      'zoom',
      'capture',
      'input',
      'tabId',
      'windowId',
      'document',
      'shows',
      'url',
      'title',
      'onShow',
      'fit',
      'navigate',
      'back',
      'forward',
      'reload',
      'activate',
      'close',
      'leaveFullscreen',
      'isolated',
    ];
    expect(Object.keys(door).sort()).toEqual([...members].sort());
    expect(Object.keys(door.protocol).sort()).toEqual(
      ['attach', 'attached', 'detach', 'onDetached', 'onEvent', 'send'].sort(),
    );
  });

  it('passes the rest straight through', () => {
    const { door, deps } = setUp();
    expect([
      door.tabId,
      door.windowId,
      door.document(),
      door.shows(),
      door.url(),
      door.title(),
    ]).toEqual(['tab-7', '2', 3, 'web', 'https://example.com/', 'Example']);
    expect(door.onShow()).toBe(false);
    door.back();
    door.forward();
    door.reload();
    door.activate();
    door.close();
    door.leaveFullscreen();
    for (const name of [
      'back',
      'forward',
      'reload',
      'activate',
      'close',
      'leaveFullscreen',
    ] as const) {
      expect(deps[name]).toHaveBeenCalledTimes(1);
    }
    expect(door.size()).toEqual({ width: 1280, height: 686 });
    expect(door.input({ kind: 'edit', command: 'undo' })).toBe(true);
  });
});
