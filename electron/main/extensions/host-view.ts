/**
 * An extension's host view: one `WebContentsView` in no window for each running extension, made as the engine
 * view is (`openHiddenView`), in a session of its own (`oriel-ext-<id>`), serving `oriel://ext-host/` from the
 * bytes main checked. Electron's part: not pure.
 *
 * Lead commit: the signatures, with a host that never opens. P4 writes it.
 */
import type { HostLink, ServedFiles } from './types';

/** How many extension host views are held now. Lead commit: none. */
export function heldExtensionViews(): number {
  return 0;
}

/** Opens the host view of extension `id`, which serves `files` at `oriel://ext-host/ext/`. Lead commit: rejects. */
export function openExtensionHost(id: string, files: ServedFiles): Promise<HostLink> {
  void files;
  return Promise.reject(new Error(`openExtensionHost: no host for ${id} in the lead commit`));
}
