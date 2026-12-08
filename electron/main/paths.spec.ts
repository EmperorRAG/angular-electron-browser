import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isPackaged } from './paths';

const ELECTRON = path.resolve(__dirname, '..');

/** Every source file of the main process, the preload and the AI host, without the tests. */
function sources(): string[] {
  return readdirSync(ELECTRON, { withFileTypes: true, recursive: true })
    .filter(
      (entry) => entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts'),
    )
    .map((entry) => path.join(entry.parentPath, entry.name));
}

describe('isPackaged', () => {
  const ARCHIVE = '/Applications/Oriel.app/Contents/Resources/app.asar';

  it('takes the word of Electron when it says the app is packaged', () => {
    expect(isPackaged(true, '/work/oriel/dist')).toBe(true);
    expect(isPackaged(true, ARCHIVE)).toBe(true);
  });

  it('is packaged when it runs from an archive, whatever its program is called', () => {
    expect(isPackaged(false, ARCHIVE)).toBe(true);
    expect(isPackaged(false, 'C:\\Program Files\\Oriel\\resources\\app.asar')).toBe(true);
  });

  it('is not packaged when it runs from a folder and Electron says so too', () => {
    expect(isPackaged(false, '/work/oriel/dist')).toBe(false);
    // The archive is what the root ends in: a folder of that name further up does not make a package.
    expect(isPackaged(false, '/work/copy.asar/dist')).toBe(false);
    expect(isPackaged(false, '/work/oriel/dist.asar.unpacked')).toBe(false);
  });

  it('reads this checkout as unpackaged when it is given no root', () => {
    expect(isPackaged(false)).toBe(false);
    expect(isPackaged(true)).toBe(true);
  });

  // Electron's `app.isPackaged` goes by the program's file name, which a copy of the app can change. What a
  // packaged Oriel must not do hangs on this function, so nothing reads Electron's answer past it.
  it('is the only reader of Electron’s own answer', () => {
    const files = sources();
    expect(files.length).toBeGreaterThan(50);
    let handed = 0;
    for (const file of files) {
      // A comment may name it: what counts is code.
      const code = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      const read = code.match(/\.isPackaged\b/g)?.length ?? 0;
      const here = code.match(/\bisPackaged\(app\.isPackaged\)/g)?.length ?? 0;
      expect(read - here, path.relative(ELECTRON, file)).toBe(0);
      handed += here;
    }
    // The search finds what it looks for: the main process does ask.
    expect(handed).toBeGreaterThan(0);
  });
});
