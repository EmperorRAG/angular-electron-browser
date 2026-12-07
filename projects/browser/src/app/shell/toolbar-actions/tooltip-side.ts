import { computed, inject, type Signal } from '@angular/core';
import type { TooltipPosition } from '@angular/material/tooltip';
import { BrowserState } from '../../state/browser-state';

/**
 * Where the tooltip of an action at the end of the toolbar opens. Call it in a field initialiser.
 *
 * A tooltip never raises the window UI, so it has to stay inside the chrome: the page is right below the
 * toolbar. Above the toolbar is the tab strip, which is free where the window has no buttons of its own at the
 * end of the title bar (macOS, full screen). Where it has them (Windows, Linux), they are drawn over that corner
 * and would cover a tooltip there, so the tooltip opens beside its button instead, inside the toolbar's own row.
 */
export function tooltipSide(): Signal<TooltipPosition> {
  const state = inject(BrowserState);
  return computed(() => (state.window().titleBar.end > 0 ? 'before' : 'above'));
}
