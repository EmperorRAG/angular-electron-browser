/**
 * The engine view's page (`oriel://engines/engine.html`): the translation engine, in a sandboxed view that is
 * never shown. `engine.html` loads Mozilla's `bergamot-translator.js` first, then this script.
 *
 * The preload hands the page one message port from main. Every message on it is read through `isToEngine`
 * (`engine-core.ts`), and answered with the `FromEngine` messages. The page marks its document with
 * `data-state` (`starting`, `ready` or `failed`), which the tests read. It logs nothing.
 */
import { startBergamot } from './bergamot-engine';
import { createEngineCore } from './engine-core';
import { ENGINE_PORT_CHANNEL } from './engine-protocol';
import { createScriptedEngine } from './scripted';

const root = document.documentElement;
root.dataset['state'] = 'starting';

let port: MessagePort | null = null;

const core = createEngineCore({
  bergamot: startBergamot,
  scripted: () =>
    createScriptedEngine(
      (ms) =>
        new Promise((resolve) => {
          setTimeout(resolve, ms);
        }),
    ),
  post: (message) => port?.postMessage(message),
  mark: (state) => {
    root.dataset['state'] = state;
  },
});

/**
 * Takes the port the preload hands over: the first port of the first message from this window itself whose
 * data is the channel's name. Every other message, and every one after it, is ignored.
 */
function takePort(event: MessageEvent): void {
  const given = event.ports[0];
  if (event.source !== window || event.data !== ENGINE_PORT_CHANNEL || given === undefined) {
    return;
  }
  window.removeEventListener('message', takePort);
  port = given;
  // Setting the handler starts the port.
  port.onmessage = (message) => core.heard(message.data);
}

window.addEventListener('message', takePort);
