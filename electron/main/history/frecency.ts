/**
 * How likely a page is to be wanted again, from how often and how recently it was visited. Pure: the history store
 * passes the clock in.
 */

export interface VisitStats {
  /** How many times the page was visited. */
  readonly visits: number;
  /** How many of those visits started with its address typed in the address bar. */
  readonly typed: number;
  /** When the page was last visited, in milliseconds since the epoch. */
  readonly lastVisit: number;
}

/** A page loses half of its frecency for every thirty days since its last visit. */
export const FRECENCY_HALF_LIFE_MS = 30 * 24 * 60 * 60 * 1000;
/** The frecency of a page reached once, just now, by following a link. */
export const FRECENCY_OF_ONE_VISIT = 100;
/** Typing an address is asking for that page, so a typed visit counts as this many visits by link. */
const TYPED_VISIT_WEIGHT = 4;

/**
 * The frecency of a page at the time `now` (milliseconds since the epoch): a whole number, 0 or more.
 *
 * `100 × √(visits + 3 × typed) × 0.5 ^ (age ÷ 30 days)`, rounded to the nearest whole number:
 * - it grows with the visits, each visit adding less than the one before (the square root);
 * - a typed visit counts as four visits, and no more visits count as typed than there were;
 * - it halves for every thirty days since the last visit. A last visit in the future counts as made now.
 *
 * No visits give 0, and so do counts and times that are not numbers.
 */
export function frecency(stats: VisitStats, now: number): number {
  const visits = countOf(stats.visits);
  const typed = Math.min(countOf(stats.typed), visits);
  const age = Math.max(0, now - stats.lastVisit);
  if (visits === 0 || Number.isNaN(age)) {
    return 0;
  }
  const weighed = visits + (TYPED_VISIT_WEIGHT - 1) * typed;
  return Math.round(
    FRECENCY_OF_ONE_VISIT * Math.sqrt(weighed) * 0.5 ** (age / FRECENCY_HALF_LIFE_MS),
  );
}

/** A count that can be reckoned with: nothing below zero, nothing that is not a number, nothing endless. */
function countOf(value: number): number {
  return value > 0 ? Math.min(value, Number.MAX_SAFE_INTEGER) : 0;
}
