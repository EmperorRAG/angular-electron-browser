import { LiveAnnouncer } from '@angular/cdk/a11y';
import {
  afterNextRender,
  booleanAttribute,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  linkedSignal,
  model,
  output,
  viewChild,
} from '@angular/core';
import type { FormValueControl } from '@angular/forms/signals';
import { MatIconButton } from '@angular/material/button';
import { MatFormField, MatLabel, MatSuffix } from '@angular/material/form-field';
import { MatIcon } from '@angular/material/icon';
import { MatInput } from '@angular/material/input';
import { MatTooltip } from '@angular/material/tooltip';
import { OriFindSearching } from '../models';

/** How long the count has to hold still before it is said: typing a word says one result, not one per letter. */
const SETTLE_MS = 700;

interface Counts {
  readonly active: number;
  readonly total: number;
}

/** What the count is worked out from. */
interface CountSource extends Counts {
  readonly empty: boolean;
  readonly searching: OriFindSearching;
}

/**
 * Find in page (Mod+F). A custom Signal Forms control: it implements `FormValueControl<string>`, so it binds
 * with `[formField]` like a native input. The parent owns the model; the bar emits `touch` on blur, and
 * `focusBoundControl()` reaches `focus()`.
 *
 * The count follows `searching`. While the page is searched for words that have just changed (`query`), the
 * last count that was an answer stays on show, so it does not blink at every letter. While another page is
 * searched (`page`), nothing is known and nothing shows. "No matches" shows only once `searching` is `false`.
 *
 * The count is said once, through the live announcer, when it has held still for a moment after the person
 * typed or stepped: one result for a word, not one per letter, and nothing for a value written from outside.
 *
 * Keys while the field has focus: Enter = next, Shift+Enter = previous, Escape = close. A shortcut of the
 * application's own (Find next, Find previous) steps through `step()`, so its result is said as well.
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
export class OriFindBar implements FormValueControl<string> {
  /** Search text. Bound by `[formField]`, or two-way with `[(value)]`. */
  readonly value = model('');
  /** 1-based index of the highlighted match; 0 when there is none. */
  readonly activeMatch = input(0);
  readonly totalMatches = input(0);
  /** Why the counts are not the answer for `value` yet, or `false` once they are. */
  readonly searching = input<OriFindSearching>(false);
  /** Focus the field when the bar appears. */
  readonly autoFocus = input(true, { transform: booleanAttribute });

  readonly next = output<void>();
  readonly previous = output<void>();
  readonly closed = output<void>();
  /** Marks the field touched when focus leaves it (the Signal Forms contract). */
  readonly touch = output<void>();

  private readonly announcer = inject(LiveAnnouncer);
  private readonly field = viewChild.required<ElementRef<HTMLInputElement>>('field');

  /**
   * The counts on show: the answer once `searching` is `false`; the last answer while the page is searched for
   * words that have just changed; none while another page is searched, or while the field is empty.
   */
  protected readonly shown = linkedSignal<CountSource, Counts | null>({
    source: () => ({
      empty: this.value() === '',
      searching: this.searching(),
      active: this.activeMatch(),
      total: this.totalMatches(),
    }),
    computation: ({ empty, searching, active, total }, previous) => {
      if (empty || searching === 'page') {
        return null;
      }
      return searching === false ? { active, total } : (previous?.value ?? null);
    },
  });

  protected readonly hasMatches = computed(() => (this.shown()?.total ?? 0) > 0);
  protected readonly count = computed(() => {
    const shown = this.shown();
    if (!shown) {
      return '';
    }
    return shown.total > 0 ? `${shown.active} of ${shown.total}` : 'No matches';
  });

  /**
   * How often the person has typed or stepped since `value` was last written from outside. A count is worth
   * saying only after that: a bar that came back with its tab has nothing new to say.
   */
  private readonly asked = linkedSignal({ source: this.value, computation: () => 0 });

  /** The count as it is said: only an answer, never one that is kept while the page is searched. */
  private readonly said = computed(() =>
    this.value() !== '' && this.searching() === false ? this.count() : '',
  );

  /** Says the count politely once it has held still, so only the result of the whole word is heard. */
  private readonly announcing = effect((onCleanup) => {
    const said = this.said();
    if (this.asked() === 0 || !said) {
      return;
    }
    const timer = setTimeout(() => void this.announcer.announce(said, 'polite'), SETTLE_MS);
    onCleanup(() => clearTimeout(timer));
  });

  private readonly focusOnFirstRender = afterNextRender(() => {
    if (this.autoFocus()) {
      this.focus();
    }
  });

  /** Puts the caret in the field, with its text selected. `focusBoundControl()` calls it. */
  focus(): void {
    this.field().nativeElement.focus();
    this.field().nativeElement.select();
  }

  /**
   * Steps for a shortcut of the application's own (Find next, Find previous): `next` or `previous` is emitted,
   * and the count that follows is said, as after Enter. A step the bar has not heard of is a count written
   * from outside, which is never said.
   *
   * It does not ask whether a match is known, as Enter and the two buttons do: such a shortcut may be pressed
   * while the page is still searched, and "No matches" is worth saying once more to someone who asked again.
   */
  step(direction: 'next' | 'previous'): void {
    this.asked.update((count) => count + 1);
    (direction === 'next' ? this.next : this.previous).emit();
  }

  protected onInput(text: string): void {
    this.value.set(text);
    this.asked.update((count) => count + 1);
  }

  protected onEnter(event: Event, direction: 'next' | 'previous'): void {
    event.preventDefault();
    this.go(direction);
  }

  /** Enter and the two buttons step only while there is a match to go to. A disabled button can still be pressed. */
  protected go(direction: 'next' | 'previous'): void {
    if (this.hasMatches()) {
      this.step(direction);
    }
  }
}
