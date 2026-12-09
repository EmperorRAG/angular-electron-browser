/**
 * The engine view's preload. It takes the message port main sends and hands it to the page, and does nothing
 * else: the page gets no bridge, and nothing reaches main from it but over that port.
 *
 * Main posts the port once, after the page has loaded. The page takes the first port of the first window
 * message whose data is the channel's name. This file runs sandboxed, so it may import nothing but `electron`
 * and the contract: it holds `ENGINE_PORT_CHANNEL` of `electron/engines/engine-protocol.ts` a second time,
 * and `engine-port.spec.ts` keeps the two the same text.
 */
import { ipcRenderer } from 'electron';

const ENGINE_PORT_CHANNEL = 'engine:port';

ipcRenderer.on(ENGINE_PORT_CHANNEL, (event) => {
  window.postMessage(ENGINE_PORT_CHANNEL, '*', event.ports);
});
