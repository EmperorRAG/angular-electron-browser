import { Directionality } from '@angular/cdk/bidi';
import { booleanAttribute, Component, inject, input, model, output } from '@angular/core';
import type { FormValueControl } from '@angular/forms/signals';
import {
  MatButtonToggle,
  type MatButtonToggleChange,
  MatButtonToggleGroup,
} from '@angular/material/button-toggle';
import { PERMISSION_CHOICES, type PermissionChoiceValue } from '../../shared/permission-choices';

/**
 * How far an arrow key moves through the choices, as Material's group reads the key: back, on, or not at all
 * for any other key, and for an arrow key held with a modifier.
 */
function stepOf(event: KeyboardEvent, rightToLeft: boolean): -1 | 0 | 1 {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
    return 0;
  }
  switch (event.key) {
    case 'ArrowUp':
      return -1;
    case 'ArrowDown':
      return 1;
    case 'ArrowLeft':
      return rightToLeft ? 1 : -1;
    case 'ArrowRight':
      return rightToLeft ? -1 : 1;
    default:
      return 0;
  }
}

/**
 * "Allow", "Ask" or "Block" for one permission: a custom Signal Forms control, bound with `[formField]` like
 * the design system's theme picker. It is Material's button toggle group with one choice at a time, which is a
 * WAI-ARIA `radiogroup` of `radio`s: one Tab stop, arrow keys between the choices. The chosen one carries a
 * check mark, so the choice is never told by colour alone.
 *
 * In a radio group the arrow keys choose as they move, and here a choice takes effect at once. So that no key
 * allows a site by the way, "Ask" stands between the two answers and the ends are ends: Material's group would
 * go round from "Block" to "Allow", and this one stays where it is.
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
        <mat-button-toggle [value]="choice.value" (keydown)="stayAtEnd($event, $index)">{{
          choice.label
        }}</mat-button-toggle>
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

  private readonly direction = inject(Directionality);

  protected readonly choices = PERMISSION_CHOICES;

  protected choose(change: MatButtonToggleChange): void {
    // Material types the value loosely; only one of the three choices is taken from it.
    const choice = PERMISSION_CHOICES.find((each) => each.value === change.value);
    if (choice) {
      this.value.set(choice.value);
    }
  }

  /**
   * Keeps an arrow key that would step past either end from reaching Material's group, which would take it
   * round to the other end. The key is spent all the same: it must not scroll what is behind the choices.
   */
  protected stayAtEnd(event: KeyboardEvent, index: number): void {
    const step = stepOf(event, this.direction.value === 'rtl');
    const next = index + step;
    if (step !== 0 && (next < 0 || next >= PERMISSION_CHOICES.length)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }
}
