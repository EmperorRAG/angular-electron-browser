import type { HistoryStore, Storage } from '../services';
import { createMemoryHistory } from './history-store';

/**
 * The normal profile's history. The database is not built yet: visits are kept in memory and are gone when the
 * browser quits.
 */
export function openHistory(_storage: Storage): HistoryStore {
  return createMemoryHistory();
}
