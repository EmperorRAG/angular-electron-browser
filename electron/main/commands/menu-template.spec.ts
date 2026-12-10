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
      commandKeys(id, platform)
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

  it('ends the app’s own menu on macOS with the way out, under the app’s name', () => {
    const own = menuGroups('mac', { appName: 'Oriel Nightly', bookmarksBarShown: false })[0];
    expect(own?.label).toBe('Oriel Nightly');
    expect(own?.entries.at(-1)).toEqual({
      kind: 'command',
      id: 'app.quit',
      label: 'Quit Oriel Nightly',
      accelerator: 'CommandOrControl+Q',
    });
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
      expect(file.at(-1)).toMatchObject({ kind: 'command', id: 'app.quit' });
    }
  });

  it('names the way out as each system does, and gives it no shortcut on Windows', () => {
    const last = (platform: OrielPlatform): MenuEntry | undefined =>
      menuGroups(platform, STATE)[0]?.entries.at(-1);
    expect(last('windows')).toEqual({
      kind: 'command',
      id: 'app.quit',
      label: 'Exit',
      accelerator: null,
    });
    expect(last('linux')).toEqual({
      kind: 'command',
      id: 'app.quit',
      label: 'Quit',
      accelerator: 'CommandOrControl+Q',
    });
  });

  it.each(PLATFORMS)('leaves the way out to no role of Electron’s on %s', (platform) => {
    // A role's shortcut is Electron's own: it reaches the menu only after the page, which may keep the key.
    const roles = menuGroups(platform, STATE)
      .flatMap((group) => group.entries)
      .flatMap((entry) => (entry.kind === 'role' ? [entry.role as string] : []));
    expect(roles).not.toContain('quit');
  });

  it.each(PLATFORMS)(
    'puts translation in View, between the zoom and full screen, on %s',
    (platform) => {
      const view = menuGroups(platform, STATE).find((group) => group.label === 'View');
      const shown = (view?.entries ?? []).flatMap((entry) =>
        entry.kind === 'separator'
          ? ['-']
          : entry.kind === 'command' && !entry.hidden
            ? [entry.id]
            : [],
      );
      const at = shown.indexOf('page.translate');
      expect(shown.slice(at - 2, at + 4)).toEqual([
        'zoom.reset',
        '-',
        'page.translate',
        'page.showOriginal',
        '-',
        'view.fullscreen',
      ]);
      const labels = (view?.entries ?? []).flatMap((entry) =>
        entry.kind === 'command' && entry.id.startsWith('page.') ? [entry.label] : [],
      );
      expect(labels).toEqual(['Translate page…', 'Show original']);
    },
  );

  it.each(PLATFORMS)('lists Extensions in View, right after Downloads, on %s', (platform) => {
    const view = menuGroups(platform, STATE).find((group) => group.label === 'View');
    const shown = (view?.entries ?? []).flatMap((entry) =>
      entry.kind === 'command' && !entry.hidden ? [entry.id] : [],
    );
    const at = shown.indexOf('open.downloads');
    expect(shown.slice(at, at + 2)).toEqual(['open.downloads', 'open.extensions']);
    const item = view?.entries.find(
      (entry): entry is CommandEntry => entry.kind === 'command' && entry.id === 'open.extensions',
    );
    expect(item).toEqual({
      kind: 'command',
      id: 'open.extensions',
      label: 'Extensions',
      accelerator: null,
    });
  });

  it('shows Stop in the app’s own menu on macOS, after the settings, where no extension reaches', () => {
    const groups = menuGroups('mac', STATE);
    const own = groups[0]?.entries ?? [];
    const ids = own.flatMap((entry) => (entry.kind === 'command' ? [entry.id] : []));
    expect(ids.indexOf('control.stop')).toBeGreaterThan(ids.indexOf('open.settings'));
    expect(own.find((e) => e.kind === 'command' && e.id === 'control.stop')).toEqual({
      kind: 'command',
      id: 'control.stop',
      label: 'Stop extensions’ control',
      accelerator: 'Shift+Escape',
    });
    // Nowhere else on macOS.
    const elsewhere = groups
      .slice(1)
      .flatMap((group) => group.entries)
      .filter((e) => e.kind === 'command' && e.id === 'control.stop');
    expect(elsewhere).toEqual([]);
  });

  it('keeps Stop as an unseen item at the end of View on Windows and Linux, for its key', () => {
    for (const platform of ['windows', 'linux'] as const) {
      const groups = menuGroups(platform, STATE);
      const view = groups.find((group) => group.label === 'View');
      expect(view?.entries.at(-1)).toEqual({
        kind: 'command',
        id: 'control.stop',
        label: 'Stop extensions’ control',
        accelerator: 'Shift+Escape',
        hidden: true,
      });
      const all = groups
        .flatMap((group) => group.entries)
        .filter((e) => e.kind === 'command' && e.id === 'control.stop');
      expect(all).toHaveLength(1);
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
