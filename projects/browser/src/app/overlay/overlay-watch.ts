import { OverlayKeyboardDispatcher, type OverlayRef } from '@angular/cdk/overlay';
import { computed, inject, type Provider, Service, signal, untracked } from '@angular/core';
import { Raise, RAISES_CLASS } from './raise';

/**
 * How an overlay relates to the page area.
 * - `popup`: a menu, a select panel, a popover, a dialog. It may cover the page, so the window UI is raised
 *   above the page while it is open.
 * - `docked`: a snack bar. It shows in a band of its own that the page makes room for (see the notices band).
 * - `hint`: a tooltip. It never raises: a raised UI takes the pointer away from the page, and a tooltip comes
 *   and goes with every hover. Tooltips are placed where the chrome is (see `app.config.ts`).
 */
export type OverlayKind = 'popup' | 'docked' | 'hint';

/** Decides the kind from what Material has put in an overlay's pane. */
export function overlayKindOf(pane: Element): OverlayKind {
  if (
    pane.classList.contains('mat-mdc-tooltip-panel') ||
    pane.querySelector('mat-tooltip-component')
  ) {
    return 'hint';
  }
  if (pane.querySelector('mat-snack-bar-container')) {
    return 'docked';
  }
  return 'popup';
}

/**
 * Raises the window UI above the page while a Material or CDK popup is open.
 *
 * Every overlay tells the CDK's keyboard dispatcher when it attaches and when it detaches, wherever in the
 * document it is put (overlays are native popovers, and some are inserted next to their trigger), so this is
 * the one place that hears about them all. It stands in for that dispatcher and does its work unchanged.
 */
@Service()
export class OverlayWatch extends OverlayKeyboardDispatcher {
  private readonly raise = inject(Raise);
  private readonly releases = new Map<OverlayRef, () => void>();
  private readonly popups = signal(0);
  /** A menu, a panel or a dialog is open. */
  readonly open = computed(() => this.popups() > 0);

  override add(overlayRef: OverlayRef): void {
    super.add(overlayRef);
    if (this.releases.has(overlayRef) || overlayKindOf(overlayRef.overlayElement) !== 'popup') {
      return;
    }
    // Marked before the raise is asked for, so neither is seen until the UI is above the page.
    overlayRef.hostElement.classList.add(RAISES_CLASS);
    overlayRef.backdropElement?.classList.add(RAISES_CLASS);
    this.releases.set(overlayRef, this.raise.hold({ modal: true }));
    this.count();
  }

  override remove(overlayRef: OverlayRef): void {
    super.remove(overlayRef);
    this.releases.get(overlayRef)?.();
    if (this.releases.delete(overlayRef)) {
      this.count();
    }
  }

  private count(): void {
    // Untracked: overlays are attached from templates and effects too, where a signal may not be written.
    untracked(() => this.popups.set(this.releases.size));
  }
}

/** Puts `OverlayWatch` where the CDK looks for its keyboard dispatcher. */
export function provideOverlayWatch(): Provider {
  return { provide: OverlayKeyboardDispatcher, useExisting: OverlayWatch };
}
