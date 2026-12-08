/**
 * Browsing history as the window UI asks for it. History is not a state slice: it can be very long, so the UI
 * asks for a page of it at a time and is told (`invalidate`) when what it holds may be out of date.
 */

/** One visit to a page. */
export interface HistoryEntry {
  /** Identifies the visit, not the page: the same address visited twice gives two entries. */
  readonly id: string;
  readonly url: string;
  readonly title: string;
  /** When, in milliseconds since the epoch. */
  readonly visitedAt: number;
  readonly favicon: string | null;
}

export const MAX_HISTORY_PAGE = 200;
export const MAX_HISTORY_QUERY_LENGTH = 256;

/**
 * A visit as a place in the list. The list is newest first, and of two visits in the same millisecond the one
 * recorded last comes first, so a time alone does not say where a page ended.
 */
export interface HistoryCursor {
  /** The visit's `visitedAt`. */
  readonly visitedAt: number;
  /** The visit's `id`. */
  readonly id: string;
}

export interface HistoryQuery {
  /** Words to find in titles and addresses. Empty: every visit. */
  readonly text: string;
  /** Only the visits listed after this one. Pass the last entry already shown to get the next page. */
  readonly after?: HistoryCursor;
  /** At most `MAX_HISTORY_PAGE`. */
  readonly limit: number;
}

export interface HistoryPage {
  /** Newest first. */
  readonly entries: readonly HistoryEntry[];
  /** There are older visits that match. */
  readonly more: boolean;
}

/** One address the history index knows. `score` is its frecency: higher means more likely wanted. */
export interface HistoryIndexEntry {
  readonly url: string;
  readonly title: string;
  readonly score: number;
  /** Where the icon of its site is, as the browser has it now. Left out or `null` when none is known. */
  readonly favicon?: string | null;
}

/** How many addresses `history:index` returns at most: enough for suggestions and for the new tab page. */
export const HISTORY_INDEX_SIZE = 2000;
