import { Component, computed, inject, input, linkedSignal, signal } from '@angular/core';
import { MatButton } from '@angular/material/button';
import type { TabContent, TabState } from '@oriel/contract';
import { OriDisplayUrl } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { StateFrame } from '../state-frame/state-frame';
import { failureFor } from './failure';

/** What the page area shows when a page could not be loaded. */
@Component({
  selector: 'ori-load-error',
  imports: [MatButton, OriDisplayUrl, StateFrame],
  template: `
    <ori-state-frame [tab]="tab()" [icon]="failure().icon" [heading]="failure().heading">
      <p class="load-error__address">{{ error().failedUrl | oriDisplayUrl }}</p>
      <p class="page-lead">{{ failure().advice }}</p>
      <p class="load-error__technical">Error code: {{ technical() }}</p>
      <div class="page-actions">
        <button matButton="filled" type="button" (click)="retry()">Try again</button>
      </div>
      <p class="visually-hidden" role="status">{{ retryStatus() }}</p>
    </ori-state-frame>
  `,
  styleUrl: './load-error.scss',
})
export class LoadError {
  private readonly bridge = inject(ORIEL_BRIDGE);

  readonly tab = input.required<TabState>();
  readonly error = input.required<Extract<TabContent, { kind: 'error' }>>();

  protected readonly failure = computed(() => failureFor(this.error().code));
  /** Chromium's own name for the error and its number: what to quote when asking for help. */
  protected readonly technical = computed(() => {
    const { code, description } = this.error();
    return description ? `${description} (${code})` : `${code}`;
  });

  private readonly attempts = signal(0);
  /**
   * What a screen reader is told about "Try again". A reload that fails the same way changes nothing on
   * screen, so without these words the button would seem to do nothing.
   */
  protected readonly retryStatus = linkedSignal<
    { readonly attempts: number; readonly loading: boolean },
    string
  >({
    source: () => ({ attempts: this.attempts(), loading: this.tab().loading === true }),
    computation: (now, previous) => {
      if (!now.attempts) {
        return '';
      }
      if (now.loading) {
        return 'Trying again…';
      }
      // Loading has just ended and this state is still here: the new attempt failed as well.
      return previous?.source.loading
        ? 'The page still could not be loaded'
        : (previous?.value ?? '');
    },
  });

  protected retry(): void {
    this.attempts.update((count) => count + 1);
    void this.bridge.invoke('nav:reload', { id: this.tab().id });
  }
}
