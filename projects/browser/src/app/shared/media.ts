import { MediaMatcher } from '@angular/cdk/layout';
import { DestroyRef, inject, signal, type Signal } from '@angular/core';

/**
 * Whether a media query holds, as a signal that follows it. Call it where `inject` works: a field of a
 * component, a directive or a service.
 */
export function mediaMatches(query: string): Signal<boolean> {
  const list = inject(MediaMatcher).matchMedia(query);
  const matches = signal(list.matches);
  const follow = (): void => matches.set(list.matches);
  list.addEventListener('change', follow);
  inject(DestroyRef).onDestroy(() => list.removeEventListener('change', follow));
  return matches.asReadonly();
}
