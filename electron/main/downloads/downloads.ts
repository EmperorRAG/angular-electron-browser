import type { DownloadsState } from '@oriel/contract';
import type { Downloads } from '../services';
import { createStore } from '../store';

/**
 * Downloads are not built yet: nothing is listed and every action does nothing. A download a page starts is
 * handled by Electron's default (a save dialog).
 */
export function createDownloads(): Downloads {
  const store = createStore<DownloadsState>({ items: [] });
  const nothing = (): void => undefined;
  return {
    get: store.get,
    subscribe: store.subscribe,
    watch: nothing,
    pause: nothing,
    resume: nothing,
    cancel: nothing,
    retry: nothing,
    open: nothing,
    show: nothing,
    remove: nothing,
    clear: nothing,
    forget: nothing,
  };
}
