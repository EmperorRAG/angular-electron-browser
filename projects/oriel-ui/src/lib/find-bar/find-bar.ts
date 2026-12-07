import {
  afterNextRender,
  booleanAttribute,
  Component,
  computed,
  ElementRef,
  input,
  model,
  output,
  viewChild,
} from '@angular/core';
import { MatIconButton } from '@angular/material/button';
import { MatFormField, MatLabel, MatSuffix } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatInput } from '@angular/material/input';
import { MatTooltip } from '@angular/material/tooltip';

/**
 * Find in page (Mod+F). The match count is a WAI-ARIA `status` live region, so “3 of 12” and
 * “No matches” are announced without moving focus (WCAG 4.1.3).
 *
 * Keys while the field has focus: Enter = next, Shift+Enter = previous, Escape = close.
 */
@Component({
  selector: 'ori-find-bar',
  imports: [MatFormField, MatLabel, MatSuffix, MatInput, MatIconButton, MatIcon, MatTooltip],
  templateUrl: './find-bar.html',
  styleUrl: './find-bar.scss',
  host: {
    class: 'ori-find-bar',
    role: 'search',
    'aria-label': 'Find in page',
  },
})
export class OriFindBar {
  /** Search text. Two-way: `[(query)]`. */
  readonly query = model('');
  /** 1-based index of the highlighted match; 0 when there is none. */
  readonly activeMatch = input(0);
  readonly totalMatches = input(0);
  /** Focus the field when the bar appears. */
  readonly autoFocus = input(true, { transform: booleanAttribute });

  readonly next = output<void>();
  readonly previous = output<void>();
  readonly closed = output<void>();

  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');

  protected readonly hasMatches = computed(() => this.totalMatches() > 0);
  protected readonly status = computed(() => {
    if (!this.query()) {
      return '';
    }
    return this.hasMatches() ? `${this.activeMatch()} of ${this.totalMatches()}` : 'No matches';
  });

  private readonly focusOnFirstRender = afterNextRender(() => {
    if (this.autoFocus()) {
      this.focus();
    }
  });

  focus(): void {
    this.field().nativeElement.focus();
    this.field().nativeElement.select();
  }

  protected step(event: Event, direction: 'next' | 'previous'): void {
    event.preventDefault();
    if (this.hasMatches()) {
      (direction === 'next' ? this.next : this.previous).emit();
    }
  }
}
