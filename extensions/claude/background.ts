/**
 * The Claude extension's background module: it holds sessions (a client's tabs and the frame of its last
 * screenshot) and turns the tool calls of its endpoint's clients into `oriel.automation` calls. It registers its
 * listeners and returns: nothing of `oriel` is called until an event comes.
 *
 * `oriel` is the global that `electron/extension-host/oriel.d.ts` declares, through this worker's tsconfig.
 */
import { createClaude } from './claude';

createClaude({
  oriel,
  timers: {
    setTimeout: (run, ms) => setTimeout(run, ms),
    clearTimeout: (handle) => clearTimeout(handle as number | undefined),
    now: () => Date.now(),
  },
}).listen();
