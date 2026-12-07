import {
  HISTORY_INDEX_SIZE,
  type HistoryEntry,
  type HistoryIndexEntry,
  type HistoryPage,
  type HistoryQuery,
} from '@oriel/contract';
import type { HistoryStore, Visit } from '../services';

/** How many visits the in-memory store keeps. */
const MEMORY_LIMIT = 5000;

/**
 * History kept in memory: what a private window uses (it records nothing, see `createNoHistory`) is even less
 * than this, and the normal profile uses the database-backed store. This one is the reference for what the
 * interface means, and what tests run against.
 */
export function createMemoryHistory(): HistoryStore {
  let visits: readonly HistoryEntry[] = []; // newest first
  let created = 0;
  const listeners = new Set<() => void>();
  const changed = (): void => {
    for (const listener of [...listeners]) {
      listener();
    }
  };

  return {
    record(visit: Visit) {
      const entry: HistoryEntry = {
        id: `v${++created}`,
        url: visit.url,
        title: visit.title || visit.url,
        visitedAt: visit.at,
        favicon: null,
      };
      visits = [entry, ...visits].slice(0, MEMORY_LIMIT);
      changed();
    },
    retitle(url, title) {
      if (title && visits.some((entry) => entry.url === url && entry.title !== title)) {
        visits = visits.map((entry) => (entry.url === url ? { ...entry, title } : entry));
        changed();
      }
    },
    query({ text, before, limit }: HistoryQuery): Promise<HistoryPage> {
      const terms = text.toLowerCase().split(/\s+/).filter(Boolean);
      const matches = visits.filter(
        (entry) =>
          (before === undefined || entry.visitedAt < before) &&
          terms.every((term) => `${entry.title} ${entry.url}`.toLowerCase().includes(term)),
      );
      return Promise.resolve({ entries: matches.slice(0, limit), more: matches.length > limit });
    },
    remove(ids) {
      const before = visits.length;
      visits = visits.filter((entry) => !ids.includes(entry.id));
      if (visits.length !== before) {
        changed();
      }
      return Promise.resolve();
    },
    index(): Promise<readonly HistoryIndexEntry[]> {
      const byUrl = new Map<string, HistoryIndexEntry>();
      for (const entry of visits) {
        const known = byUrl.get(entry.url);
        // Newest first, so the first title seen is the latest, and each visit adds to the score.
        byUrl.set(entry.url, {
          url: entry.url,
          title: known?.title ?? entry.title,
          score: (known?.score ?? 0) + 1,
        });
      }
      return Promise.resolve(
        [...byUrl.values()].sort((a, b) => b.score - a.score).slice(0, HISTORY_INDEX_SIZE),
      );
    },
    sites(since) {
      const origins = new Set<string>();
      for (const entry of visits) {
        if (entry.visitedAt >= since && URL.canParse(entry.url)) {
          const { origin } = new URL(entry.url);
          if (origin !== 'null') {
            origins.add(origin);
          }
        }
      }
      return Promise.resolve([...origins].sort());
    },
    clear(since) {
      const before = visits.length;
      visits = visits.filter((entry) => entry.visitedAt < since);
      if (visits.length !== before) {
        changed();
      }
      return Promise.resolve();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    close: () => undefined,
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
