/**
 * Keeps `session.json` in step with the open windows, so that the next run can open them again ("Continue where
 * you left off") and, with or without their tabs, open where the last window was. Free of Electron: the windows
 * are handed over as plain data, and what is written is first read back through the rules a saved session is
 * read by, so the file never holds what the next run would drop.
 */
import type { JsonFile } from '../services';
import {
  readSavedPlace,
  readSavedSession,
  type SavedPlace,
  type SavedSession,
  type SavedWindow,
  toSavedSession,
} from './saved-session';

/** How long a change waits for others before the windows are looked at: a page that loads changes many times. */
const LOOK_DELAY_MS = 1000;

export interface SessionKeeperDeps {
  readonly file: JsonFile;
  /**
   * The open windows as they are now, the one used last at the end. Never a private window: nothing of one is
   * kept. A window that is closing because its last tab was closed is here with no tabs.
   */
  readonly windows: () => readonly SavedWindow[];
  /** "Continue where you left off" is on: the tabs are kept, and not only where the window was. */
  readonly keepsTabs: () => boolean;
  /** Instead of `LOOK_DELAY_MS`. */
  readonly delayMs?: number;
}

export interface SessionKeeper {
  /**
   * The windows the last run left, to open again, or `null` when there are none or they are not to be opened.
   * Read once, when the keeper is made, before this run writes anything.
   */
  readonly saved: SavedSession | null;
  /** Where the window used last is, or was when it closed: in this run when it has had one, else in the last. */
  place(): SavedPlace | null;
  /** Something about a window changed: its tabs, a page it shows, where it is. Looked at soon. */
  changed(): void;
  /**
   * A window is closing, or has closed. Looked at now, twice for one window: while it is still there with what
   * it holds, and when it has gone.
   */
  closing(): void;
  /** The browser is quitting. The windows as they are now are the session, whatever closes from here on. */
  quitting(): void;
}

/**
 * The session is the windows that are open. A window that is closed while others stay open leaves it. The last
 * window to close stays in it, as it was when it closed: closing it is how most people leave the browser. But a
 * window that closes because its last tab was closed has nothing left to open again, and a window that stays
 * in the session this way leaves it when "Continue where you left off" is turned off.
 */
export function createSessionKeeper(deps: SessionKeeperDeps): SessionKeeper {
  const delayMs = deps.delayMs ?? LOOK_DELAY_MS;
  const found = deps.file.read();
  const saved = deps.keepsTabs() ? readSavedSession(found) : null;
  let place = readSavedPlace(found);
  /** What was written last, as text: a change that changes nothing of the session costs no write. */
  let written: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ended = false;

  /** Writes a session, unless it is what was written last. */
  function write(next: SavedSession): void {
    const text = JSON.stringify(next);
    if (text !== written) {
      written = text;
      deps.file.write(next);
    }
  }

  function look(): void {
    clearTimeout(timer);
    timer = undefined;
    if (ended) {
      return;
    }
    const open = deps.windows();
    const last = open.at(-1);
    if (!last) {
      // The last window has closed. What it held when it closed is the session, for as long as tabs are kept:
      // the setting can be turned off from a private window, with no other window open.
      if (!deps.keepsTabs()) {
        write(toSavedSession([], place));
      }
      return;
    }
    place = readSavedPlace(toSavedSession([], { bounds: last.bounds, maximized: last.maximized }));
    const kept = deps.keepsTabs() ? readSavedSession(toSavedSession(open)) : null;
    write(toSavedSession(kept?.windows ?? [], place));
  }

  return {
    saved,
    place: () => place,
    changed() {
      if (!ended) {
        timer ??= setTimeout(look, delayMs);
      }
    },
    closing: look,
    quitting() {
      look();
      ended = true;
    },
  };
}
