/**
 * The AI host's entry: a utility process that the main process starts, and the only process that touches the
 * model. Electron's hook for a language model takes such a process (`session.registerLocalAIHandler`), and
 * pages reach it through Chromium's own Prompt API: no preload, no channel of Oriel's.
 *
 * This file binds Electron's parts to `host.ts`, where the rules are. It logs nothing: what pages send and
 * what the model writes stay in this process's memory and go nowhere else.
 */
import { LanguageModelUtility, localAIHandler } from 'electron';
import { randomInt } from 'node:crypto';
import path from 'node:path';
import { createLlamaEngine } from './engine-llama';
import { createScriptedEngine } from './engine-scripted';
import { createHost } from './host';
import { NATIVE_LIST, verifyNative } from './native-check';
import { SCRIPTED_ENGINE_ARGUMENT } from './protocol';

/** The archive a packaged Oriel runs from, as it ends the path of the app's root. */
const ARCHIVE = /\.asar$/;

// This file lies in `electron/` under the app's root, which in a packaged Oriel is the archive.
const root = path.dirname(__dirname);
const packaged = ARCHIVE.test(root);
// A packaged Oriel answers nobody by rule, whatever was asked for. Main does not ask for it in a packaged app
// either: this is the second lock on the same door.
const scripted = !packaged && process.argv.includes(SCRIPTED_ENGINE_ARGUMENT);

/**
 * The engine that runs a real model. Its library stays out of this file's bundle and is loaded from
 * `node_modules` when the engine starts. In a packaged Oriel the library's native files lie beside the
 * archive, and are held to the list inside it before one of them is loaded.
 */
const real = (): ReturnType<typeof createLlamaEngine> =>
  createLlamaEngine({
    library: () => import('node-llama-cpp'),
    verify: packaged
      ? () => verifyNative({ list: path.join(__dirname, NATIVE_LIST), root: `${root}.unpacked` })
      : () => Promise.resolve(),
    seed: () => randomInt(2 ** 32),
    platform: process.platform,
  });

// The library leaves a promise or two unwaited-for. One of them failing must not end this process: whichever
// site is being answered at that moment would be held to account for it. Nor is it written anywhere.
process.on('unhandledRejection', () => undefined);

const port = process.parentPort;
const host = createHost({
  engine: scripted ? createScriptedEngine() : real(),
  Base: LanguageModelUtility,
  post: (message) => port.postMessage(message),
  after: (ms, then) => {
    const timer = setTimeout(then, ms);
    return () => clearTimeout(timer);
  },
});

// First, and at once: Electron keeps only a few calls of pages for a host that has not set its handler yet.
localAIHandler.setPromptAPIHandler((details) => host.modelFor(details));
port.on('message', (event) => host.receive(event.data));
void host.start();
