/**
 * The engine view's preload. It takes the one message port main sends and hands it to the page, and does
 * nothing else: the page gets no bridge, and nothing reaches main from it but over that port.
 *
 * Main sends the port with `webContents.postMessage(PORT_CHANNEL, null, [port])` once the page has loaded.
 * This file runs sandboxed, so it may import nothing but `electron`.
 */
import { ipcRenderer } from 'electron';

/** The channel main sends the port on. */
const PORT_CHANNEL = 'engine:port';
/** What the page takes the port with. The same text is in `electron/engines/engine-page.ts`. */
const PORT_MESSAGE = 'oriel-engine-port';

ipcRenderer.once(PORT_CHANNEL, (event) => {
  window.postMessage(PORT_MESSAGE, window.location.origin, event.ports);
});
