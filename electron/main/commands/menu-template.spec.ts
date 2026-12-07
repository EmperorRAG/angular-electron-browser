import { COMMAND_IDS, type CommandId, commandKeys, type OrielPlatform } from '@oriel/contract';
import { describe, expect, it } from 'vitest';
import { toAccelerator } from './accelerator';
import { type MenuEntry, menuGroups } from './menu-template';

const STATE = { appName: 'Oriel', bookmarksBarShown: false };
const PLATFORMS: readonly OrielPlatform[] = ['mac', 'windows', 'linux'];

type CommandEntry = Extract<MenuEntry, { readonly kind: 'command' }>;
const commandsOf = (platform: OrielPlatform): CommandEntry[] =>
  menuGroups(platform, STATE)
    .flatMap((group) => group.entries)
    .filter((entry): entry is CommandEntry => entry.kind === 'command');

describe('menuGroups', () => {
  it.each(PLATFORMS)('holds every command of the table on %s', (platform) => {
    const ids = new Set(commandsOf(platform).map((entry) => entry.id));
    expect([...ids].sort()).toEqual([...COMMAND_IDS].sort());
  });

  it.each(PLATFORMS)('registers every shortcut of every command exactly once on %s', (platform) => {
    const wanted = COMMAND_IDS.flatMap((id) =>
      commandKeys(id, platform === 'mac')
        .split(' ')
        .filter(Boolean)
        .map((keys) => `${id} ${toAccelerator(keys)}`),
    ).sort();
    const registered = commandsOf(platform)
      .filter((entry) => entry.accelerator !== null)
      .map((entry) => `${entry.id} ${entry.accelerator}`)
      .sort();

    expect(registered).toEqual(wanted);
    expect(wanted.every((line) => !line.endsWith('null'))).toBe(true);
  });

  it.each(PLATFORMS)('gives no accelerator to two commands on %s', (platform) => {
    const byAccelerator = new Map<string, CommandId>();
    for (const entry of commandsOf(platform)) {
      if (entry.accelerator) {
        expect(byAccelerator.get(entry.accelerator) ?? entry.id, entry.accelerator).toBe(entry.id);
        byAccelerator.set(entry.accelerator, entry.id);
      }
    }
  });

  it.each(PLATFORMS)('shows each command once at most on %s', (platform) => {
    const shown = commandsOf(platform)
      .filter((entry) => !entry.hidden)
      .map((entry) => entry.id);
    expect(new Set(shown).size).toBe(shown.length);
  });

  it('starts with the app’s own menu on macOS, with the settings in it, and ends with Window', () => {
    const groups = menuGroups('mac', STATE);
    expect(groups.map((group) => group.label)).toEqual([
      'Oriel',
      'File',
      'Edit',
      'View',
      'History',
      'Bookmarks',
      'Tab',
      'Window',
    ]);
    expect(groups[0]?.entries.some((e) => e.kind === 'command' && e.id === 'open.settings')).toBe(
      true,
    );
    expect(groups.at(-1)?.role).toBe('window');
  });

  it('puts the settings and the way out in File on Windows and Linux', () => {
    for (const platform of ['windows', 'linux'] as const) {
      const groups = menuGroups(platform, STATE);
      expect(groups.map((group) => group.label)).toEqual([
        'File',
        'Edit',
        'View',
        'History',
        'Bookmarks',
        'Tab',
      ]);
      const file = groups[0]?.entries ?? [];
      expect(file.some((e) => e.kind === 'command' && e.id === 'open.settings')).toBe(true);
      expect(file.at(-1)).toEqual({ kind: 'role', role: 'quit' });
    }
  });

  it('ticks the bookmarks bar item while the bar is shown', () => {
    const item = (shown: boolean): CommandEntry | undefined =>
      menuGroups('mac', { appName: 'Oriel', bookmarksBarShown: shown })
        .flatMap((group) => group.entries)
        .find(
          (entry): entry is CommandEntry =>
            entry.kind === 'command' && entry.id === 'bookmarks.toggleBar',
        );
    expect(item(true)?.checked).toBe(true);
    expect(item(false)?.checked).toBe(false);
  });
});
