import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { appIcons } from './app-icon';

/** The files `npm run app-icon` writes, which the build copies beside main.js. */
const ICONS = path.resolve(__dirname, '..', '..', 'icons');

describe('appIcons', () => {
  it('gives the Dock a picture on a Mac only when Oriel runs unpackaged', () => {
    expect(appIcons('mac', false)).toEqual({ window: null, dock: 'oriel-mac.png' });
    expect(appIcons('mac', true)).toEqual({ window: null, dock: null });
  });

  it('gives windows the .ico file on Windows only when Oriel runs unpackaged', () => {
    expect(appIcons('windows', false)).toEqual({ window: 'oriel.ico', dock: null });
    expect(appIcons('windows', true)).toEqual({ window: null, dock: null });
  });

  it('gives windows the picture on Linux, packaged or not', () => {
    expect(appIcons('linux', false)).toEqual({ window: 'oriel.png', dock: null });
    expect(appIcons('linux', true)).toEqual({ window: 'oriel.png', dock: null });
  });

  it('names only files that the icon tool has written', () => {
    const named = (['mac', 'windows', 'linux'] as const)
      .flatMap((platform) => [appIcons(platform, false), appIcons(platform, true)])
      .flatMap(({ window, dock }) => [window, dock])
      .filter((name) => name !== null);
    expect(new Set(named)).toEqual(new Set(['oriel-mac.png', 'oriel.ico', 'oriel.png']));
    for (const name of named) {
      expect(existsSync(path.join(ICONS, name)), name).toBe(true);
    }
  });
});
