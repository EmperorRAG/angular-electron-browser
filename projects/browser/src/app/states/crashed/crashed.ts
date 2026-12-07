import { Component, computed, inject, input } from '@angular/core';
import { MatButton } from '@angular/material/button';
import type { TabState } from '@oriel/contract';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { StateFrame } from '../state-frame/state-frame';

/** Electron's reasons for a page's process ending that mean it ran out of memory. */
const OUT_OF_MEMORY: readonly string[] = ['oom', 'memory-eviction'];

/** What the page area shows when a page's process has stopped. */
@Component({
  selector: 'ori-crashed',
  imports: [MatButton, StateFrame],
  template: `
    <ori-state-frame [tab]="tab()" icon="ori:error" heading="This page stopped working">
      <p class="page-lead">{{ advice() }}</p>
      <div class="page-actions">
        <button matButton="filled" type="button" (click)="reload()">Reload</button>
      </div>
    </ori-state-frame>
  `,
})
export class Crashed {
  private readonly bridge = inject(ORIEL_BRIDGE);

  readonly tab = input.required<TabState>();

  protected readonly advice = computed(() => {
    const content = this.tab().content;
    const reason = content.kind === 'crashed' ? content.reason : '';
    return OUT_OF_MEMORY.includes(reason)
      ? 'The page ran out of memory. Reload it to carry on.'
      : 'Something went wrong while the page was open. Reload it to carry on.';
  });

  protected reload(): void {
    void this.bridge.invoke('nav:reload', { id: this.tab().id });
  }
}
