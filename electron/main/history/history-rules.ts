/**
 * What both history stores agree on: which visits are kept and in what form, how a search is read, and how
 * listeners are told. Pure, so that the store in memory and the one in a database cannot drift apart.
 */
import {
  HISTORY_INDEX_SIZE,
  type HistoryCursor,
  type HistoryIndexEntry,
  MAX_HISTORY_PAGE,
  MAX_HISTORY_QUERY_LENGTH,
} from '@oriel/contract';
import type { Visit } from '../services';
import { frecency } from './frecency';

/**
 * A longer address is not kept. A page chooses its own address, and may change it many times a second, so the
 * space one visit can take has to have an end; almost every real address is far shorter.
 */
export const MAX_RECORDED_URL_LENGTH = 2048;
export const MAX_RECORDED_TITLE_LENGTH = 1024;
/** Visits older than this are dropped when the store opens. */
export const HISTORY_KEPT_MS = 365 * 24 * 60 * 60 * 1000;
/** How long listeners wait to be told of a change, so that a burst of changes tells them once. */
export const NOTIFY_DELAY_MS = 100;

/** The latest time a JavaScript date can hold. */
const LATEST_TIME = 8.64e15;
/** Pages on the web or on disk. Nothing else belongs in history, whoever asks for it to be recorded. */
const RECORDED_ADDRESS = /^(?:https?|file):/i;
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f-\u009f]+/g;
const HAS_CONTROL_OR_SPACE = /[\s\u0000-\u001f\u007f-\u009f]/;

/** A visit in the form both stores keep. */
export interface KeptVisit {
  readonly url: string;
  /** `''` when the page gave none. */
  readonly title: string;
  readonly typed: boolean;
  /** A whole number of milliseconds since the epoch. */
  readonly at: number;
  /** `https://example.com`, or `null` for an address without an origin of its own (a file). */
  readonly origin: string | null;
}

/** Whether an address read back from where it was kept is one that could have been recorded. */
export function isRecordedAddress(url: string): boolean {
  return RECORDED_ADDRESS.test(url);
}

/**
 * Whether a site read back from where it was kept is one a recorded visit could have given: the origin of a page
 * on the web, written as an origin is. "Clear browsing data" clears the storage of these, so nothing else may pass.
 */
export function isRecordedOrigin(text: string): boolean {
  const url = typeof text === 'string' && text.length <= MAX_RECORDED_URL_LENGTH && URL.parse(text);
  return !!url && (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === text;
}

/** `text`, no longer than `max`, and never ending in the middle of a character that takes two code units. */
function cut(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  const last = text.charCodeAt(max - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max);
}

/**
 * A title as it is kept: on one line, without control characters, of a bounded length. A title that only repeats
 * the address says nothing, and counts as none.
 */
export function keptTitle(title: unknown, url: string): string {
  if (typeof title !== 'string') {
    return '';
  }
  const clean = cut(title.replace(CONTROL_CHARACTERS, ' ').trim(), MAX_RECORDED_TITLE_LENGTH);
  return clean === url ? '' : clean;
}

/** The visit as it is kept, or `null` when it is not one to keep. Never throws, whatever it is given. */
export function keptVisit(visit: Visit): KeptVisit | null {
  if (typeof visit !== 'object' || visit === null) {
    return null;
  }
  const { url, at } = visit;
  if (
    typeof url !== 'string' ||
    url.length === 0 ||
    url.length > MAX_RECORDED_URL_LENGTH ||
    HAS_CONTROL_OR_SPACE.test(url) ||
    !isRecordedAddress(url) ||
    !URL.canParse(url)
  ) {
    return null;
  }
  if (typeof at !== 'number' || !(at >= 0 && at <= LATEST_TIME)) {
    return null;
  }
  const { origin } = new URL(url);
  return {
    url,
    title: keptTitle(visit.title, url),
    typed: visit.typed === true,
    at: Math.round(at),
    origin: origin === 'null' ? null : origin,
  };
}

/** What a search looks through: the title and the address, in lower case. */
export function folded(title: string, url: string): string {
  return `${title} ${url}`.toLowerCase();
}

/** The words of a search, in lower case, each one once. Every one of them has to be found. */
export function searchTerms(text: string): readonly string[] {
  if (typeof text !== 'string') {
    return [];
  }
  const words = text.slice(0, MAX_HISTORY_QUERY_LENGTH).toLowerCase().split(/\s+/).filter(Boolean);
  return [...new Set(words)];
}

/** How many visits a page of results may hold: what was asked for, between 1 and `MAX_HISTORY_PAGE`. */
export function pageSize(limit: number): number {
  return Math.min(MAX_HISTORY_PAGE, Math.max(1, Math.floor(limit) || 1));
}

/** A place in the list of visits: a time, and among the visits of that time the number of one of them. */
export interface PageStart {
  readonly at: number;
  readonly id: number;
}

/**
 * Where a page of results starts: after the visit `after` names. Without one, or with one whose time is no time
 * at all, the page starts at the newest visit. An id that no store gave out names no visit, and the page then
 * starts after every visit of that millisecond.
 */
export function pageStart(after: HistoryCursor | undefined): PageStart {
  const at = after?.visitedAt;
  return after === undefined || typeof at !== 'number' || Number.isNaN(at)
    ? { at: Infinity, id: Infinity }
    : { at, id: visitNumber(after.id) ?? 0 };
}

/**
 * Whether a visit is listed after the place a page starts at. The list is newest first, and of two visits in
 * the same millisecond the one recorded last, which has the higher number, comes first.
 */
export function comesAfter(visit: PageStart, start: PageStart): boolean {
  return visit.at < start.at || (visit.at === start.at && visit.id < start.id);
}

/** The number a visit's id stands for, or `null` when the text is not an id a store gave out. */
export function visitNumber(id: string): number | null {
  if (typeof id !== 'string' || !/^[1-9][0-9]{0,15}$/.test(id)) {
    return null;
  }
  const number = Number(id);
  return Number.isSafeInteger(number) ? number : null;
}

/** What is known about an address when the index is made. */
export interface IndexCandidate {
  readonly url: string;
  /** `''` when the address has none. */
  readonly title: string;
  readonly visits: number;
  readonly typed: number;
  readonly lastVisit: number;
}

/**
 * The index: the addresses most likely to be wanted again, best first, `HISTORY_INDEX_SIZE` at most. Of two with
 * the same score the one visited last comes first, then the one whose address sorts first, so that the order is
 * the same every time.
 */
export function rankedIndex(
  candidates: Iterable<IndexCandidate>,
  now: number,
): readonly HistoryIndexEntry[] {
  return [...candidates]
    .map((each) => ({ each, score: frecency(each, now) }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.each.lastVisit - a.each.lastVisit ||
        (a.each.url < b.each.url ? -1 : 1),
    )
    .slice(0, HISTORY_INDEX_SIZE)
    .map(({ each, score }) => ({ url: each.url, title: each.title || each.url, score }));
}

export interface Notifier {
  /** Calls `listener` after changes. Returns a function that stops it. */
  subscribe(listener: () => void): () => void;
  /** Something changed. Listeners are told soon, once for all the changes of a burst. */
  changed(): void;
  /** Nobody is told anything any more. */
  stop(): void;
}

export function createNotifier(delayMs: number): Notifier {
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  function tell(): void {
    timer = undefined;
    // A listener may unsubscribe, or subscribe another, while it is being told.
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        // Nobody is above this call to catch it, and one listener must not cost the others their turn.
        console.error('Oriel: a listener of the history failed.', error);
      }
    }
  }

  return {
    subscribe(listener) {
      if (stopped) {
        return () => undefined;
      }
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    changed() {
      if (!stopped && listeners.size > 0) {
        timer ??= setTimeout(tell, delayMs);
      }
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      timer = undefined;
      listeners.clear();
    },
  };
}
