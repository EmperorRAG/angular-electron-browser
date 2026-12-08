import { DestroyRef, inject, linkedSignal, type Signal, signal } from '@angular/core';
import { ORIEL_BRIDGE } from '../../bridge/bridge';

/**
 * Which state of the browsing history a tab's page should be showing: a number that goes up each time the
 * history has changed, and `undefined` until the page has been shown once. A page asks for the history again
 * whenever the number changes.
 *
 * The number only moves while the tab is active, so a page in a background tab asks for nothing, and a change
 * it missed is picked up the moment its tab is shown again. Call it where `inject()` works.
 */
export function historyVersion(active: Signal<boolean>): Signal<number | undefined> {
  const changes = signal(0);
  const stop = inject(ORIEL_BRIDGE).on('invalidate', ({ topic }) => {
    if (topic === 'history') {
      changes.update((count) => count + 1);
    }
  });
  inject(DestroyRef).onDestroy(stop);

  return linkedSignal<{ readonly active: boolean; readonly changes: number }, number | undefined>({
    source: () => ({ active: active(), changes: changes() }),
    computation: (now, previous) => (now.active ? now.changes : previous?.value),
  }).asReadonly();
}
