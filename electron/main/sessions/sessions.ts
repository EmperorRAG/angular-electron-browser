import { type Session, session } from 'electron';
import { isExtensionId, ORIEL_SCHEME } from '@oriel/contract';
import type { ServedFiles } from '../extensions/types';
import type { FaviconImage } from '../favicons/favicons';
import { ENGINES_ROOT, EXTENSION_HOST_ROOT, UI_ROOT } from '../paths';
import { createEngineProtocolHandler, createReaderProtocolHandler } from './engine-files';
import { createExtensionProtocolHandler } from './extension-files';
import { placeholderResponse } from './placeholder-protocol';
import { createUiProtocolHandler } from './ui-protocol';

const UI_PARTITION = 'oriel-ui'; // in memory: the UI stores nothing
const ENGINE_PARTITION = 'oriel-engines'; // in memory: the engine stores nothing
const READER_PARTITION = 'oriel-reader'; // in memory: the reader stores nothing
const EXTENSION_PARTITION = 'oriel-ext-'; // and the extension's id; in memory: a host keeps nothing on disk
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
 * A hidden view's session in memory, under `partition`: it serves `oriel:` by `handler` alone, grants no
 * permission, starts no download, and every request to the network is cancelled.
 */
export function createHiddenViewSession(
  partition: string,
  handler: (request: Request) => Promise<Response>,
): Session {
  const hidden = session.fromPartition(partition);
  hidden.protocol.handle(ORIEL_SCHEME, handler);
  hidden.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  hidden.setPermissionCheckHandler(() => false);
  hidden.setDevicePermissionHandler(() => false);
  hidden.setDisplayMediaRequestHandler((_request, callback) => callback(null));
  hidden.setSpellCheckerEnabled(false);
  hidden.on('will-download', (event) => event.preventDefault());
  // The engine's content security policy already forbids every connection. This holds if a policy is wrong.
  hidden.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (_details, callback) => callback({ cancel: true }),
  );
  return hidden;
}

let engineSession: Session | null = null;

/**
 * The translation engine view's session, made once and the same for every view after. It serves the engine's
 * three files at `oriel://engines/` and nothing else, grants no permission, starts no download, and every
 * request to the network is cancelled: the engine works on text of pages, and has nowhere to send it.
 */
export function createEngineSession(): Session {
  engineSession ??= createHiddenViewSession(
    ENGINE_PARTITION,
    createEngineProtocolHandler(ENGINES_ROOT),
  );
  return engineSession;
}

let readerSession: Session | null = null;

/**
 * The picture reader view's session, made once and the same for every view after, and never the engine's: so
 * the reader, which decodes pictures of pages, shares no process, storage or channel with the engine, which
 * holds text of every tab. It serves the reader's three files at `oriel://reader/` and nothing else (not the
 * engine's), grants no permission, starts no download, and every request to the network is cancelled.
 */
export function createReaderSession(): Session {
  readerSession ??= createHiddenViewSession(
    READER_PARTITION,
    createReaderProtocolHandler(ENGINES_ROOT),
  );
  return readerSession;
}

const extensionSessions = new Map<string, Session>();

/**
 * Extension `id`'s host session, made once for each id and the same for every host of it after, whatever
 * `served` a later call gives: the partition `oriel-ext-<id>`, in memory. Chromium never shares a renderer
 * process between storage partitions, so each extension's host has a process of its own and shares no storage
 * with another extension's, the engine's or the reader's. It serves `oriel://ext-host/` alone: Oriel's page and
 * scripts, and the extension's files from the bytes `served()` holds (`extension-files.ts`); it grants no
 * permission, starts no download, and every request over `http`, `https`, `ws` and `wss` is cancelled. That
 * does not make a host without network: what is left open is said in `CLAUDE.md`, as for the engine view.
 * An id that is not an extension's (`isExtensionId`) is refused with a thrown error.
 */
export function createExtensionSession(id: string, served: () => ServedFiles | null): Session {
  if (!isExtensionId(id)) {
    throw new Error('Not an extension id.');
  }
  let made = extensionSessions.get(id);
  if (made === undefined) {
    made = createHiddenViewSession(
      `${EXTENSION_PARTITION}${id}`,
      createExtensionProtocolHandler(EXTENSION_HOST_ROOT, served),
    );
    extensionSessions.set(id, made);
  }
  return made;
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
