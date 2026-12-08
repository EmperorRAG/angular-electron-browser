import { Component, computed, inject, input } from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatDivider } from '@angular/material/divider';
import { MatIcon } from '@angular/material/icon';
import { MatMenu, MatMenuItem, MatMenuTrigger } from '@angular/material/menu';
import { OriToolbarAction } from 'oriel-ui';
import { ORIEL_BRIDGE } from '../../../bridge/bridge';
import { tooltipSide } from '../tooltip-side';

let nextId = 0;

const COUNT = new Intl.NumberFormat('en');

/**
 * Shows that the page tried to open windows nobody asked for. Its menu opens the newest of them and says how
 * many there were. The line with the count is not a menu item, so the menu is described by it: a screen reader
 * reads it when the menu opens.
 */
@Component({
  selector: 'ori-blocked-popups',
  imports: [
    MatIconButton,
    MatIcon,
    MatMenu,
    MatMenuItem,
    MatMenuTrigger,
    MatDivider,
    OriToolbarAction,
  ],
  template: `
    <button
      matIconButton
      type="button"
      oriToolbarAction="Pop-ups blocked"
      [tooltipPosition]="side()"
      [matMenuTriggerFor]="menu"
    >
      <mat-icon svgIcon="ori:open_in_new" aria-hidden="true" />
    </button>
    <mat-menu
      #menu="matMenu"
      aria-label="Pop-ups blocked"
      xPosition="before"
      [aria-describedby]="countId"
    >
      <button mat-menu-item type="button" (click)="open()">
        <mat-icon svgIcon="ori:open_in_new" aria-hidden="true" />
        <span>Open the blocked pop-up</span>
      </button>
      <mat-divider />
      <p class="blocked-popups__count" [id]="countId">{{ countText() }}</p>
    </mat-menu>
  `,
  styles: `
    :host {
      display: contents;
    }

    .blocked-popups__count {
      margin: 0;
      padding: 12px 12px 8px;
      color: var(--mat-sys-on-surface-variant);
      font: var(--mat-sys-body-medium);
    }
  `,
})
export class BlockedPopups {
  private readonly bridge = inject(ORIEL_BRIDGE);
  protected readonly side = tooltipSide();
  protected readonly countId = `ori-blocked-popups-count-${nextId++}`;

  readonly tabId = input.required<string>();
  readonly count = input.required<number>();

  protected readonly countText = computed(() => {
    const count = this.count();
    return count === 1 ? '1 pop-up was blocked' : `${COUNT.format(count)} pop-ups were blocked`;
  });

  protected open(): void {
    void this.bridge.invoke('popup:open', { id: this.tabId() });
  }
}
