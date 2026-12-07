import { CdkConnectedOverlay, CdkOverlayOrigin } from '@angular/cdk/overlay';
import { Component, computed, inject, input, model, signal } from '@angular/core';
import { MatButton } from '@angular/material/button';
import { MatTooltip } from '@angular/material/tooltip';
import { OriShortcut, OriToolbarAction } from 'oriel-ui';
import { UiCommands } from '../../../commands/ui-commands';
import { TOOLBAR_POPUP, ToolbarPopup } from '../popup/popup';
import { shortcutHint } from '../shortcut-hint';
import { tooltipSide } from '../tooltip-side';

const PERCENT = new Intl.NumberFormat('en', { style: 'percent' });

/**
 * Shows the page's zoom while it is not 100%, and opens a popup that steps it. The popup stays open while the
 * person steps, and says the new percentage each time. The buttons carry words: no icon says "zoom out". Their
 * shortcuts are in their tooltips, and announced.
 */
@Component({
  selector: 'ori-zoom-action',
  imports: [
    CdkConnectedOverlay,
    CdkOverlayOrigin,
    MatButton,
    MatTooltip,
    OriShortcut,
    OriToolbarAction,
    ToolbarPopup,
  ],
  templateUrl: './zoom.html',
  styleUrl: './zoom.scss',
})
export class ZoomAction {
  protected readonly commands = inject(UiCommands);
  private readonly hint = shortcutHint();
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
  protected readonly hints = computed(() => ({
    out: this.hint('zoom.out'),
    in: this.hint('zoom.in'),
    reset: this.hint('zoom.reset', 'Reset'),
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
