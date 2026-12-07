import { CdkTrapFocus } from '@angular/cdk/a11y';
import type { CdkConnectedOverlayConfig } from '@angular/cdk/overlay';
import { Component, input } from '@angular/core';

/**
 * How the popup of a toolbar action is placed: under its button with the end edges in line, or with the start
 * edges in line where that fits better, and never outside the window. A click outside lands on the backdrop,
 * which closes the popup; Escape closes it too (the overlay does that itself).
 *
 * ```html
 * <button cdkOverlayOrigin #origin="cdkOverlayOrigin" aria-haspopup="dialog" (click)="open.set(true)">…</button>
 * <ng-template
 *   [cdkConnectedOverlay]="popup"
 *   [cdkConnectedOverlayOrigin]="origin"
 *   [cdkConnectedOverlayOpen]="open()"
 *   (backdropClick)="open.set(false)"
 *   (detach)="open.set(false)"
 * >
 *   <ori-toolbar-popup label="Zoom">…</ori-toolbar-popup>
 * </ng-template>
 * ```
 */
export const TOOLBAR_POPUP: CdkConnectedOverlayConfig = {
  positions: [
    { originX: 'end', originY: 'bottom', overlayX: 'end', overlayY: 'top', offsetY: 4 },
    { originX: 'start', originY: 'bottom', overlayX: 'start', overlayY: 'top', offsetY: 4 },
  ],
  hasBackdrop: true,
  backdropClass: 'cdk-overlay-transparent-backdrop',
  viewportMargin: 8,
  // A short window leaves little room under the toolbar: the popup takes what there is and scrolls inside.
  // The overlay only shrinks a popup that names its least height; this is the height of the smallest one.
  flexibleDimensions: true,
  minHeight: 64,
  growAfterOpen: true,
  // A popup too wide for where its button is slides along the toolbar instead of shrinking.
  push: true,
};

/**
 * The panel of a toolbar action's popup: a dialog by role that keeps the keyboard inside while it is open,
 * takes focus when it opens and gives it back to what had it (the action's button) when it closes.
 * Name it with `label`, or with `labelledBy` when it has a heading.
 */
@Component({
  selector: 'ori-toolbar-popup',
  imports: [CdkTrapFocus],
  template: `
    <div
      class="toolbar-popup"
      role="dialog"
      aria-modal="true"
      cdkTrapFocus
      cdkTrapFocusAutoCapture
      [attr.aria-label]="label() || null"
      [attr.aria-labelledby]="labelledBy() || null"
    >
      <ng-content />
    </div>
  `,
  styles: `
    :host {
      display: contents;
    }

    .toolbar-popup {
      display: flex;
      flex-direction: column;
      box-sizing: border-box;
      max-width: calc(100vw - 16px);
      max-height: 100%;
      overflow: auto;
      border-radius: var(--mat-sys-corner-large);
      background: var(--mat-sys-surface-container-high);
      color: var(--mat-sys-on-surface);
      box-shadow: var(--mat-sys-level3);
      font: var(--mat-sys-body-medium);
      // Forced colours drop the shadow and the background; the outline then draws the panel's edge.
      outline: 1px solid transparent;
    }
  `,
})
export class ToolbarPopup {
  readonly label = input('');
  /** The id of the heading that names the popup. */
  readonly labelledBy = input('');
}
