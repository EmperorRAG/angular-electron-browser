import { LiveAnnouncer } from '@angular/cdk/a11y';
import { Component, computed, DestroyRef, inject, input, output, signal } from '@angular/core';
import { MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import type { ExtensionItem, ExtensionsState } from '@oriel/contract';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { BrowserState } from '../../state/browser-state';
import { REMOVE_BUTTON, removedNews, removeFailed } from './folder-words';

let nextId = 0;

/**
 * "Remove", for an extension the person loaded from a folder: asks the main process to remove it. Main asks
 * the person first, in a box of the system's, so the page opens no dialog of its own; the answer says nothing of
 * what the person said. The extension was removed when the `extensions` slice no longer lists it once main has
 * answered: that is announced, by the name it had when the person pressed. Where it is still listed, the person
 * said no, and nothing is said.
 *
 * The button's visible word is "Remove", and its name goes on with the extension's ("Remove Page notes"), so
 * that it begins with what is seen (WCAG 2.5.3). A built-in extension cannot be removed: nothing is drawn for one.
 *
 * Busy while main answers, and while the window may change nothing (`locked`), the button is unavailable and
 * keeps focus; a press then does nothing.
 */
@Component({
  selector: 'ori-remove-extension',
  imports: [MatButton, MatIcon],
  template: `
    @if (removable()) {
      <!-- Busy or locked, it stays focusable and says that it is unavailable (provideOriel's disabledInteractive). -->
      <button
        matButton
        type="button"
        [disabled]="busy() || locked() !== null"
        [attr.aria-describedby]="failure() ? id + '-failed' : null"
        (click)="remove()"
      >
        {{ words }}<span class="visually-hidden">{{ hiddenName() }}</span>
      </button>
      <!-- Always there with the button, so that a screen reader hears a failure the moment it appears. -->
      <p class="remove__failed" aria-live="polite" [id]="id + '-failed'">
        @if (failure(); as said) {
          <mat-icon svgIcon="ori:error" aria-hidden="true" />
          <span>{{ said }}</span>
        }
      </p>
    }
  `,
  styleUrl: './remove-extension.scss',
})
export class RemoveExtension {
  /** The extension of the row. */
  readonly item = input.required<ExtensionItem>();
  /** Why this window may change nothing: `ExtensionsState.locked`. */
  readonly locked = input<ExtensionsState['locked']>(null);
  /** The extension of this id was removed: the slice no longer lists it. */
  readonly removed = output<string>();

  private readonly bridge = inject(ORIEL_BRIDGE);
  private readonly state = inject(BrowserState);
  private readonly announcer = inject(LiveAnnouncer);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly id = `ori-remove-extension-${nextId++}`;
  protected readonly words = REMOVE_BUTTON;
  /** Only an extension loaded from a folder can be removed. */
  protected readonly removable = computed(() => this.item().origin === 'folder');
  /** Read after "Remove" by a screen reader alone: which extension. */
  protected readonly hiddenName = computed(() => ` ${this.item().name}`);
  /** Main is asking the person, and has not answered yet. */
  protected readonly busy = signal(false);
  /** Why the last press removed nothing, until the next press. */
  protected readonly failure = signal<string | null>(null);

  protected async remove(): Promise<void> {
    if (this.busy() || this.locked() !== null || !this.removable()) {
      return;
    }
    const { id, name } = this.item();
    this.busy.set(true);
    this.failure.set(null);
    try {
      await this.bridge.invoke('extensions:remove', { id });
    } catch {
      this.failure.set(removeFailed(name));
      return;
    } finally {
      this.busy.set(false);
    }
    if (this.state.extensions().items.some((each) => each.id === id)) {
      // Still listed: the person said no in main's box.
      return;
    }
    void this.announcer.announce(removedNews(name));
    // The row that held this button may be gone with the extension: its page learns from the slice then.
    if (!this.destroyRef.destroyed) {
      this.removed.emit(id);
    }
  }
}
