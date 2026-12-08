import { Service, signal } from '@angular/core';

/** Something to tell the person in a snack bar, with at most one thing to do about it. */
export interface Notice {
  /** One short sentence, in the voice of the UI. */
  readonly message: string;
  readonly action?: { readonly label: string; readonly run: () => void };
}

/**
 * The window's snack bar, as the rest of the UI sees it: say something with `show`. One notice shows at a
 * time, and the newest news is what shows: a notice takes the place of the one before it. The notices band
 * draws `current`, and takes it away when the person has acted on it, has sent it off, or has gone on to
 * something else. What the main process has to say arrives here too.
 */
@Service()
export class Notifier {
  private readonly shown = signal<Notice | null>(null);
  private readonly shows = signal(0);

  /** The notice on show, or `null`. */
  readonly current = this.shown.asReadonly();
  /** How many notices have been shown. The same notice shown again is news again, and is said again. */
  readonly turn = this.shows.asReadonly();

  /** Says something. It takes the place of the notice on show, if there is one. */
  show(notice: Notice): void {
    this.shown.set(notice);
    this.shows.update((count) => count + 1);
  }

  /**
   * Takes the notice on show away. Given a notice, only when that one is still on show: by the time its
   * action has run, another may have taken its place.
   */
  dismiss(notice?: Notice): void {
    if (!notice || this.shown() === notice) {
      this.shown.set(null);
    }
  }
}
