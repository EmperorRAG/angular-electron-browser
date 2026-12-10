/**
 * The application menu: the menu bar on macOS, and on every platform the thing that carries out a shortcut the
 * page has left alone. Its content is `menu-template.ts`; this module hands it to Electron and runs what is chosen.
 */
import {
  type BaseWindow,
  type KeyboardEvent,
  Menu,
  type MenuItemConstructorOptions,
  webContents,
} from 'electron';
import {
  type CommandId,
  type InternalPage,
  internalUrl,
  type OrielPlatform,
  type Settings,
} from '@oriel/contract';
import type { OrielWindow } from '../windows/window';
import type { WindowManager } from '../windows/window-manager';
import { type MenuEntry, menuGroups } from './menu-template';
import type { CommandRunner } from './run-command';

export interface AppMenuDeps {
  readonly platform: OrielPlatform;
  readonly appName: string;
  readonly windows: WindowManager;
  readonly settings: {
    get(): Settings;
    subscribe(listener: (value: Settings) => void): () => void;
  };
  readonly runCommand: CommandRunner;
  /** Ends the browser. */
  readonly quit: () => void;
}

/** The Oriel page a command opens, for when there is no window to open it in. */
const PAGES: Partial<Record<CommandId, InternalPage>> = {
  'open.history': 'history',
  'open.downloads': 'downloads',
  'open.bookmarks': 'bookmarks',
  'open.settings': 'settings',
  'open.extensions': 'extensions',
};

/** Builds the application menu and keeps its tick marks true. Returns what stops the upkeep. */
export function installAppMenu(deps: AppMenuDeps): () => void {
  const { windows, settings } = deps;

  /**
   * macOS keeps the menu bar when the last window has closed: these commands open one. Any other command does
   * nothing then, `control.stop` included: with no window, no extension controls one.
   */
  function runWithoutWindow(id: CommandId): void {
    const page = PAGES[id];
    if (page) {
      windows.open({ url: internalUrl(page) });
    } else if (id === 'window.newPrivate') {
      windows.open({ private: true });
    } else if (id === 'window.new' || id === 'tab.new') {
      windows.open();
    }
  }

  function run(id: CommandId, focused: BaseWindow | undefined, event: KeyboardEvent): void {
    if (id === 'app.quit') {
      // Whatever has the keyboard, and with no window at all: nothing stands between a person and the way out.
      // The application menu is the person's alone: automation sends input to web contents only, and a key it
      // sends never fires an accelerator of this menu (spike S1).
      deps.quit();
      return;
    }
    const closes = id === 'tab.close' || id === 'window.close';
    if (!focused && closes) {
      // Developer tools in a window of their own have the keyboard: closing means closing them.
      const inspected = webContents.getAllWebContents().find((each) => each.isDevToolsFocused());
      if (inspected) {
        inspected.closeDevTools();
        return;
      }
    }
    const window: OrielWindow | undefined =
      windows.all().find((each) => each.base === focused) ?? windows.current();
    if (!window) {
      runWithoutWindow(id);
      return;
    }
    // A menu or a dialog of the window UI has the keyboard: its shortcuts wait. Stopping extensions never does.
    if (event.triggeredByAccelerator && window.isModal() && id !== 'control.stop') {
      return;
    }
    if (window.base.isMinimized()) {
      window.base.restore();
    }
    const withFocus = webContents.getFocusedWebContents();
    deps.runCommand(id, window, withFocus && window.tabs.ownerOf(withFocus) ? 'page' : 'ui');
  }

  const item = (entry: MenuEntry): MenuItemConstructorOptions => {
    switch (entry.kind) {
      case 'separator':
        return { type: 'separator' };
      case 'role':
        return { role: entry.role };
      case 'command':
        return {
          label: entry.label,
          click: (_item, focused, event) => run(entry.id, focused, event),
          ...(entry.accelerator === null ? {} : { accelerator: entry.accelerator }),
          ...(entry.checked === undefined ? {} : { type: 'checkbox', checked: entry.checked }),
          // The item on show answers to the command's name; the unseen ones are there for their shortcuts.
          ...(entry.hidden
            ? { visible: false, acceleratorWorksWhenHidden: true }
            : { id: entry.id }),
        };
    }
  };

  let barShown = settings.get().showBookmarksBar;
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      menuGroups(deps.platform, { appName: deps.appName, bookmarksBarShown: barShown }).map(
        (group): MenuItemConstructorOptions => ({
          label: group.label,
          ...(group.role ? { role: group.role } : {}),
          submenu: group.entries.map(item),
        }),
      ),
    ),
  );

  return settings.subscribe((value) => {
    if (value.showBookmarksBar !== barShown) {
      barShown = value.showBookmarksBar;
      const tick = Menu.getApplicationMenu()?.getMenuItemById('bookmarks.toggleBar');
      if (tick) {
        tick.checked = barShown;
      }
    }
  });
}
