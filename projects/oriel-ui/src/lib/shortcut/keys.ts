/**
 * Keyboard-shortcut grammar shared by `oriShortcut`, `oriToolbarAction` and the `oriKeys` pipe.
 *
 * A combo is modifiers and one key joined by `+`: `Mod+T`, `Shift+Mod+T`, `Alt+ArrowLeft`, `F6`.
 * `Mod` is Meta (⌘) on macOS and Control elsewhere. Keys use UI Events `KeyboardEvent.key` names,
 * which is also what WAI-ARIA 1.2 requires inside `aria-keyshortcuts`.
 */
export type OriPlatform = 'mac' | 'other';

export interface OriParsedShortcut {
  readonly key: string;
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  readonly meta: boolean;
}

const MODIFIER_ALIASES: Readonly<Record<string, keyof Omit<OriParsedShortcut, 'key'> | 'mod'>> = {
  mod: 'mod',
  control: 'ctrl',
  ctrl: 'ctrl',
  alt: 'alt',
  option: 'alt',
  shift: 'shift',
  meta: 'meta',
  cmd: 'meta',
  command: 'meta',
};

export function detectPlatform(): OriPlatform {
  const nav = globalThis.navigator as (Navigator & { userAgentData?: { platform?: string } }) | undefined;
  const platform = nav?.userAgentData?.platform ?? nav?.platform ?? '';
  return /mac|iphone|ipad/i.test(platform) ? 'mac' : 'other';
}

export function parseShortcut(combo: string, platform: OriPlatform): OriParsedShortcut {
  const parts = combo.split('+').map((part) => part.trim());
  // `+` itself is written `Shift+Equal`-style by callers; an empty trailing part means a literal '+'.
  const rawKey = parts.pop() || '+';
  const flags = { ctrl: false, alt: false, shift: false, meta: false };
  for (const part of parts) {
    const alias = MODIFIER_ALIASES[part.toLowerCase()];
    if (!alias) {
      throw new Error(`oriShortcut: unknown modifier "${part}" in "${combo}".`);
    }
    if (alias === 'mod') {
      flags[platform === 'mac' ? 'meta' : 'ctrl'] = true;
    } else {
      flags[alias] = true;
    }
  }
  const key = rawKey.length === 1 ? rawKey.toUpperCase() : rawKey;
  return { key, ...flags };
}

export function matchesShortcut(event: KeyboardEvent, shortcut: OriParsedShortcut): boolean {
  const key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
  return (
    key === shortcut.key &&
    event.ctrlKey === shortcut.ctrl &&
    event.altKey === shortcut.alt &&
    event.shiftKey === shortcut.shift &&
    event.metaKey === shortcut.meta
  );
}

/** WAI-ARIA 1.2 `aria-keyshortcuts` token: UI Events modifier names, then the key. */
export function toAriaKeyshortcut(shortcut: OriParsedShortcut): string {
  const parts: string[] = [];
  if (shortcut.ctrl) parts.push('Control');
  if (shortcut.alt) parts.push('Alt');
  if (shortcut.shift) parts.push('Shift');
  if (shortcut.meta) parts.push('Meta');
  parts.push(shortcut.key === ' ' ? 'Space' : shortcut.key);
  return parts.join('+');
}

const KEY_LABELS: Readonly<Record<string, string>> = {
  ArrowLeft: '←',
  ArrowRight: '→',
  ArrowUp: '↑',
  ArrowDown: '↓',
  Escape: 'Esc',
  Delete: 'Del',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
  ' ': 'Space',
};

/** What people read in menus and tooltips: `Ctrl+Shift+T` on Windows/Linux, `⇧⌘T` on macOS. */
export function toShortcutLabel(shortcut: OriParsedShortcut, platform: OriPlatform): string {
  const key = KEY_LABELS[shortcut.key] ?? shortcut.key;
  if (platform === 'mac') {
    return `${shortcut.ctrl ? '⌃' : ''}${shortcut.alt ? '⌥' : ''}${shortcut.shift ? '⇧' : ''}${shortcut.meta ? '⌘' : ''}${key}`;
  }
  return [shortcut.ctrl && 'Ctrl', shortcut.alt && 'Alt', shortcut.shift && 'Shift', shortcut.meta && 'Win', key]
    .filter(Boolean)
    .join('+');
}

/**
 * WCAG 2.2 SC 2.1.4 (Character Key Shortcuts): a shortcut made of a single printable character with no
 * Control/Alt/Meta must not be active everywhere — only while its own component has focus.
 */
export function isCharacterKeyShortcut(shortcut: OriParsedShortcut): boolean {
  return !shortcut.ctrl && !shortcut.alt && !shortcut.meta && shortcut.key.length === 1;
}

export function parseShortcuts(value: string, platform: OriPlatform): readonly OriParsedShortcut[] {
  return value
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((combo) => parseShortcut(combo, platform));
}
