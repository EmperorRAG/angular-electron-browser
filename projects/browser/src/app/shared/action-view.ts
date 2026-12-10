import { Component, computed, input, output } from '@angular/core';
import { MatButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { ACTION_LIMITS, type ActionView } from '@oriel/contract';

/**
 * What an extension shows in the toolbar's Extensions popup: lines of plain text and buttons, which Oriel draws.
 * Nothing the extension wrote is read as markup, and nothing of it styles itself: each line is text in a `<p>` of
 * Oriel's, in one of three tones Oriel chose, and each button runs a command the extension's manifest declares,
 * under the manifest's title for it, as a plain text button: Oriel's own rows, outside the view's box, are outlined.
 * The section's heading, the extension's name, is Oriel's and stands outside too.
 */
@Component({
  selector: 'ori-action-view',
  imports: [MatButton, MatIcon],
  template: `
    @for (line of lines(); track $index) {
      <p
        class="action-view__line"
        [class.action-view__line--muted]="line.tone === 'muted'"
        [class.action-view__line--warning]="line.tone === 'warning'"
      >
        @if (line.tone === 'warning') {
          <mat-icon class="action-view__icon" svgIcon="ori:warning" aria-hidden="true" />
        }
        <span class="action-view__text">{{ line.text }}</span>
      </p>
    }
    @if (buttons().length) {
      <div class="action-view__buttons">
        @for (button of buttons(); track $index) {
          <button
            matButton
            type="button"
            [attr.aria-describedby]="labelledBy() || null"
            (click)="pressed.emit(button.command)"
          >
            {{ button.label }}
          </button>
        }
      </div>
    }
  `,
  styles: `
    :host {
      display: block;
    }

    .action-view__line {
      display: flex;
      align-items: flex-start;
      gap: 8px;
      margin: 0;
      padding: 2px 12px;
      overflow-wrap: anywhere;
    }

    .action-view__line--muted {
      color: var(--mat-sys-on-surface-variant);
    }

    // Said by the warning sign as well as by the colour.
    .action-view__line--warning {
      color: var(--mat-sys-error);
    }

    .action-view__icon {
      flex: none;
      width: 20px;
      height: 20px;
    }

    .action-view__text {
      min-width: 0;
    }

    .action-view__buttons {
      display: flex;
      flex-wrap: wrap;
      gap: 4px;
      padding: 4px;
    }

    .action-view__buttons button {
      max-width: 100%;
      overflow-wrap: anywhere;
    }
  `,
})
export class ActionViewPart {
  /** What main published for the extension, already held to `ACTION_LIMITS`. */
  readonly view = input.required<ActionView>();
  /** The id of the section's heading, which describes each button: three of them may share a title. */
  readonly labelledBy = input('');
  /** A button was pressed: the command it runs. */
  readonly pressed = output<string>();

  // Main holds the view to the limits; drawn here, it is held to them once more.
  protected readonly lines = computed(() =>
    this.view()
      .lines.slice(0, ACTION_LIMITS.lines)
      .map((line) => ({ text: cut(line.text, ACTION_LIMITS.line), tone: line.tone })),
  );
  protected readonly buttons = computed(() =>
    this.view()
      .buttons.slice(0, ACTION_LIMITS.buttons)
      .map((button) => ({
        command: button.command,
        label: cut(button.label, ACTION_LIMITS.title),
      })),
  );
}

/** At most `limit` whole characters of `text`. */
function cut(text: string, limit: number): string {
  const characters = [...text];
  return characters.length > limit ? characters.slice(0, limit).join('') : text;
}
