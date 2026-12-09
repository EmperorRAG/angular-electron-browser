import { type Session, session } from 'electron';
import { ORIEL_SCHEME } from '@oriel/contract';
import type { FaviconImage } from '../favicons/favicons';
import { ENGINES_ROOT, UI_ROOT } from '../paths';
import { createEngineProtocolHandler } from './engine-files';
import { placeholderResponse } from './placeholder-protocol';
import { createUiProtocolHandler } from './ui-protocol';

const UI_PARTITION = 'oriel-ui'; // in memory: the UI stores nothing
const ENGINE_PARTITION = 'oriel-engines'; // in memory: the engine stores nothing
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

let engineSession: Session | null = null;

/**
 * The translation engine view's session, made once and the same for every view after. It serves the engine's
 * three files at `oriel://engines/` and nothing else, grants no permission, starts no download, and every
 * request to the network is cancelled: the engine works on text of pages, and has nowhere to send it.
 */
export function createEngineSession(): Session {
  if (engineSession !== null) {
    return engineSession;
  }
  const engines = session.fromPartition(ENGINE_PARTITION);
  engines.protocol.handle(ORIEL_SCHEME, createEngineProtocolHandler(ENGINES_ROOT));
  engines.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  engines.setPermissionCheckHandler(() => false);
  engines.setDevicePermissionHandler(() => false);
  engines.setDisplayMediaRequestHandler((_request, callback) => callback(null));
  engines.setSpellCheckerEnabled(false);
  engines.on('will-download', (event) => event.preventDefault());
  // The engine's content security policy already forbids every connection. This holds if a policy is wrong.
  engines.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (_details, callback) => callback({ cancel: true }),
  );
  engineSession = engines;
  return engines;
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
