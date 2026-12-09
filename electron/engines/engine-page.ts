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
import { createScriptedEngine } from './scripted';

/** What the preload posts with the port. The same text is in `electron/preload/engine-preload.ts`. */
const PORT_MESSAGE = 'oriel-engine-port';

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

/** Takes the one port the preload hands over, from this window itself, and nothing after it. */
function takePort(event: MessageEvent): void {
  const [given] = event.ports;
  if (
    event.source !== window ||
    event.data !== PORT_MESSAGE ||
    event.ports.length !== 1 ||
    given === undefined
  ) {
    return;
  }
  window.removeEventListener('message', takePort);
  port = given;
  // Setting the handler starts the port.
  port.onmessage = (message) => core.heard(message.data);
}

window.addEventListener('message', takePort);
