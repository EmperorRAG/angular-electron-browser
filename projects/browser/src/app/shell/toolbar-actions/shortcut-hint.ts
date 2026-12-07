import { inject } from '@angular/core';
import { type CommandId, commandSpec } from '@oriel/contract';
import { detectPlatform, parseShortcuts, toShortcutLabel } from 'oriel-ui';
import { UiCommands } from '../../commands/ui-commands';

/**
 * A command's name with its shortcut, "Zoom out (Ctrl+-)", for a tooltip. It is for controls that have no room
 * for the shortcut beside their name, as menu items have; the control announces the shortcut itself with
 * `aria-keyshortcuts`. Call it in a field initialiser, and call what it returns inside a `computed`.
 */
export function shortcutHint(): (id: CommandId, label?: string) => string {
  const commands = inject(UiCommands);
  // As the `oriKeys` pipe formats it, so the hint reads like the shortcuts shown in the menu.
  const platform = detectPlatform();
  return (id, label = commandSpec(id).label) => {
    const keys = parseShortcuts(commands.keys(id), platform)
      .map((shortcut) => toShortcutLabel(shortcut, platform))
      .join(' / ');
    return keys ? `${label} (${keys})` : label;
  };
}
