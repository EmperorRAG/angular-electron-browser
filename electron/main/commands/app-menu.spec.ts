import { type CommandId, DEFAULT_SETTINGS, internalUrl } from '@oriel/contract';
import type { BaseWindow, KeyboardEvent, MenuItemConstructorOptions } from 'electron';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrielWindow } from '../windows/window';
import type { WindowManager } from '../windows/window-manager';
import { installAppMenu } from './app-menu';

/** What the menu handed to Electron: the template it built, kept here to press its items. */
const electron = vi.hoisted(() => ({
  template: [] as unknown[],
}));

vi.mock('electron', () => ({
  Menu: {
    buildFromTemplate: (template: unknown[]) => {
      electron.template = template;
      return {};
    },
    setApplicationMenu: () => undefined,
    getApplicationMenu: () => null,
  },
  webContents: {
    getAllWebContents: () => [],
    getFocusedWebContents: () => null,
  },
}));

type Item = MenuItemConstructorOptions;
type Click = (item: unknown, focused: BaseWindow | undefined, event: KeyboardEvent) => void;

/** Every item of the menu, submenus flattened. */
function items(): Item[] {
  const walk = (list: readonly Item[]): Item[] =>
    list.flatMap((item) => [item, ...(Array.isArray(item.submenu) ? walk(item.submenu) : [])]);
  return walk(electron.template as Item[]);
}

/** Presses the first item that carries out the command, shown or not, as a click or as its accelerator. */
function press(id: CommandId, focused: BaseWindow | undefined, byKey: boolean): void {
  const label = id === 'control.stop' ? 'Stop extensions’ control' : undefined;
  const item = items().find((each) =>
    label === undefined ? each.id === id : each.label === label,
  );
  expect(item, id).toBeDefined();
  (item?.click as unknown as Click)(undefined, focused, { triggeredByAccelerator: byKey });
}

function fakeWindow(modal: boolean): OrielWindow {
  const base = { isMinimized: () => false, restore: vi.fn() } as unknown as BaseWindow;
  return {
    base,
    isModal: () => modal,
    tabs: { ownerOf: () => undefined },
  } as unknown as OrielWindow;
}

function install(windows: readonly OrielWindow[]) {
  const runCommand = vi.fn();
  const quit = vi.fn();
  const open = vi.fn();
  const manager = {
    all: () => windows,
    current: () => windows[0],
    open,
  } as unknown as WindowManager;
  installAppMenu({
    platform: 'mac',
    appName: 'Oriel',
    windows: manager,
    settings: { get: () => DEFAULT_SETTINGS, subscribe: () => () => undefined },
    runCommand,
    quit,
  });
  return { runCommand, quit, open };
}

describe('installAppMenu', () => {
  beforeEach(() => {
    electron.template = [];
  });

  it('opens a window on the Extensions page when no window is open', () => {
    const { open, runCommand } = install([]);
    press('open.extensions', undefined, false);
    expect(open).toHaveBeenCalledWith({ url: internalUrl('extensions') });
    expect(runCommand).not.toHaveBeenCalled();
  });

  it('runs Stop by its key while a menu or a dialog of the window UI has the keyboard', () => {
    const window = fakeWindow(true);
    const { runCommand } = install([window]);

    press('control.stop', window.base, true);
    expect(runCommand).toHaveBeenCalledWith('control.stop', window, 'ui');

    // Any other shortcut waits for the UI's menu or dialog, as before.
    runCommand.mockClear();
    press('tab.new', window.base, true);
    expect(runCommand).not.toHaveBeenCalled();
  });

  it('runs Stop from the menu as from its key', () => {
    const window = fakeWindow(false);
    const { runCommand } = install([window]);
    press('control.stop', window.base, false);
    expect(runCommand).toHaveBeenCalledWith('control.stop', window, 'ui');
  });

  it('does nothing for Stop when no window is open', () => {
    const { runCommand, open, quit } = install([]);
    press('control.stop', undefined, true);
    press('control.stop', undefined, false);
    expect(runCommand).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(quit).not.toHaveBeenCalled();
  });

  it('keeps the way out direct, whatever has the keyboard', () => {
    const window = fakeWindow(true);
    const { runCommand, quit } = install([window]);
    press('app.quit', window.base, true);
    expect(quit).toHaveBeenCalledOnce();
    expect(runCommand).not.toHaveBeenCalled();
  });
});
