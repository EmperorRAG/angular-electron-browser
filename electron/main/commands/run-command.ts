import { type CommandId, commandSpec, NEW_TAB_URL, TAB_SELECT_COMMANDS } from '@oriel/contract';
import type { Services } from '../services';
import type { OrielWindow } from '../windows/window';
import type { WindowManager } from '../windows/window-manager';

export interface CommandRunnerDeps {
  readonly services: Services;
  readonly windows: WindowManager;
  /** Ends the browser. */
  readonly quit: () => void;
}

export type CommandRunner = (id: CommandId, window: OrielWindow, from: 'page' | 'ui') => void;

/** Commands that act on the page alone: a page that has the whole screen keeps it. */
const KEEPS_PAGE_FULLSCREEN: ReadonlySet<CommandId> = new Set([
  'zoom.in',
  'zoom.out',
  'zoom.reset',
  'nav.reload',
  'nav.reloadHard',
  'nav.stop',
]);

/**
 * Carries out a command from the table in the contract, whoever asked: a shortcut, the application menu, or
 * the window UI. Commands marked `handler: 'ui'` are passed to the window UI; the rest happen here.
 */
export function createCommandRunner(deps: CommandRunnerDeps): CommandRunner {
  const { services, windows } = deps;

  return (id, window, from) => {
    // A page that has the whole screen (a video, a game) covers the window UI, where most commands show what
    // they do. It gives the screen back first; for the full screen command, that is all there is to do.
    const hadScreen = !KEEPS_PAGE_FULLSCREEN.has(id) && window.tabs.leaveFullscreen();
    if (hadScreen && id === 'view.fullscreen') {
      return;
    }
    if (commandSpec(id).handler === 'ui') {
      window.sendCommand(id, from);
      return;
    }
    const { tabs } = window;
    const active = tabs.activeId();
    /** Runs `action` on the active tab, when there is one. */
    const onActive = (action: (tabId: string) => void): void => {
      if (active) {
        action(active);
      }
    };

    const select = (TAB_SELECT_COMMANDS as readonly CommandId[]).indexOf(id);
    if (select >= 0) {
      tabs.activateIndex(select);
      return;
    }

    switch (id) {
      case 'tab.new':
        tabs.open();
        // A new tab starts in the address bar.
        window.sendCommand('address.focus', from);
        break;
      case 'tab.close':
        onActive((tabId) => tabs.close(tabId));
        break;
      case 'tab.reopen':
        tabs.reopen();
        break;
      case 'tab.next':
        tabs.activateRelative(1);
        break;
      case 'tab.previous':
        tabs.activateRelative(-1);
        break;
      case 'tab.duplicate':
        onActive((tabId) => tabs.duplicate(tabId));
        break;
      case 'tab.selectLast':
        tabs.activateIndex(Number.MAX_SAFE_INTEGER);
        break;
      case 'window.new':
        windows.open();
        break;
      case 'window.newPrivate':
        windows.open({ private: true });
        break;
      case 'window.close':
        window.base.close();
        break;
      case 'app.quit':
        deps.quit();
        break;
      case 'nav.back':
        onActive((tabId) => tabs.back(tabId));
        break;
      case 'nav.forward':
        onActive((tabId) => tabs.forward(tabId));
        break;
      case 'nav.reload':
        onActive((tabId) => tabs.reload(tabId));
        break;
      case 'nav.reloadHard':
        onActive((tabId) => tabs.reload(tabId, { ignoreCache: true }));
        break;
      case 'nav.stop':
        onActive((tabId) => tabs.stop(tabId));
        break;
      case 'nav.home':
        onActive((tabId) => tabs.navigate(tabId, services.settings.get().homepage || NEW_TAB_URL));
        break;
      case 'zoom.in':
        onActive((tabId) => tabs.zoom(tabId, 'in'));
        break;
      case 'zoom.out':
        onActive((tabId) => tabs.zoom(tabId, 'out'));
        break;
      case 'zoom.reset':
        onActive((tabId) => tabs.zoom(tabId, 'reset'));
        break;
      case 'page.print':
        onActive((tabId) => tabs.print(tabId));
        break;
      case 'page.showOriginal':
        // The page's own text back, and its pictures without Oriel's text over them. Each service does nothing
        // for a tab it has not translated.
        onActive((tabId) => {
          services.translation.showOriginal(tabId);
          services.pictures.showOriginal(tabId);
        });
        break;
      case 'view.fullscreen':
        window.toggleFullscreen();
        break;
      case 'view.devtools':
        onActive((tabId) => tabs.toggleDevTools(tabId));
        break;
      case 'bookmarks.toggleBar':
        services.settings.set({ showBookmarksBar: !services.settings.get().showBookmarksBar });
        break;
      case 'open.history':
        window.openInternal('history');
        break;
      case 'open.downloads':
        window.openInternal('downloads');
        break;
      case 'open.bookmarks':
        window.openInternal('bookmarks');
        break;
      case 'open.settings':
        window.openInternal('settings');
        break;
      case 'open.extensions':
        window.openInternal('extensions');
        break;
      case 'control.stop':
        // Every extension's control ends, whoever pressed and in whichever window.
        services.automation.stop();
        break;
      default:
        // Every `handler: 'main'` command has a case above; the compiler checks it in `MainCommand` below.
        assertHandled(id);
    }
  };
}

/** The commands the switch above must handle: the table's `main` commands, less the tab-selection ones. */
type UiCommand = {
  [K in CommandId]: (typeof import('@oriel/contract').COMMANDS)[K] extends {
    readonly handler: 'ui';
  }
    ? K
    : never;
}[CommandId];
type Unhandled = UiCommand | (typeof TAB_SELECT_COMMANDS)[number];

function assertHandled(id: Unhandled): void {
  console.error(`Oriel: nothing carries out the command "${id}".`);
}
