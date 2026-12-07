import { type Session, session } from 'electron';
import { ORIEL_SCHEME } from '@oriel/contract';
import type { FaviconImage } from '../favicons/favicons';
import { UI_ROOT } from '../paths';
import { placeholderResponse } from './placeholder-protocol';
import { createUiProtocolHandler } from './ui-protocol';

const UI_PARTITION = 'oriel-ui'; // in memory: the UI stores nothing
const BROWSING_PARTITION = 'persist:oriel-browsing';
let privateSessions = 0;

/**
 * The window UI's own session. It serves `oriel://chrome/`, site icons included (`favicon` looks one up by its
 * key), and nothing reaches the network from it.
 */
export function createUiSession(favicon: (key: string) => Promise<FaviconImage | null>): Session {
  const ui = session.fromPartition(UI_PARTITION);
  ui.protocol.handle(ORIEL_SCHEME, createUiProtocolHandler(UI_ROOT, favicon));
  ui.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  ui.setPermissionCheckHandler(() => false);
  ui.setDevicePermissionHandler(() => false);
  // The UI's content security policy already forbids every connection. This holds if a policy is ever wrong.
  ui.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (_details, callback) => callback({ cancel: true }),
  );
  return ui;
}

/**
 * Where web pages live: cookies, cache and storage. The normal one is kept on disk. A private one is a fresh
 * partition held in memory, so nothing of it is left once its windows have closed.
 */
export function createBrowsingSession(isPrivate: boolean): Session {
  const browsing = session.fromPartition(
    isPrivate ? `oriel-private-${++privateSessions}` : BROWSING_PARTITION,
  );
  // Oriel's own pages are drawn by the window UI; the tab only needs an entry in its history for them.
  browsing.protocol.handle(ORIEL_SCHEME, placeholderResponse);
  return browsing;
}
