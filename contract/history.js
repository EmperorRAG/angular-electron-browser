/**
 * Browsing history as the window UI asks for it. History is not a state slice: it can be very long, so the UI
 * asks for a page of it at a time and is told (`invalidate`) when what it holds may be out of date.
 */
export const MAX_HISTORY_PAGE = 200;
export const MAX_HISTORY_QUERY_LENGTH = 256;
/** How many addresses `history:index` returns at most: enough for suggestions and for the new tab page. */
export const HISTORY_INDEX_SIZE = 2000;
