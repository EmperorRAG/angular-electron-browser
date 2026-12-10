import { GLOBAL_TIMERS, type Timers } from '../ipc/throttle';
import type { PageArea } from './page-area';

/**
 * How long a page that has given the screen back goes on covering the window while the window UI has yet to
 * draw the window's parts again. Drawing them takes the UI two frames, as a rule. Past this the page gets its
 * place back, and the UI's view shows what it last drew until the UI is there again.
 *
 * Half a second is many times what the UI needs, and short for a page that fills a window it has no claim to
 * any more. It is also what ends the wait when the UI is not slow at all: Chromium gives a view that another
 * covers about four frames at the usual pace and then one a second, and a UI that had drawn that many behind
 * the page already (the screen was given back within a few frames of being taken) gets its next frame late.
 */
export const UI_DRAW_LIMIT_MS = 500;

export interface UiWaitDeps {
  readonly area: Pick<PageArea, 'owed' | 'held' | 'viewChange' | 'setDrawn'>;
  /**
   * Whether the window UI may stop drawing while nobody can see it: Electron's `setBackgroundThrottling` for
   * the UI's view. It is allowed when a window is made.
   */
  readonly setThrottling: (allowed: boolean) => void;
  /** Without them: the global timers. */
  readonly timers?: Pick<Timers, 'setTimeout' | 'clearTimeout'>;
}

export interface UiWait {
  /** Looks at what the page area waits for. Call after anything that may have changed it. */
  sync(): void;
  /**
   * Keeps the window UI drawing until the function it answers is called (once is enough; later calls do
   * nothing): automation's picture of a window whose UI has drawn nothing yet, as one that opened behind the
   * others on a locked screen, which has no picture to take until it draws.
   */
  keepDrawing(): () => void;
  /** The window is gone: nothing is waited for any more. */
  stop(): void;
}

/**
 * Waits with the page area for the window UI to draw itself, after its view has changed between the window's
 * size and the notice's (`page-area.ts`).
 *
 * - **The UI is kept drawing while it owes that picture.** It draws it behind a page that covers its view, and
 *   Chromium may stop a view from drawing while another covers it (by default it does on Windows). No longer
 *   than that: with one view kept drawing, Electron draws the whole window while it is hidden. This does not
 *   lift the limit of frames that Chromium's compositor sets for a covered view (`UI_DRAW_LIMIT_MS`).
 * - **A page that has given the screen back is not held over the window for ever.** Past `UI_DRAW_LIMIT_MS`
 *   the picture is taken as drawn, and the page gets its place.
 * - **A notice that is coming has no such limit.** It comes when the UI has drawn it. Brought up sooner, the
 *   view would show a corner of the tab strip over the page, which tells nobody that the page has the screen.
 */
export function createUiWait(deps: UiWaitDeps): UiWait {
  const { area, timers = GLOBAL_TIMERS } = deps;
  let throttling = true;
  /** The calls of `keepDrawing` not yet let go. */
  let kept = 0;
  // Wrapped, because a timer handle may be any value, 0 and undefined included.
  let limit: { readonly handle: unknown; readonly change: number } | null = null;

  function stopLimit(): void {
    if (limit) {
      timers.clearTimeout(limit.handle);
      limit = null;
    }
  }

  function sync(): void {
    const allowed = !area.owed && kept === 0;
    if (allowed !== throttling) {
      throttling = allowed;
      deps.setThrottling(allowed);
    }
    if (!area.held) {
      stopLimit();
      return;
    }
    const change = area.viewChange;
    if (limit?.change === change) {
      // The limit runs from the moment the page gave the screen back, whatever else happens meanwhile.
      return;
    }
    stopLimit();
    const handle = timers.setTimeout(() => {
      limit = null;
      area.setDrawn(change);
      sync();
    }, UI_DRAW_LIMIT_MS);
    limit = { handle, change };
  }

  function keepDrawing(): () => void {
    kept += 1;
    sync();
    let released = false;
    return () => {
      if (!released) {
        released = true;
        kept -= 1;
        sync();
      }
    };
  }

  return { sync, keepDrawing, stop: stopLimit };
}
