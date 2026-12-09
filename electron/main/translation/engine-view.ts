/**
 * The translation engine's view: Electron's parts of it. One `WebContentsView` that is never added to a window,
 * sandboxed, without Node, with the engine's preload, in the engine's own session (`createEngineSession`). It
 * loads `oriel://engines/engine.html`, goes nowhere else and opens nothing. Main hands it one end of a message
 * port, and from then on the port is all there is between them: what the view says goes, unread, to the
 * client (`engine-client.ts`), which reads it through `isFromEngine`.
 *
 * The rules (which names are served, the policy, the channel) are in `sessions/engine-files.ts`.
 *
 * Nothing of Electron's holds a view that no window holds: unheld, a collection destroys its web contents
 * under the link. So each view is held here, with its contents and main's end of the port, from the moment it
 * is made until its link ends or its process is gone (`heldEngineViews`).
 */
import {
  type MessagePortMain,
  MessageChannelMain,
  type WebContents,
  WebContentsView,
} from 'electron';
import type { ToEngine } from '../../engines/engine-protocol';
import { ENGINE_PRELOAD_PATH } from '../paths';
import { ENGINE_PAGE_URL, ENGINE_PORT_CHANNEL } from '../sessions/engine-files';
import { createEngineSession } from '../sessions/sessions';
import type { EngineLink } from './types';

/** What one engine view needs kept alive. The engine's session is held by `createEngineSession` itself. */
interface HeldView {
  readonly view: WebContentsView;
  readonly contents: WebContents;
  readonly port: MessagePortMain;
}

/** The engine views open now. */
const held = new Set<HeldView>();

/** How many engine views are held now: one for each link that has not ended and whose view is not gone. */
export const heldEngineViews = (): number => held.size;

/** Opens a new engine view and its port. Rejects when the page does not load; the view is then closed. */
export async function openEngineView(): Promise<EngineLink> {
  const view = new WebContentsView({
    webPreferences: {
      session: createEngineSession(),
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

  const close = (): void => {
    if (!contents.isDestroyed()) {
      contents.close();
    }
  };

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
    await contents.loadURL(ENGINE_PAGE_URL);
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
    post(message: ToEngine) {
      port.postMessage(message);
    },
    listen(heard) {
      if (listening) {
        return;
      }
      listening = true;
      port.on('message', (event) => {
        heard(event.data);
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
