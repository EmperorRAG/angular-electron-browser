/**
 * Which of a tab's arrivals are visits for history to record. Free of Electron.
 *
 * A step back or forward, a reload, and a tab that comes back with its history all end at an address the person
 * has been at before: arriving there is no new visit. The browser starts each of them and says which addresses
 * it may end at; the next arrival is judged against those. One thing makes such an arrival a visit after all:
 * the page at that address never loaded in this tab, so this is the first time the person sees it.
 */

/** The addresses a navigation the browser started may end at. `null`: nothing of the kind is on its way. */
export type Awaited = ReadonlySet<string> | null;

interface Entry {
  readonly url: string;
}

/** How many addresses that failed to load a tab remembers. A tab's history holds fewer entries than this. */
export const MAX_FAILED = 64;

/**
 * Where a step back from the entry at `index` may end. That is not only the entry before it: Chromium passes
 * over the entries of pages that moved on by themselves, without the person having touched them.
 */
export function backTargets(entries: readonly Entry[], index: number): ReadonlySet<string> {
  return new Set(entries.slice(0, Math.max(index, 0)).map((entry) => entry.url));
}

/** Where a step forward from the entry at `index` may end: any entry after it, for the same reason. */
export function forwardTargets(entries: readonly Entry[], index: number): ReadonlySet<string> {
  return new Set(entries.slice(Math.max(index, -1) + 1).map((entry) => entry.url));
}

export interface Arrival {
  /** The arrival is where the step or the reload ends: the person has been at this address. */
  readonly returned: boolean;
  /** What is still on its way after it. */
  readonly awaited: Awaited;
}

/**
 * Judges an arrival at `url`. A new document ends whatever was on its way, whether or not it is the step. A
 * change of address within the document on show ends it only when it is the step: a page may change its own
 * address (`history.replaceState`) while a step to another document is still on its way.
 */
export function arrive(awaited: Awaited, url: string, withinDocument: boolean): Arrival {
  const returned = awaited?.has(url) ?? false;
  return { returned, awaited: withinDocument && !returned ? awaited : null };
}

/**
 * Whether a document that loaded is a visit to record: every arrival that is no return, and a return to an
 * address whose page had `failed` to load, which the person now sees for the first time.
 */
export function isVisit(arrival: Arrival, failed: boolean): boolean {
  return !arrival.returned || failed;
}

/** `failed` with `url` as the newest of them, and without the oldest when there are more than a tab remembers. */
export function withFailed(failed: readonly string[], url: string): readonly string[] {
  return [...failed.filter((each) => each !== url), url].slice(-MAX_FAILED);
}

/** `failed` without `url`, whose page has loaded. The same list when it was not among them. */
export function withoutFailed(failed: readonly string[], url: string): readonly string[] {
  return failed.includes(url) ? failed.filter((each) => each !== url) : failed;
}
