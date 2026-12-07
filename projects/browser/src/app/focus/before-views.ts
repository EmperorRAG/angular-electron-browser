import { DestroyRef, effect, EnvironmentInjector, inject } from '@angular/core';

/**
 * An effect that runs before the views have caught up with what changed, for a component that needs to look
 * at the page as it was. Call it where `effect()` may be called.
 *
 * A component's own effects run after its template has been brought up to date, so by then an element that
 * the change takes away is gone, and with it the knowledge of whether the keyboard was in it. Angular runs the
 * effects that belong to no view first, then the views: this makes such an effect, and ends it with the
 * component that asked for it.
 */
export function beforeViews(look: () => void): void {
  const watching = effect(look, { injector: inject(EnvironmentInjector), manualCleanup: true });
  inject(DestroyRef).onDestroy(() => watching.destroy());
}
