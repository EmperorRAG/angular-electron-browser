import { computed, inject, Service, signal } from '@angular/core';
import type { Prompt } from '@oriel/contract';
import { BrowserState } from './browser-state';

/**
 * Which of the active tab's questions is on screen. A question can be put aside without an answer (a click
 * elsewhere does that); it then waits behind a button in the toolbar until the person brings it back.
 *
 * The prompt layer shows `showing`; the toolbar offers `waiting`. Neither answers for the person.
 */
@Service()
export class PromptView {
  private readonly state = inject(BrowserState);
  private readonly aside = signal<ReadonlySet<string>>(new Set());

  /** The question to show now: the oldest one of the active tab, unless it was put aside. */
  readonly showing = computed<Prompt | null>(() => {
    const prompt = this.state.activePrompt();
    return prompt && !this.aside().has(prompt.id) ? prompt : null;
  });

  /** A question of the active tab that was put aside and is still unanswered. */
  readonly waiting = computed<Prompt | null>(() => {
    const prompt = this.state.activePrompt();
    return prompt && this.aside().has(prompt.id) ? prompt : null;
  });

  /** Hides a question without answering it. The page keeps waiting. */
  putAside(id: string): void {
    const open = new Set(this.state.prompts().map((prompt) => prompt.id));
    // Answered and cancelled questions drop out here, so the set never grows without bound.
    this.aside.update((ids) => new Set([...ids, id].filter((each) => open.has(each))));
  }

  /** Shows the active tab's waiting question again. */
  bringBack(): void {
    const prompt = this.waiting();
    if (prompt) {
      this.aside.update((ids) => new Set([...ids].filter((each) => each !== prompt.id)));
    }
  }
}
