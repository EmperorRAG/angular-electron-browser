import type { Storage } from '../services';
import { createMemoryStorage } from './memory-storage';

/**
 * The browser's storage, in `folder`. Writing to disk is not built yet: everything is kept in memory and is
 * gone when the browser quits.
 */
export function openStorage(_folder: string): Storage {
  return createMemoryStorage();
}
