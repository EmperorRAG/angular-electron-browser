import { Component, input } from '@angular/core';
import { MatIcon } from '@angular/material/icon';

/**
 * Says that this is a private window. It is a label, not a button: there is nothing to do with it. Its text for
 * assistive technology is always "Private window"; a narrow window shows the icon alone.
 */
@Component({
  selector: 'ori-private-label',
  imports: [MatIcon],
  template: `
    <span class="private-label" [class.private-label--compact]="compact()">
      <mat-icon svgIcon="ori:lock" aria-hidden="true" />
      <span [class.visually-hidden]="compact()">
        Private<span class="visually-hidden"> window</span>
      </span>
    </span>
  `,
  styles: `
    :host {
      display: contents;
    }

    // fit.ts counts on these widths: about 96px with the word, 40px without.
    .private-label {
      display: inline-flex;
      flex: none;
      align-items: center;
      gap: 4px;
      box-sizing: border-box;
      height: 32px;
      padding-inline: 10px 14px;
      border-radius: var(--mat-sys-corner-full);
      background: var(--mat-sys-secondary-container);
      color: var(--mat-sys-on-secondary-container);
      font: var(--mat-sys-label-large);
      white-space: nowrap;
      // Forced colours drop the background; the outline then draws the label's edge.
      outline: 1px solid transparent;
    }

    .private-label--compact {
      justify-content: center;
      width: 40px;
      padding-inline: 0;
    }

    mat-icon {
      flex: none;
      width: 20px;
      height: 20px;
    }
  `,
})
export class PrivateLabel {
  /** Show the icon alone: the window is too narrow for the word. */
  readonly compact = input(false);
}
