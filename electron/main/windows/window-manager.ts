import type { WebContents } from 'electron';
import type { CommandId, NoticeEvent, OrielPlatform } from '@oriel/contract';
import type { Services, TabOwner } from '../services';
import { createOrielWindow, type OrielWindow, type WindowOptions } from './window';

export interface WindowManagerDeps {
  readonly platform: OrielPlatform;
  /** The services need the windows (which tab asked?) and the windows need the services: this is read late. */
  readonly services: () => Services;
  readonly runCommand: (id: CommandId, window: OrielWindow, from: 'page' | 'ui') => void;
  readonly onUiReady?: () => void;
}

export interface OpenWindowOptions extends WindowOptions {
  readonly private?: boolean;
}

export interface WindowManager {
  open(options?: OpenWindowOptions): OrielWindow;
  all(): readonly OrielWindow[];
  /** The window that had focus last. */
  current(): OrielWindow | undefined;
  /** The tab a page belongs to, in whichever window. */
  ownerOf(contents: WebContents): TabOwner | undefined;
  /** The window that holds a page, as a tab or as its UI. */
  windowOf(contents: WebContents): OrielWindow | undefined;
  notify(notice: NoticeEvent): void;
}

/** Every open window, and which of them the person used last. */
export function createWindowManager(deps: WindowManagerDeps): WindowManager {
  // Most recently focused last.
  let windows: readonly OrielWindow[] = [];

  const current = (): OrielWindow | undefined => windows.at(-1);

  const manager: WindowManager = {
    current,
    all: () => windows,
    open(options = {}) {
      const services = deps.services();
      const window = createOrielWindow(
        {
          services,
          profile: services.profile(options.private ?? false),
          platform: deps.platform,
          runCommand: deps.runCommand,
          openWindow: (wanted) => manager.open(wanted),
          onUiReady: deps.onUiReady,
          onFocused(focused) {
            windows = [...windows.filter((each) => each !== focused), focused];
          },
          onClosed(closed) {
            windows = windows.filter((each) => each !== closed);
            if (closed.profile.private && !windows.some((each) => each.profile.private)) {
              services.endPrivateBrowsing();
            }
          },
        },
        options,
      );
      windows = [...windows, window];
      return window;
    },
    ownerOf(contents) {
      for (const window of windows) {
        const owner = window.tabs.ownerOf(contents);
        if (owner) {
          return owner;
        }
      }
      return undefined;
    },
    windowOf: (contents) =>
      windows.find((window) => window.ui.webContents === contents || window.tabs.ownerOf(contents)),
    notify(notice) {
      current()?.notify(notice);
    },
  };
  return manager;
}
