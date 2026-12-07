import type { Prompt, PromptKind, PromptsState } from '@oriel/contract';
import type { NewPrompt, PromptAnswers, PromptQueue } from '../services';
import { createStore } from '../store';

interface Waiting {
  readonly prompt: Prompt;
  readonly settle: (answer: unknown) => void;
}

/**
 * The questions pages are waiting on, oldest first. Whoever asks gets a promise; the window UI shows the prompt
 * and its answer settles the promise. A question never outlives its tab.
 */
export function createPromptQueue(): PromptQueue {
  const store = createStore<PromptsState>({ prompts: [] });
  let waiting: readonly Waiting[] = [];
  let created = 0;

  function publish(): void {
    store.set({ prompts: waiting.map((each) => each.prompt) });
  }

  /** Takes prompts out of the queue and settles each with `answer`. */
  function settle(which: (each: Waiting) => boolean, answer: unknown): boolean {
    const settled = waiting.filter(which);
    if (!settled.length) {
      return false;
    }
    waiting = waiting.filter((each) => !which(each));
    publish();
    for (const each of settled) {
      each.settle(answer);
    }
    return true;
  }

  return {
    get: store.get,
    subscribe: store.subscribe,
    ask<K extends PromptKind>(prompt: NewPrompt<K>): Promise<PromptAnswers[K] | null> {
      return new Promise((resolve) => {
        const full = { ...prompt, id: `prompt-${++created}` } as unknown as Prompt;
        waiting = [
          ...waiting,
          { prompt: full, settle: (answer) => resolve(answer as PromptAnswers[K] | null) },
        ];
        publish();
      });
    },
    answer: (id, kind, answer) =>
      settle((each) => each.prompt.id === id && each.prompt.kind === kind, answer),
    cancel(id) {
      settle((each) => each.prompt.id === id, null);
    },
    cancelForTab(tabId) {
      settle((each) => each.prompt.tabId === tabId, null);
    },
    within: (its) => ({
      answer: (id, kind, answer) =>
        settle(
          ({ prompt }) => prompt.id === id && prompt.kind === kind && its(prompt.tabId),
          answer,
        ),
      cancel(id) {
        settle(({ prompt }) => prompt.id === id && its(prompt.tabId), null);
      },
    }),
  };
}
