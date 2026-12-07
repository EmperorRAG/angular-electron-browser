import { Pipe, PipeTransform } from '@angular/core';
import { detectPlatform, parseShortcuts, toShortcutLabel } from './keys';

/**
 * Formats a shortcut combo for the current platform: `{{ 'Mod+Shift+T' | oriKeys }}` → `Ctrl+Shift+T` or `⇧⌘T`.
 * Pair it with `oriShortcut` (or `aria-keyshortcuts`) so the visible hint and the announced one agree.
 */
@Pipe({ name: 'oriKeys' })
export class OriKeys implements PipeTransform {
  private readonly platform = detectPlatform();

  transform(combo: string | null | undefined): string {
    if (!combo) {
      return '';
    }
    return parseShortcuts(combo, this.platform)
      .map((shortcut) => toShortcutLabel(shortcut, this.platform))
      .join(' / ');
  }
}
