/**
 * The extensions service (plan B1, A.6): which extensions there are, which are on, what each was granted, and
 * their hosts, started at the first event and ended when idle. The rest of main asks it through
 * `ExtensionsService`.
 *
 * Lead commit: a stand-in that holds nothing, wired into the services. P5 writes it.
 */
import type { ExtensionItem } from '@oriel/contract';
import { createStore } from '../store';
import type { ExtensionsService } from './types';

/** What the stand-in is made from; P5 gives the real service its deps. */
export type ExtensionsDeps = Readonly<Record<string, never>>;

/** Lead commit: no extension, and every request answered as if the person had said no. */
export function createExtensions(deps: ExtensionsDeps = {}): ExtensionsService {
  void deps;
  const items = createStore<readonly ExtensionItem[]>([]);
  return {
    get: items.get,
    subscribe: items.subscribe,
    enable: () => Promise.resolve('cancelled'),
    setSwitch: () => Promise.resolve('cancelled'),
    forgetSites: () => undefined,
    restart: () => undefined,
    command: () => undefined,
    deliver: () => Promise.resolve('off'),
    hold: () => () => undefined,
    name: (id) => id,
    holds: () => false,
    site: () => 'ask',
    keepSite: () => undefined,
    listening: () => [],
    close: () => undefined,
    // Stand-ins of part C's lead commit: C2 writes them.
    load: () => Promise.resolve({ kind: 'refused', reason: 'disk' }),
    remove: () => Promise.reject(new Error('extensions:remove: not built yet')),
  };
}
