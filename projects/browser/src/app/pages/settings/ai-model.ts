import { Component, input, output } from '@angular/core';
import { MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatProgressBar } from '@angular/material/progress-bar';
import { OriBytes } from 'oriel-ui';
import { AI_ACTIONS, type AiActionId, type AiModelView } from './ai-view';

/**
 * The ids of what describes a model, for its name to point at: where it stands with sites, its line, its
 * facts and its note, in the order a screen reader should say them. `prefix` is the entry's (`AiModelEntry`).
 */
export function describedBy(prefix: string, view: AiModelView): string {
  return [
    view.use === null ? null : 'use',
    'status',
    'facts',
    view.model.note === null ? null : 'note',
  ]
    .filter((part) => part !== null)
    .map((part) => `${prefix}-${part}`)
    .join(' ');
}

/**
 * One model of the on-device AI section, as a row: its name, what it is, where it stands and its buttons. The
 * name is the section's to give (`ng-content`): a radio button while the person can choose a model, a heading
 * otherwise. It must have the id `prefix + '-name'`, which names each button after its own words.
 *
 * The row is the model's entry for `ListFocus`. Its buttons are marked with their part, so that one that leaves
 * hands focus to another of the same kind.
 */
@Component({
  selector: 'ori-ai-model',
  imports: [MatButton, MatIcon, MatProgressBar, OriBytes],
  templateUrl: './ai-model.html',
  styleUrl: './ai-model.scss',
  host: { '[attr.data-ori-entry]': 'view().model.id' },
})
export class AiModelEntry {
  readonly view = input.required<AiModelView>();
  /** Starts every id in the row: unique in the window. */
  readonly prefix = input.required<string>();
  /** The person pressed one of the model's buttons. */
  readonly act = output<AiActionId>();

  protected readonly actions = AI_ACTIONS;
}
