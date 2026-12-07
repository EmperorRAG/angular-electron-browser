import { computed, Service, signal } from '@angular/core';

/** Something to tell the person in a snack bar, with at most one thing to do about it. */
export interface Notice {
  /** One short sentence, in the voice of the UI. */
  readonly message: string;
  readonly action?: { readonly label: string; readonly run: () => void };
}

/**
 * The window's snack bar, as the rest of the UI sees it: say something with `show`. Notices wait their turn and
 * show one at a time; the notices band draws `current` and calls `dismiss` when its time is up or the person
 * has acted. What the main process has to say arrives here too.
 */
@Service()
export class Notifier {
  private readonly waiting = signal<readonly Notice[]>([]);

  /** The notice on show, or `null`. */
  readonly current = computed<Notice | null>(() => this.waiting()[0] ?? null);

  show(notice: Notice): void {
    this.waiting.update((notices) => [...notices, notice]);
  }

  /** Takes the notice on show away; the next one, if any, takes its place. */
  dismiss(): void {
    this.waiting.update((notices) => notices.slice(1));
  }
}
