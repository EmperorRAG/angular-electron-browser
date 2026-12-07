import { Component, computed, input, output } from '@angular/core';
import { type FieldTree, FormField } from '@angular/forms/signals';
import { MatSlideToggle } from '@angular/material/slide-toggle';

let nextId = 0;

/**
 * One switch of the settings form, as a row: its name and what it does on one side, the switch on the other.
 * The words of a save the main process refused show under the name.
 */
@Component({
  selector: 'ori-settings-switch',
  imports: [FormField, MatSlideToggle],
  template: `
    <span class="switch__text">
      <label class="switch__label" [id]="id + '-label'" [htmlFor]="toggle.buttonId">
        {{ label() }}
      </label>
      @if (hint()) {
        <span class="switch__hint" [id]="id + '-hint'">{{ hint() }}</span>
      }
      <!-- Always in the page, so that a screen reader hears a problem the moment it appears. -->
      <span class="switch__problem" aria-live="polite" [id]="id + '-problem'">{{ problem() }}</span>
    </span>
    <mat-slide-toggle
      #toggle="matSlideToggle"
      class="switch__control"
      [formField]="field()"
      [aria-labelledby]="id + '-label'"
      [aria-describedby]="describedBy()"
      (change)="changed.emit()"
    />
  `,
  styleUrl: './settings-switch.scss',
  host: { class: 'page-row' },
})
export class SettingsSwitch {
  /** The setting, as a field of the settings form. */
  readonly field = input.required<FieldTree<boolean>>();
  readonly label = input.required<string>();
  /** What the setting does, when its name does not say it all. */
  readonly hint = input('');
  /** The person flipped the switch. The field holds the new value already. */
  readonly changed = output<void>();

  protected readonly id = `ori-settings-switch-${nextId++}`;
  protected readonly problem = computed(() => this.field()().errors()[0]?.message ?? '');
  protected readonly describedBy = computed(() =>
    this.hint() ? `${this.id}-hint ${this.id}-problem` : `${this.id}-problem`,
  );
}
