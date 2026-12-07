/**
 * The window UI's only door to the main process: `window.oriel.invoke` and `window.oriel.on`, limited to the
 * channels the contract lists. Web pages get no preload at all.
 *
 * This file runs sandboxed, so it may import nothing but `electron` (and code the bundler inlines).
 */
import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import {
  EVENT_CHANNELS,
  type EventChannel,
  type Events,
  INVOKE_CHANNELS,
  type OrielBridge,
} from '@oriel/contract';

const invokes: ReadonlySet<string> = new Set(INVOKE_CHANNELS);
const events: ReadonlySet<string> = new Set(EVENT_CHANNELS);

const bridge: OrielBridge = {
  invoke: (channel, ...args) =>
    invokes.has(channel)
      ? ipcRenderer.invoke(channel, args[0])
      : Promise.reject(new Error(`oriel.invoke: unknown channel "${String(channel)}"`)),
  on<K extends EventChannel>(channel: K, listener: (payload: Events[K]) => void): () => void {
    if (!events.has(channel)) {
      throw new Error(`oriel.on: unknown channel "${String(channel)}"`);
    }
    const forward = (_event: IpcRendererEvent, payload: Events[K]): void => listener(payload);
    ipcRenderer.on(`event:${channel}`, forward);
    return () => {
      ipcRenderer.removeListener(`event:${channel}`, forward);
    };
  },
};

contextBridge.exposeInMainWorld('oriel', bridge);
