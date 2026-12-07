import type { HistoryEntry } from '@oriel/contract';
import type { HistoryStore } from '../services';
import {
  createNotifier,
  folded,
  type IndexCandidate,
  keptTitle,
  keptVisit,
  comesAfter,
  NOTIFY_DELAY_MS,
  pageSize,
  pageStart,
  rankedIndex,
  searchTerms,
  visitNumber,
} from './history-rules';

/** How many visits the in-memory store keeps. */
const MEMORY_LIMIT = 5000;

export interface HistoryOptions {
  /** The clock. `index` scores an address by how long ago it was last visited. */
  readonly now?: () => number;
  /** Instead of `NOTIFY_DELAY_MS`. Tests wait less. */
  readonly notifyDelayMs?: number;
}

interface MemoryVisit {
  readonly id: number;
  readonly url: string;
  readonly at: number;
  readonly typed: boolean;
}

/** What is known about an address, whichever of its visits is asked about. */
interface MemoryAddress {
  /** `''` when no visit gave one. */
  readonly title: string;
  readonly folded: string;
  readonly origin: string | null;
}

/**
 * History kept in memory, gone when the browser quits. The normal profile keeps its history in a database
 * (`history-database.ts`) and uses this one when that cannot be opened. It is also the reference for what the
 * interface means: `history-store.spec.ts` holds both stores to the same behaviour.
 */
export function createMemoryHistory(options: HistoryOptions = {}): HistoryStore {
  const now = options.now ?? Date.now;
  const notifier = createNotifier(options.notifyDelayMs ?? NOTIFY_DELAY_MS);
  /** Newest first. Of two visits at the same time, the one recorded last comes first. */
  let visits: readonly MemoryVisit[] = [];
  /** Every address that has a visit, and no other. */
  const addresses = new Map<string, MemoryAddress>();
  let created = 0;
  let closed = false;

  /** Takes `kept` as the visits, and forgets the addresses left without one. */
  function keep(kept: readonly MemoryVisit[]): void {
    visits = kept;
    const visited = new Set(kept.map((visit) => visit.url));
    for (const url of [...addresses.keys()]) {
      if (!visited.has(url)) {
        addresses.delete(url);
      }
    }
  }

  const toEntry = (visit: MemoryVisit): HistoryEntry => ({
    id: String(visit.id),
    url: visit.url,
    title: addresses.get(visit.url)?.title || visit.url,
    visitedAt: visit.at,
    favicon: null,
  });

  return {
    record(visit) {
      const kept = closed ? null : keptVisit(visit);
      if (!kept) {
        return;
      }
      // A visit without a title of its own leaves the address the title it has.
      const title = kept.title || addresses.get(kept.url)?.title || '';
      addresses.set(kept.url, { title, folded: folded(title, kept.url), origin: kept.origin });
      const entry: MemoryVisit = { id: ++created, url: kept.url, at: kept.at, typed: kept.typed };
      const older = visits.findIndex((each) => each.at <= entry.at);
      const place = older < 0 ? visits.length : older;
      const next = [...visits.slice(0, place), entry, ...visits.slice(place)];
      if (next.length > MEMORY_LIMIT) {
        keep(next.slice(0, MEMORY_LIMIT));
      } else {
        visits = next;
      }
      notifier.changed();
    },
    retitle(url, title) {
      const known = closed ? undefined : addresses.get(url);
      const next = keptTitle(title, url);
      if (known && next && next !== known.title) {
        addresses.set(url, { ...known, title: next, folded: folded(next, url) });
        notifier.changed();
      }
    },
    query({ text, after, limit }) {
      const terms = searchTerms(text);
      const start = pageStart(after);
      const size = pageSize(limit);
      const matches = visits.filter((visit) => {
        const words = addresses.get(visit.url)?.folded ?? '';
        return comesAfter(visit, start) && terms.every((term) => words.includes(term));
      });
      return Promise.resolve({
        entries: matches.slice(0, size).map(toEntry),
        more: matches.length > size,
      });
    },
    remove(ids) {
      const gone = new Set(ids.map(visitNumber));
      const kept = visits.filter((visit) => !gone.has(visit.id));
      if (kept.length !== visits.length) {
        keep(kept);
        notifier.changed();
      }
      return Promise.resolve();
    },
    index() {
      const candidates = new Map<string, IndexCandidate>();
      for (const visit of visits) {
        const known = candidates.get(visit.url);
        candidates.set(visit.url, {
          url: visit.url,
          title: addresses.get(visit.url)?.title ?? '',
          visits: (known?.visits ?? 0) + 1,
          typed: (known?.typed ?? 0) + (visit.typed ? 1 : 0),
          // Newest first, so the first visit seen of an address is its last.
          lastVisit: known?.lastVisit ?? visit.at,
        });
      }
      return Promise.resolve(rankedIndex(candidates.values(), now()));
    },
    sites(since) {
      const origins = new Set<string>();
      for (const visit of visits) {
        const origin = visit.at >= since ? addresses.get(visit.url)?.origin : null;
        if (origin) {
          origins.add(origin);
        }
      }
      return Promise.resolve([...origins].sort());
    },
    clear(since) {
      const kept = since <= 0 ? [] : visits.filter((visit) => !(visit.at >= since));
      if (kept.length !== visits.length) {
        keep(kept);
        notifier.changed();
      }
      return Promise.resolve();
    },
    subscribe: notifier.subscribe,
    close() {
      closed = true;
      keep([]);
      notifier.stop();
    },
  };
}

/** A private window's history: nothing is recorded and there is nothing to find. */
export function createNoHistory(): HistoryStore {
  return {
    record: () => undefined,
    retitle: () => undefined,
    query: () => Promise.resolve({ entries: [], more: false }),
    remove: () => Promise.resolve(),
    index: () => Promise.resolve([]),
    sites: () => Promise.resolve([]),
    clear: () => Promise.resolve(),
    subscribe: () => () => undefined,
    close: () => undefined,
  };
}
