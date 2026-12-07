import { computed, Directive, input, isDevMode, output } from '@angular/core';
import {
  detectPlatform,
  isCharacterKeyShortcut,
  matchesShortcut,
  parseShortcuts,
  toAriaKeyshortcut,
  toShortcutLabel,
} from './keys';

/**
 * Where a shortcut listens:
 * - `global`: anywhere in the document (modifier shortcuts only — see WCAG 2.1.4),
 * - `element`: only while focus is inside the host,
 * - `none`: listen nowhere; only announce it (the shortcut is handled elsewhere, e.g. an Electron accelerator).
 */
export type OriShortcutScope = 'global' | 'element' | 'none';

/**
 * Binds one or more keyboard shortcuts to an element and exposes them to assistive technology
 * through `aria-keyshortcuts` (WAI-ARIA 1.2), so the shortcut is never a secret.
 *
 * ```html
 * <button matIconButton aria-label="New tab" [oriShortcut]="'Mod+T'" (oriShortcutTriggered)="newTab()">…</button>
 * ```
 */
@Directive({
  selector: '[oriShortcut]',
  exportAs: 'oriShortcut',
  host: {
    '[attr.aria-keyshortcuts]': 'ariaKeyshortcuts()',
    '(keydown)': 'handle($event, "element")',
    '(document:keydown)': 'handle($event, "global")',
  },
})
export class OriShortcut {
  /** Space-separated combos, e.g. `'Mod+L Alt+D'`. */
  readonly shortcut = input.required<string>({ alias: 'oriShortcut' });
  readonly scope = input<OriShortcutScope>('global', { alias: 'oriShortcutScope' });
  readonly triggered = output<KeyboardEvent>({ alias: 'oriShortcutTriggered' });

  private readonly platform = detectPlatform();

  private readonly parsed = computed(() => {
    const shortcuts = parseShortcuts(this.shortcut(), this.platform);
    if (isDevMode() && this.scope() === 'global') {
      const unsafe = shortcuts.find(isCharacterKeyShortcut);
      if (unsafe) {
        throw new Error(
          `oriShortcut: "${unsafe.key}" is a single-character shortcut. WCAG 2.1.4 only allows it while the ` +
            `component has focus — set oriShortcutScope="element" or add Control/Alt/Meta.`,
        );
      }
    }
    return shortcuts;
  });

  protected readonly ariaKeyshortcuts = computed(() => this.parsed().map(toAriaKeyshortcut).join(' ') || null);

  /** The first shortcut, formatted for this platform (`Ctrl+T` / `⌘T`) — for menus and tooltips. */
  readonly label = computed(() => {
    const [first] = this.parsed();
    return first ? toShortcutLabel(first, this.platform) : '';
  });

  protected handle(event: Event, source: Exclude<OriShortcutScope, 'none'>): void {
    if (!(event instanceof KeyboardEvent) || this.scope() !== source || event.defaultPrevented || event.isComposing) {
      return;
    }
    if (this.parsed().some((shortcut) => matchesShortcut(event, shortcut))) {
      event.preventDefault();
      this.triggered.emit(event);
    }
  }
}
