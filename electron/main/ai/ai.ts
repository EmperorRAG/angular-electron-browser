import type { AiState } from '@oriel/contract';
import type { Ai } from '../services';
import { createStore } from '../store';
import { aiStateOf, NO_FILE } from './ai-state';
import { pickModel } from './catalogue';

export interface AiDeps {
  /** How much memory the computer has, in bytes. It decides which model the computer is offered. */
  readonly totalMemory: number;
}

/**
 * The language model on this computer: which one it is offered, where its file stands and what the person may
 * ask about it. The rules are in `catalogue.ts` and `ai-state.ts`; this module holds the state and publishes it.
 *
 * So far it knows the model and that nothing of it is on the disk: fetching the file and running the model
 * are added here with the modules that do them.
 */
export function createAi(deps: AiDeps): Ai {
  const store = createStore<AiState>(
    aiStateOf({ model: pickModel(deps.totalMemory), shipped: false, file: NO_FILE, engine: 'ok' }),
  );
  return {
    get: store.get,
    subscribe: store.subscribe,
    download: () => undefined,
    cancel: () => undefined,
    remove: () => undefined,
    restart: () => undefined,
  };
}
