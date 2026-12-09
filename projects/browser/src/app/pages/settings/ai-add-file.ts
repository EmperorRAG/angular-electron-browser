import { Component, inject, output, signal } from '@angular/core';
import { MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { ADD_FAILED, ADD_REFUSED } from './ai-view';

let nextId = 0;

/**
 * "Add a model file…": asks the main process to add a model from a file of the person's own. The main process
 * shows the system's dialog for a file, then a question of its own about what it found, and answers when the
 * person is done with both. Meanwhile the button is busy: it says so (`aria-disabled`) and keeps focus, so that
 * the person comes back to it.
 *
 * A file that was added is in the `ai` slice from then on, under the id `added` gives. A file that was refused
 * is said here, by the button, in words that stay until the next try.
 */
@Component({
  selector: 'ori-ai-add-file',
  imports: [MatButton, MatIcon],
  template: `
    <!-- Busy, it stays focusable and says that it is unavailable (provideOriel's disabledInteractive). -->
    <button
      matButton="outlined"
      type="button"
      [disabled]="busy()"
      [attr.aria-describedby]="refusal() ? id + '-refused' : null"
      (click)="add()"
    >
      <mat-icon svgIcon="ori:add" aria-hidden="true" />
      Add a model file…
    </button>
    <!-- Always in the page, so that a screen reader hears a refusal the moment it appears. -->
    <p class="add__refused" aria-live="polite" [id]="id + '-refused'">
      @if (refusal(); as words) {
        <mat-icon svgIcon="ori:error" aria-hidden="true" />
        <span>{{ words }}</span>
      }
    </p>
  `,
  styleUrl: './ai-add-file.scss',
})
export class AiAddFile {
  /** A file was added: it is being copied, and the `ai` slice lists it under this id. */
  readonly added = output<string>();

  private readonly bridge = inject(ORIEL_BRIDGE);

  protected readonly id = `ori-ai-add-file-${nextId++}`;
  /** The main process is showing its dialogs, and has not answered yet. */
  protected readonly busy = signal(false);
  /** Why the last file was not added, until the next try. */
  protected readonly refusal = signal<string | null>(null);

  protected async add(): Promise<void> {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    this.refusal.set(null);
    try {
      const result = await this.bridge.invoke('ai:add-file');
      if (result.kind === 'added') {
        this.added.emit(result.id);
      } else if (result.kind === 'refused') {
        this.refusal.set(ADD_REFUSED[result.reason]);
      }
    } catch {
      this.refusal.set(ADD_FAILED);
    } finally {
      this.busy.set(false);
    }
  }
}
