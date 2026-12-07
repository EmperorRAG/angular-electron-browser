import { CdkConnectedOverlay, CdkOverlayOrigin } from '@angular/cdk/overlay';
import { Component, computed, inject, input, model, signal } from '@angular/core';
import { MatButton } from '@angular/material/button';
import { OriKeys, OriShortcut, OriToolbarAction } from 'oriel-ui';
import { UiCommands } from '../../../commands/ui-commands';
import { TOOLBAR_POPUP, ToolbarPopup } from '../popup/popup';
import { tooltipSide } from '../tooltip-side';

const PERCENT = new Intl.NumberFormat('en', { style: 'percent' });

/**
 * Shows the page's zoom while it is not 100%, and opens a popup that steps it. The popup stays open while the
 * person steps, and says the new percentage each time. The buttons carry words: no icon says "zoom out". Each
 * announces its shortcut, and shows it under its words.
 */
@Component({
  selector: 'ori-zoom-action',
  imports: [
    CdkConnectedOverlay,
    CdkOverlayOrigin,
    MatButton,
    OriKeys,
    OriShortcut,
    OriToolbarAction,
    ToolbarPopup,
  ],
  templateUrl: './zoom.html',
  styleUrl: './zoom.scss',
})
export class ZoomAction {
  protected readonly commands = inject(UiCommands);
  protected readonly side = tooltipSide();
  protected readonly popup = TOOLBAR_POPUP;

  /** The active tab's zoom: 100 is the default size. */
  readonly percent = input.required<number>();
  /**
   * The popup is open, or has closed and not yet given focus back to the button. The toolbar keeps the button
   * for that long, also at 100%: the popup hangs from it and focus returns to it.
   */
  readonly showing = model(false);

  protected readonly open = signal(false);
  protected readonly percentText = computed(() => PERCENT.format(this.percent() / 100));
  protected readonly keys = computed(() => ({
    out: this.commands.keys('zoom.out'),
    in: this.commands.keys('zoom.in'),
    reset: this.commands.keys('zoom.reset'),
  }));

  protected show(): void {
    this.showing.set(true);
    this.open.set(true);
  }

  /** The overlay has closed, whatever closed it, and focus is back on the button. */
  protected closed(): void {
    this.open.set(false);
    this.showing.set(false);
  }

  protected reset(): void {
    this.commands.run('zoom.reset');
    this.open.set(false);
  }
}
