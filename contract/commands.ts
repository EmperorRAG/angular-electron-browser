/**
 * Every browser command, in one table. It feeds the application menu and the key matchers in the main process,
 * and the shortcut hints (`oriKeys`, `aria-keyshortcuts`) in the window UI, so the four can never disagree.
 *
 * Shortcuts use the design system's grammar (`projects/oriel-ui/src/lib/shortcut/keys.ts`): `Mod` is Command on
 * macOS and Control elsewhere. Alternatives are separated by a space; the first one is the one people are shown.
 */
import type { OrielPlatform } from './state';

export interface CommandSpec {
  /** Menu and tooltip text. Sentence case, verb first. */
  readonly label: string;
  readonly keys?: string;
  /** Replaces `keys` on macOS. `''`: the command has no shortcut there. */
  readonly macKeys?: string;
  /** Replaces `keys` on Windows. `''`: the command has no shortcut there. */
  readonly windowsKeys?: string;
  /**
   * Reserved shortcuts are handled before the page sees the key, so a page cannot take them. Everything else goes
   * to the page first and reaches the browser only if the page leaves it alone.
   */
  readonly reserved?: true;
  /** Who carries the command out. A `ui` command is sent to the window UI as a `command` event. */
  readonly handler: 'main' | 'ui';
}

export const COMMANDS = {
  'tab.new': { label: 'New tab', keys: 'Mod+T', reserved: true, handler: 'main' },
  'tab.close': { label: 'Close tab', keys: 'Mod+W', reserved: true, handler: 'main' },
  'tab.reopen': {
    label: 'Reopen closed tab',
    keys: 'Mod+Shift+T',
    reserved: true,
    handler: 'main',
  },
  'tab.next': {
    label: 'Next tab',
    keys: 'Ctrl+Tab Mod+PageDown',
    macKeys: 'Ctrl+Tab Alt+Mod+ArrowRight',
    reserved: true,
    handler: 'main',
  },
  'tab.previous': {
    label: 'Previous tab',
    keys: 'Ctrl+Shift+Tab Mod+PageUp',
    macKeys: 'Ctrl+Shift+Tab Alt+Mod+ArrowLeft',
    reserved: true,
    handler: 'main',
  },
  'tab.duplicate': { label: 'Duplicate tab', handler: 'main' },
  'tab.select1': { label: 'Go to tab 1', keys: 'Mod+1', reserved: true, handler: 'main' },
  'tab.select2': { label: 'Go to tab 2', keys: 'Mod+2', reserved: true, handler: 'main' },
  'tab.select3': { label: 'Go to tab 3', keys: 'Mod+3', reserved: true, handler: 'main' },
  'tab.select4': { label: 'Go to tab 4', keys: 'Mod+4', reserved: true, handler: 'main' },
  'tab.select5': { label: 'Go to tab 5', keys: 'Mod+5', reserved: true, handler: 'main' },
  'tab.select6': { label: 'Go to tab 6', keys: 'Mod+6', reserved: true, handler: 'main' },
  'tab.select7': { label: 'Go to tab 7', keys: 'Mod+7', reserved: true, handler: 'main' },
  'tab.select8': { label: 'Go to tab 8', keys: 'Mod+8', reserved: true, handler: 'main' },
  'tab.selectLast': { label: 'Go to the last tab', keys: 'Mod+9', reserved: true, handler: 'main' },
  'window.new': { label: 'New window', keys: 'Mod+N', reserved: true, handler: 'main' },
  'window.newPrivate': {
    label: 'New private window',
    keys: 'Mod+Shift+N',
    reserved: true,
    handler: 'main',
  },
  'window.close': { label: 'Close window', keys: 'Mod+Shift+W', reserved: true, handler: 'main' },
  // Reserved, so that no page can keep someone from leaving the browser. Windows has no shortcut for it:
  // there a browser ends when its last window is closed.
  'app.quit': { label: 'Quit', keys: 'Mod+Q', windowsKeys: '', reserved: true, handler: 'main' },
  'address.focus': {
    label: 'Go to the address bar',
    keys: 'Mod+L Alt+D',
    macKeys: 'Mod+L',
    reserved: true,
    handler: 'ui',
  },
  'pane.next': { label: 'Go to the next pane', keys: 'F6', reserved: true, handler: 'ui' },
  'pane.previous': {
    label: 'Go to the previous pane',
    keys: 'Shift+F6',
    reserved: true,
    handler: 'ui',
  },
  'nav.back': { label: 'Back', keys: 'Alt+ArrowLeft', macKeys: 'Mod+[', handler: 'main' },
  'nav.forward': { label: 'Forward', keys: 'Alt+ArrowRight', macKeys: 'Mod+]', handler: 'main' },
  'nav.reload': { label: 'Reload', keys: 'Mod+R F5', macKeys: 'Mod+R', handler: 'main' },
  'nav.reloadHard': { label: 'Reload without the cache', keys: 'Mod+Shift+R', handler: 'main' },
  'nav.stop': { label: 'Stop loading', handler: 'main' },
  'nav.home': { label: 'Home', keys: 'Alt+Home', macKeys: 'Mod+Shift+H', handler: 'main' },
  'find.open': { label: 'Find in page', keys: 'Mod+F', handler: 'ui' },
  'find.next': { label: 'Find next', keys: 'Mod+G F3', macKeys: 'Mod+G', handler: 'ui' },
  'find.previous': {
    label: 'Find previous',
    keys: 'Mod+Shift+G Shift+F3',
    macKeys: 'Mod+Shift+G',
    handler: 'ui',
  },
  'zoom.in': { label: 'Zoom in', keys: 'Mod+= Mod+Shift+=', handler: 'main' },
  'zoom.out': { label: 'Zoom out', keys: 'Mod+-', handler: 'main' },
  'zoom.reset': { label: 'Actual size', keys: 'Mod+0', handler: 'main' },
  'page.print': { label: 'Print', keys: 'Mod+P', handler: 'main' },
  // The window UI opens the translation popup for the active tab, which offers every language Oriel translates.
  'page.translate': { label: 'Translate page…', handler: 'ui' },
  'page.showOriginal': { label: 'Show original', handler: 'main' },
  'view.fullscreen': { label: 'Full screen', keys: 'F11', macKeys: 'Ctrl+Mod+F', handler: 'main' },
  'view.devtools': {
    label: 'Developer tools',
    keys: 'Ctrl+Shift+I F12',
    macKeys: 'Alt+Mod+I',
    handler: 'main',
  },
  'bookmarks.add': { label: 'Bookmark this tab', keys: 'Mod+D', handler: 'ui' },
  'bookmarks.toggleBar': { label: 'Show the bookmarks bar', keys: 'Mod+Shift+B', handler: 'main' },
  'open.history': { label: 'History', keys: 'Mod+H', macKeys: 'Mod+Y', handler: 'main' },
  'open.downloads': { label: 'Downloads', keys: 'Mod+J', macKeys: 'Mod+Shift+J', handler: 'main' },
  'open.bookmarks': {
    label: 'Bookmarks',
    keys: 'Mod+Shift+O',
    macKeys: 'Alt+Mod+B',
    handler: 'main',
  },
  'open.settings': { label: 'Settings', keys: 'Mod+,', handler: 'main' },
  'open.extensions': { label: 'Extensions', handler: 'main' },
  // Reserved, so that no page and no part of the window UI can keep the person from stopping an extension.
  'control.stop': {
    label: "Stop extensions' control",
    keys: 'Shift+Escape',
    reserved: true,
    handler: 'main',
  },
  'data.clear': {
    label: 'Clear browsing data',
    keys: 'Mod+Shift+Delete',
    macKeys: 'Mod+Shift+Backspace',
    handler: 'ui',
  },
  'menu.open': { label: 'Open the Oriel menu', keys: 'Alt+F', macKeys: '', handler: 'ui' },
} as const satisfies Record<string, CommandSpec>;

export type CommandId = keyof typeof COMMANDS;

export const COMMAND_IDS = Object.keys(COMMANDS) as readonly CommandId[];

/** `tab.select1` … `tab.select8`, in order: the command at index `n` goes to tab `n + 1`. */
export const TAB_SELECT_COMMANDS = [
  'tab.select1',
  'tab.select2',
  'tab.select3',
  'tab.select4',
  'tab.select5',
  'tab.select6',
  'tab.select7',
  'tab.select8',
] as const satisfies readonly CommandId[];

export function commandSpec(id: CommandId): CommandSpec {
  return COMMANDS[id];
}

/** The shortcut alternatives of a command on one platform, or `''` when it has none there. */
export function commandKeys(id: CommandId, platform: OrielPlatform): string {
  const spec: CommandSpec = COMMANDS[id];
  const own =
    platform === 'mac' ? spec.macKeys : platform === 'windows' ? spec.windowsKeys : undefined;
  return own ?? spec.keys ?? '';
}

/** The one shortcut to show for a command: the first alternative. */
export function primaryCommandKeys(id: CommandId, platform: OrielPlatform): string {
  return commandKeys(id, platform).split(' ')[0] ?? '';
}

export function isCommandId(value: unknown): value is CommandId {
  return typeof value === 'string' && Object.hasOwn(COMMANDS, value);
}
