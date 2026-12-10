import { NO_CONTROL } from '@oriel/contract';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WindowDoor } from '../automation/doors';
import type { Services } from '../services';
import type { OrielWindow, WindowDeps, WindowOptions } from './window';
import { createWindowManager, NO_WINDOW_CONTROL, type WindowControl } from './window-manager';

/** Each window the fake `createOrielWindow` made: what it was given, and the fake itself. */
interface Made {
  readonly deps: WindowDeps;
  readonly options: WindowOptions;
  readonly window: OrielWindow;
  readonly fake: FakeWindow;
}

interface FakeWindow {
  readonly base: {
    readonly id: number;
    isVisible: () => boolean;
    isMaximized: () => boolean;
    getNormalBounds: () => { x: number; y: number; width: number; height: number };
    moveTop: ReturnType<typeof vi.fn>;
    destroyed: boolean;
    isDestroyed: () => boolean;
  };
  readonly profile: { private: boolean };
  readonly publishControl: ReturnType<typeof vi.fn>;
  readonly door: () => WindowDoor | null;
}

const made: Made[] = [];
let nextId = 1;

vi.mock('./window', () => ({
  createOrielWindow: (deps: WindowDeps, options: WindowOptions) => {
    const id = nextId++;
    const isPrivate = deps.profile.private;
    const door = isPrivate ? null : ({ windowId: String(id) } as WindowDoor);
    const fake: FakeWindow = {
      base: {
        id,
        isVisible: () => true,
        isMaximized: () => false,
        getNormalBounds: () => ({ x: 10, y: 10, width: 900, height: 700 }),
        moveTop: vi.fn(),
        destroyed: false,
        isDestroyed: () => fake.base.destroyed,
      },
      profile: { private: isPrivate },
      publishControl: vi.fn(),
      door: () => door,
    };
    const window = fake as unknown as OrielWindow;
    made.push({ deps, options, window, fake });
    return window;
  },
}));

/** A control that records what it is told, and lets the test name a window whose control changed. */
function fakeControl() {
  const listeners = new Set<(windowId: string) => void>();
  const control = {
    seeded: false,
    windowOpened: vi.fn<WindowControl['windowOpened']>(),
    windowGone: vi.fn<WindowControl['windowGone']>(),
    control: vi.fn(() => NO_CONTROL),
    stop: vi.fn(),
    subscribe: vi.fn((listener: (windowId: string) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    }),
  } satisfies WindowControl;
  return {
    control,
    listeners,
    changed: (windowId: string) => {
      for (const listener of listeners) {
        listener(windowId);
      }
    },
  };
}

function setUp(
  options: {
    control?: WindowControl;
    automation?: WindowControl;
    startBehind?: boolean;
    place?: boolean;
  } = {},
) {
  const services = {
    profile: (isPrivate: boolean) => ({ private: isPrivate }),
    endPrivateBrowsing: vi.fn(),
    // The services' own automation service, which the manager reads when it is given no control.
    automation: options.automation ?? NO_WINDOW_CONTROL,
  } as unknown as Services;
  const manager = createWindowManager({
    platform: 'mac',
    icon: null,
    services: () => services,
    runCommand: vi.fn(),
    session: () => ({
      changed: vi.fn(),
      closing: vi.fn(),
      place: () =>
        options.place
          ? {
              bounds: { x: 10, y: 10, width: 900, height: 700 },
              maximized: false,
              fullscreen: true,
            }
          : null,
    }),
    workAreas: () => [{ x: 0, y: 0, width: 1920, height: 1050 }],
    ...(options.control ? { control: () => options.control as WindowControl } : {}),
    ...(options.startBehind === undefined ? {} : { startBehind: options.startBehind }),
  });
  return { manager };
}

/** Closes a window as Electron does: its `base` is destroyed by then, and reading its `id` throws. */
const close = (entry: Made | undefined): void => {
  if (entry) {
    entry.fake.base.destroyed = true;
    Object.defineProperty(entry.fake.base, 'id', {
      get: () => {
        throw new TypeError('Object has been destroyed');
      },
    });
    entry.deps.onClosed(entry.window);
  }
};

beforeEach(() => {
  made.length = 0;
});

describe('the window manager and the automation service', () => {
  it('hands each window that is not private on, and takes it back when it closes', () => {
    const { control } = fakeControl();
    const { manager } = setUp({ control });
    const window = manager.open();
    const door = window.door();
    expect(door).not.toBeNull();
    expect(control.windowOpened).toHaveBeenCalledExactlyOnceWith(door);

    const windowId = String(window.base.id);
    close(made[0]);
    expect(control.windowGone).toHaveBeenCalledExactlyOnceWith(windowId);
  });

  it('never hands a private window on', () => {
    const { control } = fakeControl();
    const { manager } = setUp({ control });
    manager.open({ private: true });
    expect(control.windowOpened).not.toHaveBeenCalled();
    close(made[0]);
    expect(control.windowGone).not.toHaveBeenCalled();
  });

  it('gives each window the control it reads', () => {
    const { control } = fakeControl();
    setUp({ control }).manager.open();
    expect(made[0]?.deps.control()).toBe(control);
  });

  it('reads the services’ own automation service when it is given no control, in a run that is not seeded', () => {
    const { control: automation, changed } = fakeControl();
    const { manager } = setUp({ automation });
    const window = manager.open();
    expect(automation.windowOpened).toHaveBeenCalledExactlyOnceWith(window.door());

    const read = made[0]?.deps.control();
    expect(read?.seeded).toBe(false);
    // Stop always reaches the real service, whatever the wiring forgot.
    read?.stop();
    expect(automation.stop).toHaveBeenCalledOnce();
    read?.control('1');
    expect(automation.control).toHaveBeenCalledWith('1');
    expect(automation.subscribe).toHaveBeenCalledOnce();
    changed(String(window.base.id));
    expect(made[0]?.fake.publishControl).toHaveBeenCalledOnce();

    close(made[0]);
    expect(automation.windowGone).toHaveBeenCalledOnce();
  });

  it('publishes nothing in a window that has closed while its tabs still go', () => {
    const { control, changed } = fakeControl();
    const { manager } = setUp({ control });
    const window = manager.open();
    const windowId = String(window.base.id);
    // Electron has destroyed the window; its \`closed\` handler disposes of its tabs, and automation hears that each
    // went, before the manager is told the window closed.
    const fake = made[0]?.fake;
    if (fake) {
      fake.base.destroyed = true;
    }
    changed(windowId);
    expect(fake?.publishControl).not.toHaveBeenCalled();
  });

  it('subscribes once, publishes in the window the control names, and lets go at the last close', () => {
    const { control, listeners, changed } = fakeControl();
    const { manager } = setUp({ control });
    const first = manager.open();
    const second = manager.open();
    expect(control.subscribe).toHaveBeenCalledOnce();

    const firstId = String(first.base.id);
    const secondId = String(second.base.id);
    changed(secondId);
    expect(made[1]?.fake.publishControl).toHaveBeenCalledOnce();
    expect(made[0]?.fake.publishControl).not.toHaveBeenCalled();
    changed('no such window');

    close(made[1]);
    expect(listeners.size).toBe(1);
    expect(manager.byId(secondId)).toBeUndefined();
    changed(secondId);
    expect(manager.byId(firstId)).toBe(first);
    close(made[0]);
    expect(listeners.size).toBe(0);

    manager.open();
    expect(control.subscribe).toHaveBeenCalledTimes(2);
  });

  it('finds a window by the id automation names it with', () => {
    const { manager } = setUp();
    const window = manager.open();
    expect(manager.byId(String(window.base.id))).toBe(window);
    expect(manager.byId('0')).toBeUndefined();
  });
});

describe('the window manager under startBehind', () => {
  it('opens every window behind, without the full screen of a saved place', () => {
    const { manager } = setUp({ startBehind: true, place: true });
    manager.open();
    manager.open({ behind: false, place: { bounds: null, maximized: false, fullscreen: true } });
    expect(made.map((each) => each.options.behind)).toEqual([true, true]);
    for (const each of made) {
      expect(each.options.place?.fullscreen ?? false).toBe(false);
    }
  });

  it('never moves a window to the top', () => {
    const { manager } = setUp({ startBehind: true });
    manager.open();
    manager.open();
    made[0]?.deps.onFocused(made[0].window);
    made[1]?.deps.onShown?.(made[1].window);
    made[1]?.deps.onFocused(made[1].window);
    made[0]?.deps.onShown?.(made[0].window);
    for (const each of made) {
      expect(each.fake.base.moveTop).not.toHaveBeenCalled();
    }
  });

  it('still puts the window in use back on top of one that opens behind, without startBehind', () => {
    const { manager } = setUp();
    manager.open();
    manager.open({ behind: true });
    // The first window keeps the person's focus while the second comes up behind it.
    made[0]?.deps.onFocused(made[0].window);
    made[1]?.deps.onShown?.(made[1].window);
    expect(made[0]?.fake.base.moveTop).toHaveBeenCalledOnce();
    expect(made[0]?.options.behind).toBeUndefined();
  });

  it('keeps a saved place’s full screen without startBehind', () => {
    setUp({ place: true }).manager.open();
    expect(made[0]?.options.place?.fullscreen).toBe(true);
  });
});
