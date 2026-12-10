import { describe, expect, it } from 'vitest';
import {
  COMMAND_IDS,
  COMMANDS,
  type CommandSpec,
  commandKeys,
  commandSpec,
  isCommandId,
  primaryCommandKeys,
  TAB_SELECT_COMMANDS,
} from './commands';
import { createReservedMatcher } from '../electron/main/commands/shortcuts';
import type { OrielPlatform } from './state';

const PLATFORMS: readonly OrielPlatform[] = ['mac', 'windows', 'linux'];

describe('commandKeys', () => {
  it('gives a command without a shortcut of a platform’s own the same keys everywhere', () => {
    for (const platform of PLATFORMS) {
      expect(commandKeys('tab.new', platform)).toBe('Mod+T');
      expect(commandKeys('zoom.in', platform)).toBe('Mod+= Mod+Shift+=');
    }
  });

  it('gives macOS its own keys where the table has some, and nobody else those', () => {
    expect(commandKeys('open.history', 'mac')).toBe('Mod+Y');
    expect(commandKeys('open.history', 'windows')).toBe('Mod+H');
    expect(commandKeys('open.history', 'linux')).toBe('Mod+H');
    expect(commandKeys('tab.next', 'mac')).toBe('Ctrl+Tab Alt+Mod+ArrowRight');
    expect(commandKeys('tab.next', 'linux')).toBe('Ctrl+Tab Mod+PageDown');
  });

  it('reads empty keys of a platform’s own as no shortcut there', () => {
    // The Oriel menu opens with Alt+F, which macOS uses for typing.
    expect(commandKeys('menu.open', 'mac')).toBe('');
    expect(commandKeys('menu.open', 'windows')).toBe('Alt+F');
    expect(commandKeys('menu.open', 'linux')).toBe('Alt+F');
  });

  it('gives leaving the browser a shortcut on macOS and Linux and none on Windows', () => {
    expect(commandKeys('app.quit', 'mac')).toBe('Mod+Q');
    expect(commandKeys('app.quit', 'linux')).toBe('Mod+Q');
    expect(commandKeys('app.quit', 'windows')).toBe('');
  });

  it('is empty for a command that has no shortcut at all', () => {
    for (const platform of PLATFORMS) {
      expect(commandKeys('tab.duplicate', platform)).toBe('');
      expect(commandKeys('nav.stop', platform)).toBe('');
      expect(commandKeys('page.translate', platform)).toBe('');
      expect(commandKeys('page.showOriginal', platform)).toBe('');
    }
  });

  it.each(PLATFORMS)('never holds an empty alternative on %s', (platform) => {
    for (const id of COMMAND_IDS) {
      const keys = commandKeys(id, platform);
      // Readers split the alternatives at a space: two in a row would be a shortcut of no keys.
      expect(keys === '' || keys.split(' ').every((combo) => combo !== ''), id).toBe(true);
    }
  });
});

describe('primaryCommandKeys', () => {
  it('is the first alternative, which is the one people are shown', () => {
    expect(primaryCommandKeys('address.focus', 'linux')).toBe('Mod+L');
    expect(primaryCommandKeys('view.devtools', 'windows')).toBe('Ctrl+Shift+I');
    expect(primaryCommandKeys('view.devtools', 'mac')).toBe('Alt+Mod+I');
    expect(primaryCommandKeys('tab.new', 'mac')).toBe('Mod+T');
  });

  it('is empty where the command has no shortcut', () => {
    expect(primaryCommandKeys('tab.duplicate', 'mac')).toBe('');
    expect(primaryCommandKeys('menu.open', 'mac')).toBe('');
    expect(primaryCommandKeys('app.quit', 'windows')).toBe('');
    expect(primaryCommandKeys('app.quit', 'linux')).toBe('Mod+Q');
  });
});

describe('the command table', () => {
  it('reserves leaving the browser, so that no page can keep the key', () => {
    const quit: CommandSpec = commandSpec('app.quit');
    expect(quit.reserved).toBe(true);
    // The main process ends the browser: the window UI, which a page can cover, is not asked.
    expect(quit.handler).toBe('main');
  });

  it('names every command, and says who carries it out', () => {
    for (const id of COMMAND_IDS) {
      const spec: CommandSpec = COMMANDS[id];
      expect(spec.label.trim(), id).not.toBe('');
      expect(['main', 'ui'], id).toContain(spec.handler);
    }
  });

  it('has the window UI open the translation popup, and main put the original back', () => {
    const translate: CommandSpec = commandSpec('page.translate');
    expect(translate.label).toBe('Translate page…');
    expect(translate.handler).toBe('ui');
    expect(translate.reserved).toBeUndefined();
    const original: CommandSpec = commandSpec('page.showOriginal');
    expect(original.label).toBe('Show original');
    expect(original.handler).toBe('main');
    expect(original.reserved).toBeUndefined();
  });

  it('lists the commands that go to a tab by its place, first to eighth', () => {
    expect(TAB_SELECT_COMMANDS.map((id) => commandKeys(id, 'linux'))).toEqual([
      'Mod+1',
      'Mod+2',
      'Mod+3',
      'Mod+4',
      'Mod+5',
      'Mod+6',
      'Mod+7',
      'Mod+8',
    ]);
  });
});

describe('the commands of extensions', () => {
  it('opens the Extensions page from main, without a shortcut', () => {
    const spec: CommandSpec = commandSpec('open.extensions');
    expect(spec).toEqual({ label: 'Extensions', handler: 'main' });
  });

  it('stops extensions’ control from main by Shift+Escape, reserved before any page or the UI', () => {
    const spec: CommandSpec = commandSpec('control.stop');
    expect(spec).toEqual({
      label: 'Stop extensions’ control',
      keys: 'Shift+Escape',
      reserved: true,
      handler: 'main',
    });
  });

  it.each(PLATFORMS)('gives Shift+Escape to Stop alone on %s', (platform) => {
    const holders = COMMAND_IDS.filter((id) =>
      commandKeys(id, platform)
        .split(' ')
        .some((keys) => keys === 'Shift+Escape'),
    );
    expect(holders).toEqual(['control.stop']);
  });

  it.each(PLATFORMS)('has main take Shift+Escape for Stop on %s', (platform) => {
    const match = createReservedMatcher(platform);
    const key = (shift: boolean) => ({
      type: 'keyDown' as const,
      key: 'Escape',
      code: 'Escape',
      shift,
      control: false,
      alt: false,
      meta: false,
    });
    expect(match(key(true))).toBe('control.stop');
    // Escape alone is the page's and the UI's.
    expect(match(key(false))).toBeUndefined();
  });
});

describe('isCommandId', () => {
  it('knows every command of the table', () => {
    expect(COMMAND_IDS.length).toBeGreaterThan(40);
    expect(COMMAND_IDS.every(isCommandId)).toBe(true);
    expect(isCommandId('app.quit')).toBe(true);
  });

  it.each([
    'app.exit',
    'quit',
    'APP.QUIT',
    ' app.quit',
    'app.quit ',
    '',
    // Names every object has are no commands.
    'constructor',
    'toString',
    '__proto__',
    'hasOwnProperty',
    'valueOf',
  ])('refuses %j', (value) => {
    expect(isCommandId(value)).toBe(false);
  });

  it('refuses what is not text', () => {
    const values = [undefined, null, 0, 1, true, ['app.quit'], { id: 'app.quit' }, Symbol('q')];
    for (const value of values) {
      expect(isCommandId(value)).toBe(false);
    }
  });
});
