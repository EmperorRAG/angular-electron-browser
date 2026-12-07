import { booleanAttribute, Component, input, model, output } from '@angular/core';
import type { FormValueControl } from '@angular/forms/signals';
import {
  MatButtonToggle,
  type MatButtonToggleChange,
  MatButtonToggleGroup,
} from '@angular/material/button-toggle';
import { CHOICES, type PermissionChoiceValue } from './site-facts';

/**
 * "Ask", "Allow" or "Block" for one permission: a custom Signal Forms control, bound with `[formField]` like
 * the design system's theme picker. It is Material's button toggle group with one choice at a time, which is a
 * WAI-ARIA `radiogroup` of `radio`s: one Tab stop, arrow keys between the choices. The chosen one carries a
 * check mark, so the choice is never told by colour alone.
 */
@Component({
  selector: 'ori-permission-choice',
  imports: [MatButtonToggleGroup, MatButtonToggle],
  template: `
    <mat-button-toggle-group
      [attr.aria-label]="label()"
      [value]="value()"
      [disabled]="disabled()"
      (change)="choose($event)"
      (focusout)="touch.emit()"
    >
      @for (choice of choices; track choice.value) {
        <mat-button-toggle [value]="choice.value">{{ choice.label }}</mat-button-toggle>
      }
    </mat-button-toggle-group>
  `,
  styles: `
    :host {
      display: inline-block;
    }
  `,
  host: { class: 'permission-choice' },
})
export class PermissionChoice implements FormValueControl<PermissionChoiceValue> {
  /** The chosen answer. Bound by `[formField]`. */
  readonly value = model<PermissionChoiceValue>('ask');
  readonly disabled = input(false, { transform: booleanAttribute });
  /** The accessible name of the group: the permission the choice is for. */
  readonly label = input.required<string>();
  /** Marks the field touched when focus leaves the group (the Signal Forms contract). */
  readonly touch = output<void>();

  protected readonly choices = CHOICES;

  protected choose(change: MatButtonToggleChange): void {
    // Material types the value loosely; only one of the three choices is taken from it.
    const choice = CHOICES.find((each) => each.value === change.value);
    if (choice) {
      this.value.set(choice.value);
    }
  }
}
