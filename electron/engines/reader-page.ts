/**
 * The picture reader's page (`oriel://reader/reader.html`): the reader, in a sandboxed view that is never shown,
 * in a session of its own. `reader.html` loads this one module, which brings in ONNX Runtime's own file
 * (`./ort.js`, served beside it) only when main starts the real reader.
 *
 * The preload hands the page one message port from main, as it does the engine's. Every message on it is read
 * through `isToReader` (`reader-core.ts`), and answered with the `FromReader` messages. A `start` with the
 * binary imports ONNX Runtime, hands it the binary's bytes (so it fetches none), keeps it on this one thread
 * without a worker of its own (the policy allows none) and silent, and makes the backend that runs the real
 * models (`reader-ort.ts`), whose start runs the self-test. A picture is decoded here, in Chromium's sandbox:
 * straight to its reading size, drawn on a canvas that never joins the document, its pixels read, the bitmap
 * closed. The page marks its document with `data-state` (`starting`, `ready` or `failed`), which the tests
 * read. It logs nothing.
 */
import { ENGINE_PORT_CHANNEL } from './engine-protocol';
import type { ReaderBackend, ReaderImage } from './reader-backend';
import { createReaderCore } from './reader-core';
import { createOrtBackend } from './reader-ort';
import type { PictureMime } from './reader-protocol';
import { createScriptedReader } from './reader-scripted';

const root = document.documentElement;
root.dataset['state'] = 'starting';

let port: MessagePort | null = null;

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * A picture's bytes decoded to `width` by `height` pixels, on white: a picture's transparent parts read as the
 * page they usually lie on. `null` when it does not decode.
 */
async function decode(
  bytes: Uint8Array,
  mime: PictureMime,
  width: number,
  height: number,
): Promise<ReaderImage | null> {
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: mime }), {
      resizeWidth: width,
      resizeHeight: height,
      resizeQuality: 'high',
    });
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d', { willReadFrequently: true, alpha: false });
    if (context === null) {
      return null;
    }
    context.fillStyle = '#fff';
    context.fillRect(0, 0, width, height);
    context.drawImage(bitmap, 0, 0, width, height);
    return { width, height, data: context.getImageData(0, 0, width, height).data };
  } catch {
    return null;
  } finally {
    bitmap?.close();
  }
}

/**
 * ONNX Runtime on `wasm`, the pinned binary main sent: imported from beside this page only now, set up before
 * anything of it runs, and the backend made with it. Rejects when the file does not load.
 */
async function startOrt(wasm: Uint8Array): Promise<ReaderBackend> {
  const ort = await import('./ort.js');
  ort.env.wasm.wasmBinary = wasm;
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.logLevel = 'fatal';
  return createOrtBackend(ort);
}

const core = createReaderCore({
  ort: startOrt,
  scripted: () => createScriptedReader(wait),
  decode,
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
  port.onmessage = (message) => {
    core.heard(message.data);
  };
}

window.addEventListener('message', takePort);
