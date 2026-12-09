import type { OrielPlatform } from '@oriel/contract';

/** The icon files a run shows itself, by their names in the icons folder (`ICONS_FOLDER` in `paths.ts`). */
export interface AppIcons {
  /** What every window is given as its icon. `null`: the system has an icon for them already. */
  readonly window: string | null;
  /** What the Dock is given. `null`: the Dock has Oriel's icon already, or the system has no Dock. */
  readonly dock: string | null;
}

/**
 * Which of Oriel's icon files this run has to show itself. A system takes an app's icon from the package
 * wherever it can, and a run only fills in where it cannot:
 *
 * - **macOS** reads the icon from the app's bundle. An unpackaged Oriel runs in Electron's bundle, so it hands
 *   the Dock its own picture: the tile inside the margin that macOS wants round an icon.
 * - **Windows** reads the icon from the program's file, at every size it asks for, and gives it to the
 *   program's windows. An unpackaged Oriel runs in Electron's program, so its windows are given the .ico file.
 *   A packaged one gives its windows nothing: a picture handed over here would be one size, scaled.
 * - **Linux** keeps no icon in a program's file: a window shows the one it is given, packaged or not.
 */
export function appIcons(platform: OrielPlatform, packaged: boolean): AppIcons {
  switch (platform) {
    case 'mac':
      return { window: null, dock: packaged ? null : 'oriel-mac.png' };
    case 'windows':
      return { window: packaged ? null : 'oriel.ico', dock: null };
    case 'linux':
      return { window: 'oriel.png', dock: null };
  }
}
