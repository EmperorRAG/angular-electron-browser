/**
 * The saved session: the windows and tabs that "Continue where you left off" opens again. Pure: whatever
 * `session.json` holds is read back through these rules, and nothing of it reaches a window unchecked. The file
 * is on disk, so it is treated as hostile: anything malformed is dropped, never allowed to stop the browser.
 */
import { MAX_URL_LENGTH } from '@oriel/contract';
import { navigationVerdict } from '../sessions/url-policy';

/**
 * One page in a tab's back and forward list: where it is and what it is called, and nothing of what it held.
 *
 * Electron would also hand over the page's state (`NavigationEntry.pageState`): how far it was scrolled and what
 * its forms held. That is one sealed piece of Chromium's, which this module cannot read. It can hold what a form
 * sent, a password included, and it names files that the restored page would then be let read. So it is kept
 * in memory, for a duplicated or reopened tab, and never on disk: a page opened again after a restart starts
 * from its top, with its forms empty.
 */
export interface SavedEntry {
  readonly url: string;
  readonly title: string;
}

export interface SavedTab {
  readonly entries: readonly SavedEntry[];
  /** The entry on show. */
  readonly index: number;
  readonly pinned: boolean;
  readonly active: boolean;
}

export interface SavedBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface SavedWindow {
  /** `null`: the window opens at the default place. */
  readonly bounds: SavedBounds | null;
  readonly maximized: boolean;
  readonly fullscreen: boolean;
  readonly tabs: readonly SavedTab[];
}

/** Where the window used last was: where the browser opens when it opens without the tabs of the session. */
export interface SavedPlace {
  /** `null`: the default place. */
  readonly bounds: SavedBounds | null;
  readonly maximized: boolean;
}

export interface SavedSession {
  readonly version: 1;
  readonly windows: readonly SavedWindow[];
  /** Read back with `readSavedPlace`: it is there also when no window is. */
  readonly place?: SavedPlace;
}

/** More than anyone keeps open; a file that says otherwise is not believed beyond these. */
export const MAX_SAVED_WINDOWS = 20;
export const MAX_SAVED_TABS = 500;
/** Entries a tab keeps, around the one on show. */
export const MAX_SAVED_ENTRIES = 50;
export const MAX_SAVED_TITLE_LENGTH = 1024;
/** The smallest width and height a window is given back. */
export const MIN_WINDOW_SIZE = 200;

type Fields = Readonly<Record<string, unknown>>;

/** The fields of a plain object, or `null` for anything else. */
function fieldsOf(value: unknown): Fields | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Fields)
    : null;
}

/** A field the object has itself: nothing is read from its prototype. */
function own(fields: Fields, name: string): unknown {
  return Object.hasOwn(fields, name) ? fields[name] : undefined;
}

/** `text`, no longer than `max`, and never ending in the middle of a character that takes two code units. */
function cut(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}

/** An address a restored tab may load: one the browser itself could open in a tab. */
function isRestorable(url: string): boolean {
  return (
    url.length <= MAX_URL_LENGTH &&
    navigationVerdict({ url, initiator: 'browser', mainFrame: true }) === 'allow' &&
    URL.canParse(url)
  );
}

function readEntry(value: unknown): SavedEntry | null {
  const fields = fieldsOf(value);
  const url = fields && own(fields, 'url');
  if (!fields || typeof url !== 'string' || !isRestorable(url)) {
    return null;
  }
  const title = own(fields, 'title');
  // Only these two: whatever else the entry holds (a page's state above all) goes no further.
  return {
    url,
    // A title is only shown until the page loads again: one that is not text costs the entry nothing.
    title: typeof title === 'string' ? cut(title, MAX_SAVED_TITLE_LENGTH) : '',
  };
}

/** Where `index` points among `length` entries: a whole number in range, or the last entry when it is none. */
function clampedIndex(index: unknown, length: number): number {
  return typeof index === 'number' && Number.isFinite(index)
    ? Math.min(Math.max(Math.trunc(index), 0), length - 1)
    : length - 1;
}

/**
 * A tab with its entries that may load, at most `MAX_SAVED_ENTRIES` around the one on show. When the entry on
 * show is dropped, the one before it is shown, or the first one after it when there is none before.
 */
function readTab(value: unknown): SavedTab | null {
  const fields = fieldsOf(value);
  const listed = fields && own(fields, 'entries');
  if (!fields || !Array.isArray(listed) || listed.length === 0) {
    return null;
  }
  const wanted = clampedIndex(own(fields, 'index'), listed.length);
  const entries: SavedEntry[] = [];
  let index = 0;
  for (const [position, each] of listed.entries()) {
    const entry = readEntry(each);
    if (entry) {
      if (position <= wanted) {
        index = entries.length;
      }
      entries.push(entry);
    }
  }
  if (entries.length === 0) {
    return null;
  }
  const start = Math.max(
    0,
    Math.min(index - Math.floor(MAX_SAVED_ENTRIES / 2), entries.length - MAX_SAVED_ENTRIES),
  );
  return {
    entries: entries.slice(start, start + MAX_SAVED_ENTRIES),
    index: index - start,
    pinned: own(fields, 'pinned') === true,
    active: own(fields, 'active') === true,
  };
}

/** Bounds as a window takes them: whole numbers, and room enough to be used. */
function readBounds(value: unknown): SavedBounds | null {
  const fields = fieldsOf(value);
  if (!fields) {
    return null;
  }
  const [x, y, width, height] = ['x', 'y', 'width', 'height'].map((name) => own(fields, name));
  const whole = (number: unknown): number is number => Number.isSafeInteger(number);
  return whole(x) &&
    whole(y) &&
    whole(width) &&
    whole(height) &&
    width >= MIN_WINDOW_SIZE &&
    height >= MIN_WINDOW_SIZE
    ? { x, y, width, height }
    : null;
}

/** A window with at least one tab: pinned tabs first, exactly one of them active. */
function readWindow(value: unknown): SavedWindow | null {
  const fields = fieldsOf(value);
  const listed = fields && own(fields, 'tabs');
  if (!fields || !Array.isArray(listed)) {
    return null;
  }
  const tabs: SavedTab[] = [];
  for (const each of listed) {
    const tab = readTab(each);
    if (tab) {
      tabs.push(tab);
      if (tabs.length === MAX_SAVED_TABS) {
        break;
      }
    }
  }
  if (tabs.length === 0) {
    return null;
  }
  const ordered = [...tabs.filter((tab) => tab.pinned), ...tabs.filter((tab) => !tab.pinned)];
  // The first that claims it; the first tab when none does.
  const active = Math.max(
    0,
    ordered.findIndex((tab) => tab.active),
  );
  return {
    bounds: readBounds(own(fields, 'bounds')),
    maximized: own(fields, 'maximized') === true,
    fullscreen: own(fields, 'fullscreen') === true,
    tabs: ordered.map((tab, position) =>
      tab.active === (position === active) ? tab : { ...tab, active: position === active },
    ),
  };
}

/**
 * What is worth restoring from whatever `session.json` held, or `null`. Never throws.
 *
 * - The file must say `version: 1`.
 * - At most `MAX_SAVED_WINDOWS` windows, `MAX_SAVED_TABS` tabs a window and `MAX_SAVED_ENTRIES` entries a tab:
 *   the windows listed last (the ones used last), the first tabs found, and the entries around the one on show.
 * - An entry stays only when its address is one the browser itself may open in a tab (`navigationVerdict`) and
 *   no longer than `MAX_URL_LENGTH`. Its title is cut at `MAX_SAVED_TITLE_LENGTH` characters. Nothing else of
 *   an entry is kept, a page's state least of all (see `SavedEntry`).
 * - A tab's `index` is clamped, and points again at the same page when entries before it were dropped.
 * - Pinned tabs come first. Exactly one tab of a window is active: the first that says so, else the first tab.
 * - Bounds are whole numbers, at least `MIN_WINDOW_SIZE` wide and high, or `null`.
 * - A tab without an entry left, and a window without a tab left, are dropped. No window left gives `null`.
 */
export function readSavedSession(value: unknown): SavedSession | null {
  try {
    const fields = fieldsOf(value);
    const listed = fields && own(fields, 'windows');
    if (!fields || own(fields, 'version') !== 1 || !Array.isArray(listed)) {
      return null;
    }
    // The window used last is listed last: of too many, those used last stay. Read from the end, so that a file
    // with any number of windows costs no more than the ones that are kept.
    const windows: SavedWindow[] = [];
    for (let at = listed.length - 1; at >= 0 && windows.length < MAX_SAVED_WINDOWS; at -= 1) {
      const restored = readWindow(listed[at]);
      if (restored) {
        windows.unshift(restored);
      }
    }
    return windows.length ? { version: 1, windows } : null;
  } catch {
    // Only something that is no parsed JSON (a proxy, a getter) can get here. It restores nothing.
    return null;
  }
}

/**
 * Where the window used last was, from whatever `session.json` held, or `null` when it says nothing usable.
 * Bounds follow the rules of a window's bounds; being maximized is taken only from a true value. Never throws.
 */
export function readSavedPlace(value: unknown): SavedPlace | null {
  try {
    const fields = fieldsOf(value);
    const place = fields && own(fields, 'version') === 1 ? fieldsOf(own(fields, 'place')) : null;
    if (!place) {
      return null;
    }
    const bounds = readBounds(own(place, 'bounds'));
    const maximized = own(place, 'maximized') === true;
    return bounds || maximized ? { bounds, maximized } : null;
  } catch {
    // As for `readSavedSession`: only something that is no parsed JSON can get here.
    return null;
  }
}

/** A session ready to be written, with the place of the window used last when there is one. */
export function toSavedSession(
  windows: readonly SavedWindow[],
  place: SavedPlace | null = null,
): SavedSession {
  return { version: 1, windows: [...windows], ...(place ? { place } : {}) };
}

/** A work area cut to whole numbers inside it, or `null` when it has no room. */
function usableArea(area: SavedBounds): SavedBounds | null {
  const left = Math.ceil(area.x);
  const top = Math.ceil(area.y);
  const width = Math.floor(area.x + area.width) - left;
  const height = Math.floor(area.y + area.height) - top;
  return Number.isSafeInteger(left) &&
    Number.isSafeInteger(top) &&
    Number.isSafeInteger(width) &&
    Number.isSafeInteger(height) &&
    width > 0 &&
    height > 0
    ? { x: left, y: top, width, height }
    : null;
}

/** How much of `a` lies on `b`. */
function overlap(a: SavedBounds, b: SavedBounds): number {
  const across = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const down = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return across > 0 && down > 0 ? across * down : 0;
}

const clamp = (value: number, low: number, high: number): number =>
  Math.min(Math.max(value, low), high);

/**
 * The work area that `placed` overlaps most, cut to whole numbers, or `null` when it is on none of them. Of two
 * it overlaps as much, the first listed wins.
 */
function workAreaOf(placed: SavedBounds, workAreas: readonly SavedBounds[]): SavedBounds | null {
  let best: SavedBounds | null = null;
  let most = 0;
  for (const each of workAreas) {
    const area = fieldsOf(each) && usableArea(each);
    const covered = area ? overlap(placed, area) : 0;
    if (area && covered > most) {
      best = area;
      most = covered;
    }
  }
  return best;
}

/**
 * Where to put a restored window so that it is on a screen: `bounds` moved and shrunk into the work area it
 * overlaps most, or `null` when it should open at the default place (its bounds are not usable, or it is on no
 * screen there is now).
 */
export function visibleBounds(
  bounds: SavedBounds,
  workAreas: readonly SavedBounds[],
): SavedBounds | null {
  const placed = readBounds(bounds);
  const best = placed && workAreaOf(placed, workAreas);
  if (!placed || !best) {
    return null;
  }
  const width = Math.min(placed.width, best.width);
  const height = Math.min(placed.height, best.height);
  return {
    x: clamp(placed.x, best.x, best.x + best.width - width),
    y: clamp(placed.y, best.y, best.y + best.height - height),
    width,
    height,
  };
}

/**
 * Where a window opens that is opened from the one at `from`: `step` down and across, so that both show their
 * tabs. When that would leave the screen `from` is on, it starts again at that screen's top left corner: a row
 * of new windows does not pile up in the bottom right one. Bounds that are on no screen are only moved.
 */
export function cascadedBounds(
  from: SavedBounds,
  workAreas: readonly SavedBounds[],
  step: number,
): SavedBounds {
  const next = { ...from, x: from.x + step, y: from.y + step };
  const placed = readBounds(from);
  const area = placed && workAreaOf(placed, workAreas);
  if (!area) {
    return next;
  }
  const inside =
    next.x + next.width <= area.x + area.width && next.y + next.height <= area.y + area.height;
  return inside ? next : { ...from, x: area.x, y: area.y };
}

/**
 * Whether a window counts as maximized for the session. A window that is minimized or in full screen says that
 * it is not, whatever it goes back to from there: then it is what it was `before`.
 */
export function keptMaximized(
  now: { readonly maximized: boolean; readonly minimized: boolean; readonly fullscreen: boolean },
  before: boolean,
): boolean {
  return now.minimized || now.fullscreen ? before : now.maximized;
}
