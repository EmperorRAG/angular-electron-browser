import { Component, computed, input, linkedSignal, model, output, signal, viewChild } from '@angular/core';
import { Combobox, ComboboxPopup, ComboboxWidget } from '@angular/aria/combobox';
import { Listbox, Option } from '@angular/aria/listbox';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { OriAutoSelect } from '../auto-select/auto-select';
import { OriSecurityState, OriSuggestion, OriSuggestionKind } from '../models';
import { OriDisplayUrl, toDisplayUrl } from '../pipes/display-url';
import { OriShortcut } from '../shortcut/shortcut';

const KIND: Readonly<Record<OriSuggestionKind, { icon: string; label: string }>> = {
  search: { icon: 'ori:search', label: 'Search' },
  history: { icon: 'ori:history', label: 'History' },
  bookmark: { icon: 'ori:bookmark', label: 'Bookmark' },
  url: { icon: 'ori:public', label: 'Website' },
  tab: { icon: 'ori:tab', label: 'Switch to tab' },
};

const SECURITY: Readonly<Record<OriSecurityState, { icon: string; label: string }>> = {
  secure: { icon: 'ori:lock', label: 'Connection is secure — view site information' },
  insecure: { icon: 'ori:warning', label: 'Not secure — view site information' },
  local: { icon: 'ori:info', label: 'Local file — view site information' },
  internal: { icon: 'ori:settings', label: 'Oriel page' },
};

/**
 * The address and search field. An editable WAI-ARIA 1.2 combobox (Angular Aria `ngCombobox`, `role="combobox"`
 * on the input itself, `aria-expanded`, `aria-controls`, `aria-activedescendant`) with a listbox of suggestions.
 *
 * Shows the readable URL until focused, then the full URL, all selected (`oriAutoSelect`). Mod+L and Alt+D
 * focus it from anywhere. `query` is what the user typed: feed it to your suggestion source and pass the
 * results back through `suggestions`.
 */
@Component({
  selector: 'ori-omnibox',
  imports: [
    Combobox,
    ComboboxPopup,
    ComboboxWidget,
    Listbox,
    Option,
    MatButton,
    MatIconButton,
    MatIcon,
    MatTooltip,
    OriAutoSelect,
    OriDisplayUrl,
    OriShortcut,
  ],
  templateUrl: './omnibox.html',
  styleUrl: './omnibox.scss',
  host: {
    class: 'ori-omnibox',
    '[class.ori-omnibox--editing]': 'editing()',
    '[class.ori-omnibox--open]': 'popupOpen()',
  },
})
export class OriOmnibox {
  /** The committed page URL. Editing state resets whenever it changes. */
  readonly url = input('');
  readonly suggestions = input<readonly OriSuggestion[]>([]);
  readonly security = input<OriSecurityState>('secure');
  readonly placeholder = input('Search or type a web address');
  /** Accessible name of the field. */
  readonly label = input('Address and search bar');
  /** What the user has typed. Two-way: `[(query)]`. */
  readonly query = model('');

  /** A URL or search text the user committed (Enter, or a chosen suggestion). */
  readonly navigate = output<string>();
  readonly siteInfo = output<void>();

  private readonly combobox = viewChild.required(Combobox);

  protected readonly editing = signal(false);
  /** Field text: follows `url` until the user edits, and resets when the page URL changes. */
  protected readonly text = linkedSignal(() => this.url());
  protected readonly expanded = signal(false);
  protected readonly chosen = signal<string[]>([]);

  protected readonly shown = computed(() => (this.editing() ? this.text() : toDisplayUrl(this.text())));
  protected readonly popupOpen = computed(() => this.expanded() && this.suggestions().length > 0);
  protected readonly securityInfo = computed(() => SECURITY[this.security()]);
  protected readonly options = computed(() =>
    this.suggestions().map((suggestion) => ({
      suggestion,
      icon: KIND[suggestion.kind].icon,
      kind: KIND[suggestion.kind].label,
    })),
  );

  /** Puts focus in the field (and so selects its text). */
  focus(): void {
    this.combobox().element.focus();
  }

  protected onText(value: string): void {
    this.text.set(value);
    this.query.set(value);
    this.expanded.set(value.length > 0);
  }

  /**
   * Enter: the highlighted suggestion if the list is open (the first suggestion is the default match, as in
   * every browser), otherwise the typed text.
   */
  protected commit(event: Event): void {
    event.preventDefault();
    const choice = this.popupOpen() ? this.chosen()[0] : undefined;
    this.go(choice ?? this.text().trim());
  }

  protected pick(url: string): void {
    this.go(url);
  }

  private go(target: string): void {
    if (!target) {
      return;
    }
    this.text.set(target);
    this.expanded.set(false);
    this.chosen.set([]);
    this.navigate.emit(target);
  }

  protected revert(): void {
    if (!this.popupOpen()) {
      this.text.set(this.url());
      this.query.set('');
    }
  }

  protected stopEditing(): void {
    this.editing.set(false);
    this.expanded.set(false);
  }
}
