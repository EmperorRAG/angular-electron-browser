import { booleanAttribute, Component, input, model, output } from '@angular/core';
import type { FormValueControl } from '@angular/forms/signals';
import { MatButtonToggle, MatButtonToggleChange, MatButtonToggleGroup } from '@angular/material/button-toggle';
import { MatIcon } from '@angular/material/icon';
import { OriColorScheme } from '../models';

/**
 * Light / Dark / System — a custom Signal Forms control. It implements `FormValueControl`, so it binds
 * with `[formField]` exactly like a native input: the `value` model is kept in sync with the field, and
 * `disabled` and `touch` are wired by the `FormField` directive.
 *
 * ```html
 * <ori-theme-picker [formField]="settingsForm.appearance" />
 * ```
 *
 * Built on `mat-button-toggle-group` (single selection: a WAI-ARIA `radiogroup` of `radio`s).
 */
@Component({
  selector: 'ori-theme-picker',
  imports: [MatButtonToggleGroup, MatButtonToggle, MatIcon],
  template: `
    <mat-button-toggle-group
      class="ori-theme-picker__group"
      hideSingleSelectionIndicator
      [attr.aria-label]="label()"
      [value]="value()"
      [disabled]="disabled()"
      (change)="select($event)"
      (focusout)="touch.emit()"
    >
      <mat-button-toggle value="light">
        <mat-icon svgIcon="ori:light_mode" aria-hidden="true" />
        Light
      </mat-button-toggle>
      <mat-button-toggle value="dark">
        <mat-icon svgIcon="ori:dark_mode" aria-hidden="true" />
        Dark
      </mat-button-toggle>
      <mat-button-toggle value="system">
        <mat-icon svgIcon="ori:computer" aria-hidden="true" />
        System
      </mat-button-toggle>
    </mat-button-toggle-group>
  `,
  styles: `
    :host { display: inline-block; }
    mat-icon { width: 18px; height: 18px; margin-inline-end: 8px; vertical-align: -3px; }
  `,
  host: { class: 'ori-theme-picker' },
})
export class OriThemePicker implements FormValueControl<OriColorScheme> {
  /** The chosen scheme. Bound by `[formField]`, or two-way with `[(value)]`. */
  readonly value = model<OriColorScheme>('system');
  readonly disabled = input(false, { transform: booleanAttribute });
  /** Accessible name of the radio group. */
  readonly label = input('Appearance');
  /** Marks the field touched when focus leaves the group (Signal Forms contract). */
  readonly touch = output<void>();

  protected select(change: MatButtonToggleChange): void {
    this.value.set(change.value as OriColorScheme);
  }
}
