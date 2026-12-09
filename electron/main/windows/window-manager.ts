import type { NativeImage, WebContents } from 'electron';
import type { CommandId, NoticeEvent, OrielPlatform } from '@oriel/contract';
import type { Services, TabOwner } from '../services';
import {
  cascadedBounds,
  type SavedBounds,
  type SavedPlace,
  type SavedWindow,
  visibleBounds,
} from '../session-restore/saved-session';
import {
  createOrielWindow,
  type OrielWindow,
  type WindowOptions,
  type WindowPlace,
} from './window';

/** How far a new window opens from the one it was opened from, so that both show their tabs. */
const CASCADE = 24;

export interface WindowManagerDeps {
  readonly platform: OrielPlatform;
  /** The icon every window is given, where the system has none for them (`app-icon.ts`). */
  readonly icon: NativeImage | null;
  /** The services need the windows (which tab asked?) and the windows need the services: this is read late. */
  readonly services: () => Services;
  readonly runCommand: (id: CommandId, window: OrielWindow, from: 'page' | 'ui') => void;
  readonly onUiReady?: () => void;
  /**
   * The saved session, which is told what happens to the windows it keeps and knows where the last one was.
   * Read late, like the services. Nothing of a private window is ever told.
   */
  readonly session: () => {
    changed(): void;
    closing(): void;
    place(): SavedPlace | null;
  };
  /** The room each screen has for windows, as it is now. */
  readonly workAreas: () => readonly SavedBounds[];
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
  /** Tells the window used last. With `isPrivate`, the window of that profile used last, or nobody. */
  notify(notice: NoticeEvent, isPrivate?: boolean): void;
  /** The windows a saved session keeps, as they are now, the one used last at the end. Never a private one. */
  snapshots(): readonly SavedWindow[];
}

/** Every open window, and which of them the person used last. */
export function createWindowManager(deps: WindowManagerDeps): WindowManager {
  // Most recently focused last.
  let windows: readonly OrielWindow[] = [];

  const current = (): OrielWindow | undefined => windows.at(-1);

  /**
   * Where a window opens that was given no place: a little down and across from the window it was opened from,
   * as large as that one, and back at the top left of the screen when it would leave it; with no window open,
   * where the last one was.
   */
  function nextPlace(): WindowPlace | null {
    const from = current()?.base;
    if (!from) {
      return deps.session().place();
    }
    const { x, y, width, height } = from.getNormalBounds();
    return {
      bounds: cascadedBounds({ x, y, width, height }, deps.workAreas(), CASCADE),
      maximized: from.isMaximized(),
    };
  }

  /** A place on a screen there is now. One that is on none gives way to the default place. */
  function onScreen(place: WindowPlace | null): WindowPlace | null {
    return (
      place && {
        ...place,
        bounds: place.bounds && visibleBounds(place.bounds, deps.workAreas()),
      }
    );
  }

  const manager: WindowManager = {
    current,
    all: () => windows,
    open(options = {}) {
      const services = deps.services();
      const kept = (window: OrielWindow): boolean => !window.profile.private;
      const window = createOrielWindow(
        {
          services,
          profile: services.profile(options.private ?? false),
          platform: deps.platform,
          icon: deps.icon,
          runCommand: deps.runCommand,
          openWindow: (wanted) => manager.open(wanted),
          onUiReady: deps.onUiReady,
          onShown(shown) {
            // A window that opens without the keyboard still comes out on top of the others. The one in use
            // goes back above it.
            const front = current();
            if (options.behind && front && front !== shown && front.base.isVisible()) {
              front.base.moveTop();
            }
          },
          onFocused(focused) {
            windows = [...windows.filter((each) => each !== focused), focused];
            if (kept(focused)) {
              // It is the window used last now, and where the next run opens.
              deps.session().changed();
            }
          },
          onChanged(changed) {
            if (kept(changed)) {
              deps.session().changed();
            }
          },
          onClosing(closing) {
            if (kept(closing)) {
              deps.session().closing();
            }
          },
          onClosed(closed) {
            windows = windows.filter((each) => each !== closed);
            if (kept(closed)) {
              deps.session().closing();
            } else if (!windows.some((each) => each.profile.private)) {
              services.endPrivateBrowsing();
            }
          },
        },
        { ...options, place: onScreen(options.place ?? nextPlace()) },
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
    notify(notice, isPrivate) {
      const window =
        isPrivate === undefined
          ? current()
          : windows.findLast((each) => each.profile.private === isPrivate);
      window?.notify(notice);
    },
    snapshots: () =>
      windows.filter((window) => !window.profile.private).map((window) => window.snapshot()),
  };
  return manager;
}
