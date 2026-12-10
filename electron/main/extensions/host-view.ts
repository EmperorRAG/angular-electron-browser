/**
 * An extension's host view: one `WebContentsView` in no window for each running extension, made as the engine
 * view is (`openHiddenView`), in a session of its own (`oriel-ext-<id>`), serving `oriel://ext-host/` from the
 * bytes main checked. Electron's part: not pure.
 *
 * The view is sandboxed, without Node, with the engine's preload, which hands the page main's port on
 * `'engine:port'` (`HOST_PORT_CHANNEL`); it keeps WebRTC off UDP, and it is not a view without network: what is
 * left open is said in `CLAUDE.md`, as for the engine view. Main never listens to its console.
 */
import { isExtensionId } from '@oriel/contract';
import type { ToHost } from '../../extension-host/ext-protocol';
import { EXTENSION_HOST_URL } from '../sessions/extension-files';
import { createExtensionSession } from '../sessions/sessions';
import { type HeldView, openHiddenView } from '../translation/engine-view';
import type { HostLink, ServedFiles } from './types';

/** The bytes each extension's host serves now, by the extension's id. Its session reads them here. */
const served = new Map<string, ServedFiles>();

/** The host views open now, of every extension. */
const held = new Set<HeldView>();

/** How many extension host views are held now. */
export function heldExtensionViews(): number {
  return held.size;
}

/** Opens the host view of extension `id`, which serves `files` (the bytes main checked) at `oriel://ext-host/ext/`. */
export async function openExtensionHost(id: string, files: ServedFiles): Promise<HostLink> {
  // An id that is not an extension's touches nothing: no set is put in place for it and no view is made.
  if (!isExtensionId(id)) {
    throw new Error('Not an extension id.');
  }
  // This host's own entry, a new object whatever `files` is: the set is in place before the page loads, and taken
  // away when this host is over, unless a newer host of the same extension has put its own in place since, even
  // one given the very same `files`.
  const mine: ServedFiles = { background: files.background, files: files.files };
  const letGo = (): void => {
    if (served.get(id) === mine) {
      served.delete(id);
    }
  };
  served.set(id, mine);
  let link: HostLink;
  try {
    link = await openHiddenView<ToHost>({
      session: () => createExtensionSession(id, () => served.get(id) ?? null),
      url: EXTENSION_HOST_URL,
      held,
    });
  } catch (error) {
    letGo();
    throw error;
  }
  void link.gone.then(letGo);
  return {
    post: (message) => {
      link.post(message);
    },
    listen: (heard) => {
      link.listen(heard);
    },
    gone: link.gone,
    end: () => {
      link.end();
      letGo();
    },
  };
}
