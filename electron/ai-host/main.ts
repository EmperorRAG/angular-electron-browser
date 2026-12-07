/**
 * The AI host's entry: a utility process that the main process starts, and the only process that touches the
 * model. Electron's hook for a language model takes such a process (`session.registerLocalAIHandler`), and
 * pages reach it through Chromium's own Prompt API: no preload, no channel of Oriel's.
 *
 * This file binds Electron's parts to `host.ts`, where the rules are. It logs nothing: what pages send and
 * what the model writes stay in this process's memory and go nowhere else.
 */
import { LanguageModelUtility, localAIHandler } from 'electron';
import type { Engine } from './engine';
import { createScriptedEngine } from './engine-scripted';
import { createHost } from './host';

/** Main asks for the engine that answers by rule with this argument. The end-to-end tests run with it. */
const SCRIPTED = '--oriel-ai-engine=scripted';

/**
 * No engine: its own code "cannot run here", which main shows in Settings as it is.
 * The engine that runs a real model takes this one's place.
 */
function createAbsentEngine(): Engine {
  const absent = (): Promise<never> => Promise.reject(new Error('ai-host: no engine'));
  return {
    start: absent,
    load: absent,
    unload: () => Promise.resolve(),
    count: absent,
    generate: absent,
  };
}

// A packaged Oriel runs from its archive, and there nobody is answered by rule, whatever was asked for. Main
// does not ask for it in a packaged app either: this is the second lock on the same door.
const packaged = __dirname.includes('.asar');
const scripted = !packaged && process.argv.includes(SCRIPTED);

const port = process.parentPort;
const host = createHost({
  engine: scripted ? createScriptedEngine() : createAbsentEngine(),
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
