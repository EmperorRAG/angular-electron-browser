import { computed, Directive, input } from '@angular/core';
import { ToolbarWidget } from '@angular/aria/toolbar';
import { MatTooltip } from '@angular/material/tooltip';
import { detectPlatform, parseShortcuts, toAriaKeyshortcut } from '../shortcut/keys';

/**
 * One attribute turns an icon button into a complete toolbar action by composing two standalone
 * directives with `hostDirectives`:
 * - Angular Aria `ToolbarWidget` — roving focus inside an `ngToolbar` (one Tab stop, arrow keys between items),
 * - Angular Material `MatTooltip` — the visible name on hover and focus (WCAG 1.4.13 compliant).
 *
 * The same text becomes the accessible name, so the tooltip and what a screen reader announces never drift.
 *
 * ```html
 * <div ngToolbar aria-label="Navigation">
 *   <button matIconButton oriToolbarAction="Back" actionShortcut="Alt+ArrowLeft" [disabled]="!canGoBack()" (click)="back()">
 *     <mat-icon svgIcon="ori:arrow_back" aria-hidden="true" />
 *   </button>
 * </div>
 * ```
 */
@Directive({
  selector: '[oriToolbarAction]',
  hostDirectives: [
    { directive: ToolbarWidget, inputs: ['disabled'] },
    { directive: MatTooltip, inputs: ['matTooltip: oriToolbarAction', 'matTooltipPosition: tooltipPosition'] },
  ],
  host: {
    '[attr.aria-label]': 'label()',
    '[attr.aria-keyshortcuts]': 'ariaKeyshortcuts()',
  },
})
export class OriToolbarAction {
  /** Accessible name and tooltip text. Required: icon-only buttons have no other name. */
  readonly label = input.required<string>({ alias: 'oriToolbarAction' });
  /** Announce a shortcut handled elsewhere (same grammar as `oriShortcut`), e.g. `Alt+ArrowLeft`. */
  readonly actionShortcut = input<string>('');

  private readonly platform = detectPlatform();

  protected readonly ariaKeyshortcuts = computed(
    () => parseShortcuts(this.actionShortcut(), this.platform).map(toAriaKeyshortcut).join(' ') || null,
  );
}
