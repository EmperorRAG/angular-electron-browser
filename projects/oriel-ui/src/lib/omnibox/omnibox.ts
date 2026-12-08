import {
  booleanAttribute,
  Component,
  computed,
  ElementRef,
  input,
  linkedSignal,
  model,
  output,
  Signal,
  signal,
  viewChild,
} from '@angular/core';
import { Combobox, ComboboxPopup, ComboboxWidget } from '@angular/aria/combobox';
import type { FormValueControl } from '@angular/forms/signals';
import { Listbox, Option } from '@angular/aria/listbox';
import { MatButton, MatIconButton } from '@angular/material/button';
import { MatIcon } from '@angular/material/icon';
import { MatTooltip } from '@angular/material/tooltip';
import { OriAutoSelect } from '../auto-select/auto-select';
import { OriSecurityState, OriSuggestion, OriSuggestionKind } from '../models';
import { OriDisplayUrl, toDisplayUrl } from '../pipes/display-url';
import { OriShortcut, OriShortcutScope } from '../shortcut/shortcut';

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

/** What the field's text follows. */
interface TextSource {
  readonly url: string;
  readonly value: string;
}

/**
 * The address and search field. An editable WAI-ARIA 1.2 combobox (Angular Aria `ngCombobox`, `role="combobox"`
 * on the input itself, `aria-expanded`, `aria-controls`, `aria-activedescendant`) with a listbox of suggestions.
 *
 * A custom Signal Forms control: it implements `FormValueControl<string>`, so it binds with `[formField]`. Its
 * `value` is the edit buffer, what the person typed: empty when they are not editing. Feed it to your suggestion
 * source and pass the results back through `suggestions`. A suggestion of kind `tab` is an open tab: choosing it
 * emits `switchTab` with the tab's id, never `navigate`.
 *
 * Shows the readable URL until focused, then the full URL, all selected (`oriAutoSelect`). `shortcut` (Mod+L
 * and Alt+D by default) focuses it from anywhere, unless `shortcuts` is off.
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
export class OriOmnibox implements FormValueControl<string> {
  /** The committed page URL. Editing state resets whenever it changes. */
  readonly url = input('');
  readonly suggestions = input<readonly OriSuggestion[]>([]);
  readonly security = input<OriSecurityState>('secure');
  readonly placeholder = input('Search or type a web address');
  /** Accessible name of the field. */
  readonly label = input('Address and search bar');
  /**
   * What the person has typed: the edit buffer, empty while they are not editing. Bound by `[formField]`, or
   * two-way with `[(value)]`. A value written from outside shows in the field, or the address when it is empty.
   */
  readonly value = model('');
  /** The popup that the site-information button opens is showing (`aria-expanded` on the button). */
  readonly siteInfoExpanded = input(false, { transform: booleanAttribute });
  /** The keys that put focus in the field, in `oriShortcut`'s grammar. Announced with `aria-keyshortcuts`. */
  readonly shortcut = input('Mod+L Alt+D');
  /** Listen for `shortcut` here. Turn off when the shell already handles the keys (e.g. Electron accelerators). */
  readonly shortcuts = input(true, { transform: booleanAttribute });

  /** A URL or search text the user committed (Enter, or a chosen suggestion). */
  readonly navigate = output<string>();
  /** The id of the open tab the person chose to switch to (a suggestion of kind `tab`). Nothing is loaded. */
  readonly switchTab = output<string>();
  readonly siteInfo = output<void>();
  /** Marks the field touched when focus leaves it (the Signal Forms contract). */
  readonly touch = output<void>();

  private readonly combobox = viewChild.required(Combobox);
  private readonly siteInfoTrigger = viewChild('siteInfoTrigger', { read: ElementRef<HTMLElement> });

  /**
   * The site-information button, for the popup it opens to hang from. The button is drawn anew when the
   * connection changes kind ("Not secure" is a button with words), so read this when it is needed.
   */
  readonly siteInfoButton: Signal<HTMLElement | undefined> = computed(
    () => this.siteInfoTrigger()?.nativeElement,
  );

  protected readonly editing = signal(false);
  /**
   * The field's text. A new `url` always shows the address. A `value` written from outside shows itself, or
   * the address when it is empty. What the person types sets it directly (`onText`).
   */
  protected readonly text = linkedSignal<TextSource, string>({
    source: () => ({ url: this.url(), value: this.value() }),
    computation: ({ url, value }, previous) =>
      previous && previous.source.url !== url ? url : value || url,
  });
  /** The list of suggestions is open. A new page closes it. */
  protected readonly expanded = linkedSignal({ source: this.url, computation: () => false });
  /** The id of the highlighted suggestion. */
  protected readonly chosen = signal<string[]>([]);

  protected readonly shown = computed(() => (this.editing() ? this.text() : toDisplayUrl(this.text())));
  protected readonly popupOpen = computed(() => this.expanded() && this.suggestions().length > 0);
  protected readonly securityInfo = computed(() => SECURITY[this.security()]);
  protected readonly shortcutScope = computed<OriShortcutScope>(() => (this.shortcuts() ? 'global' : 'none'));
  protected readonly options = computed(() =>
    this.suggestions().map((suggestion) => ({
      suggestion,
      icon: KIND[suggestion.kind].icon,
      kind: KIND[suggestion.kind].label,
    })),
  );

  /** Puts focus in the field (and so selects its text). `focusBoundControl()` calls it. */
  focus(): void {
    this.combobox().element.focus();
  }

  protected onText(text: string): void {
    // The value first: the text is set after it, so it is not worked out again from the value.
    this.value.set(text);
    this.text.set(text);
    this.expanded.set(text.length > 0);
  }

  /**
   * Enter: the highlighted suggestion if the list is open (the first suggestion is the default match, as in
   * every browser), otherwise the typed text.
   */
  protected commit(event: Event): void {
    event.preventDefault();
    const id = this.popupOpen() ? this.chosen()[0] : undefined;
    const choice = id === undefined ? undefined : this.suggestions().find((each) => each.id === id);
    if (choice) {
      this.choose(choice);
    } else {
      this.go(this.text().trim());
    }
  }

  /** A suggestion chosen with Enter or a click: a page to load, or an open tab to switch to. */
  protected choose(suggestion: OriSuggestion): void {
    if (suggestion.kind !== 'tab') {
      this.go(suggestion.url);
      return;
    }
    // This tab stays on its own page: the field shows its address again.
    this.expanded.set(false);
    this.chosen.set([]);
    this.value.set('');
    this.text.set(this.url());
    this.switchTab.emit(suggestion.tabId);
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
      this.value.set('');
      this.text.set(this.url());
    }
  }

  protected stopEditing(): void {
    this.editing.set(false);
    this.expanded.set(false);
    this.touch.emit();
  }
}
