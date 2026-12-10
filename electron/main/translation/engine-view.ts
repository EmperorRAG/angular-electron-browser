/**
 * The hidden views: Electron's parts of them. Three kinds, made by one function (`openHiddenView`): the
 * translation engine's view and the picture reader's, here, and an extension's host, whose kind is
 * `extensions/host-view.ts`'s. Each is one `WebContentsView` that is never added to a window, sandboxed, without
 * Node, with the engine's preload, in a session of its own kind (`createEngineSession`, `createReaderSession`,
 * `createExtensionSession`): the engine's loads `oriel://engines/engine.html`, the reader's
 * `oriel://reader/reader.html`, a host `oriel://ext-host/host.html`, and none goes anywhere else or opens
 * anything. Main hands the view one end of a message port, and from then on the port is all there is between
 * them: what the view says goes, unread, to its client (`engine-client.ts`, `pictures/reader-client.ts`,
 * `extensions/host-client.ts`), which reads it through its guard. None of them is a view without network: what
 * is left open to a script of its page, and to a renderer taken over whole, is said in `CLAUDE.md`.
 *
 * The rules (which names are served, the policy, the channel) are in `sessions/engine-files.ts` and
 * `sessions/extension-files.ts`.
 *
 * Nothing of Electron's holds a view that no window holds: unheld, a collection destroys its web contents
 * under the link. So each view is held here, with its contents and main's end of the port, from the moment it
 * is made until its link ends or its process is gone (`heldEngineViews`, `heldReaderViews`).
 */
import {
  type MessagePortMain,
  MessageChannelMain,
  type Session,
  type WebContents,
  WebContentsView,
} from 'electron';
import type { ToEngine } from '../../engines/engine-protocol';
import type { ToReader } from '../../engines/reader-protocol';
import { ENGINE_PRELOAD_PATH } from '../paths';
import { ENGINE_PAGE_URL, ENGINE_PORT_CHANNEL, READER_PAGE_URL } from '../sessions/engine-files';
import { createEngineSession, createReaderSession } from '../sessions/sessions';
import type { ReaderLink } from './pictures/types';
import type { EngineLink } from './types';

/** What one hidden view needs kept alive. Its session is held by the function that made it. */
export interface HeldView {
  readonly view: WebContentsView;
  readonly contents: WebContents;
  readonly port: MessagePortMain;
}

/** One kind of hidden view: its session, its page, and the views of it open now. */
export interface ViewKind {
  session(): Session;
  readonly url: string;
  readonly held: Set<HeldView>;
}

/**
 * A link to a hidden view, whose messages are `M`. `listen` hands on each message's data and the number of
 * ports it carried; main closes those ports, and keeps none.
 */
export interface Link<M> {
  post(message: M): void;
  listen(heard: (data: unknown, ports: number) => void): void;
  readonly gone: Promise<void>;
  end(): void;
}

const ENGINE: ViewKind = { session: createEngineSession, url: ENGINE_PAGE_URL, held: new Set() };
const READER: ViewKind = { session: createReaderSession, url: READER_PAGE_URL, held: new Set() };

/** How many engine views are held now: one for each link that has not ended and whose view is not gone. */
export const heldEngineViews = (): number => ENGINE.held.size;

/** How many reader views are held now, counted as the engine's are. */
export const heldReaderViews = (): number => READER.held.size;

/** Opens a new engine view and its port. Rejects when the page does not load; the view is then closed. */
export function openEngineView(): Promise<EngineLink> {
  return openHiddenView<ToEngine>(ENGINE);
}

/**
 * Opens a new picture reader view and its port, as an engine view is opened but in the reader's own session
 * and at its own page. Rejects when the page does not load; the view is then closed.
 */
export function openReaderView(): Promise<ReaderLink> {
  return openHiddenView<ToReader>(READER);
}

/**
 * Opens a hidden view of `kind` and its port: the one maker of the hidden views. Rejects when the page does not
 * load; the view is then closed.
 */
export async function openHiddenView<M>(kind: ViewKind): Promise<Link<M>> {
  const view = new WebContentsView({
    webPreferences: {
      session: kind.session(),
      preload: ENGINE_PRELOAD_PATH,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webviewTag: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      navigateOnDragDrop: false,
      spellcheck: false,
      safeDialogs: true,
      disableDialogs: true,
      autoplayPolicy: 'document-user-activation-required',
    },
  });
  const contents = view.webContents;

  // The page is one document for the life of the view. The window-open handler and `<webview>` are refused for
  // every web contents already (`security/web-contents-guard.ts`); they are refused here again, for this one.
  contents.on('will-navigate', (event) => {
    event.preventDefault();
  });
  contents.on('will-frame-navigate', (event) => {
    event.preventDefault();
  });
  contents.on('will-redirect', (event) => {
    event.preventDefault();
  });
  contents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  // The session cancels every request and the policy forbids every connection, but WebRTC passes neither: its
  // packets go from the network service's own sockets. This policy, set before the page loads, makes the page's
  // WebRTC gather no candidate over UDP, so a script of the page sends no STUN or TURN packet over UDP. It does
  // not stop TURN over TCP, and it is one of the renderer's own preferences, so a renderer taken over whole need
  // not keep to it (`CLAUDE.md`, the hidden views).
  contents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');

  const close = (): void => {
    if (!contents.isDestroyed()) {
      contents.close();
    }
  };

  const { held } = kind;
  const { port1: port, port2: theirs } = new MessageChannelMain();
  const kept: HeldView = { view, contents, port };
  held.add(kept);
  const gone = new Promise<void>((resolve) => {
    contents.once('render-process-gone', () => {
      resolve();
    });
    contents.once('destroyed', () => {
      resolve();
    });
    port.once('close', () => {
      resolve();
    });
  });
  // A view whose process has ended is no use to anyone: it is closed with its port, and let go.
  void gone.then(() => {
    held.delete(kept);
    port.close();
    close();
  });

  try {
    await contents.loadURL(kind.url);
  } catch (error) {
    held.delete(kept);
    port.close();
    theirs.close();
    close();
    throw error;
  }
  // A view that was never attached starts hidden, and Chromium gives a hidden page few turns of work.
  contents.setBackgroundThrottling(false);
  contents.postMessage(ENGINE_PORT_CHANNEL, null, [theirs]);

  let listening = false;
  return {
    post(message: M) {
      port.postMessage(message);
    },
    listen(heard) {
      if (listening) {
        return;
      }
      listening = true;
      port.on('message', (event) => {
        // A port that a page sent is never kept by main: each is closed, and only their number is told.
        for (const sent of event.ports) {
          sent.close();
        }
        heard(event.data, event.ports.length);
      });
      port.start();
    },
    gone,
    end() {
      held.delete(kept);
      port.close();
      close();
    },
  };
}
