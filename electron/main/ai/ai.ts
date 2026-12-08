import type { AiState } from '@oriel/contract';
import type { Ai } from '../services';
import { createStore } from '../store';
import { aiStateOf, type FileState, NO_FILE } from './ai-state';
import { CATALOGUE, type CatalogueModel, pickModel } from './catalogue';
import type { ModelStore } from './model-store';

export interface AiDeps {
  /** How much memory the computer has, in bytes. It decides which model the computer is offered. */
  readonly totalMemory: number;
  /** The models to choose from. `CATALOGUE` unless an unpackaged Oriel was given one (`app/services.ts`). */
  readonly catalogue?: readonly CatalogueModel[];
  /** Keeps the offered model's file (`model-store.ts`). `null`: there is nowhere to keep it, so none is fetched. */
  readonly files: ((model: CatalogueModel) => ModelStore) | null;
}

/**
 * The language model on this computer: which one it is offered, where its file stands and what the person may
 * ask about it. The rules are in `catalogue.ts` and `ai-state.ts`; this module holds the state and publishes it.
 *
 * `model` is the catalogue entry in use (its `format` and `contextTokens`), and `files` keeps its file: `path()`
 * names it once it is `ready`, and `confirm()` says whether it still is the one that was checked.
 */
export function createAi(deps: AiDeps): Ai {
  const model = pickModel(deps.totalMemory, deps.catalogue ?? CATALOGUE);
  const files = model && deps.files ? keeper(deps.files, model) : null;
  const stateOf = (file: FileState): AiState =>
    aiStateOf({ model, shipped: false, file, engine: 'ok' });
  const store = createStore<AiState>(stateOf(files?.get() ?? NO_FILE));
  files?.subscribe((file) => store.set(stateOf(file)));
  return {
    get: store.get,
    subscribe: store.subscribe,
    download: () => files?.download(),
    cancel: () => files?.cancel(),
    remove: () => files?.remove(),
    restart: () => undefined,
    close: () => files?.close(),
  };
}

/** The store of the model's file, or `null` when it cannot be made: the browser starts without a model then. */
function keeper(
  make: (model: CatalogueModel) => ModelStore,
  model: CatalogueModel,
): ModelStore | null {
  try {
    return make(model);
  } catch {
    console.error("Oriel: the model's file has no place on the disk.");
    return null;
  }
}
