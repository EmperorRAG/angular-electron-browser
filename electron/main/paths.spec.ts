import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isPackaged, licenceFiles, licenceFilesFor, licenceFilesIn } from './paths';

const ELECTRON = path.resolve(__dirname, '..');

/** Every source file of the main process, the preload and the AI host, without the tests. */
function sources(): string[] {
  return readdirSync(ELECTRON, { withFileTypes: true, recursive: true })
    .filter(
      (entry) => entry.isFile() && entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts'),
    )
    .map((entry) => path.join(entry.parentPath, entry.name));
}

describe('licenceFiles', () => {
  // Paths as this system writes them: the function is asked about the Oriel that runs here.
  const at = (...parts: string[]): string => path.join(path.sep, ...parts);

  it('finds all three files in the build’s folder of a checkout', () => {
    expect(licenceFiles(at('work', 'oriel', 'dist'))).toEqual({
      list: at('work', 'oriel', 'dist', 'licences', 'licences.json'),
      pin: at('work', 'oriel', 'dist', 'licences', 'credits.json'),
      document: at('work', 'oriel', 'dist', 'licences', 'credits.html'),
    });
  });

  it('finds the list and the pin inside a package’s archive, and the document beside it', () => {
    const resources = at('Applications', 'Oriel.app', 'Contents', 'Resources');
    expect(licenceFiles(path.join(resources, 'app.asar'))).toEqual({
      list: path.join(resources, 'app.asar', 'licences', 'licences.json'),
      pin: path.join(resources, 'app.asar', 'licences', 'credits.json'),
      document: path.join(resources, 'licences', 'credits.html'),
    });
  });

  it('takes a folder for an archive only by what its own name ends in', () => {
    // As `isPackaged` does: a folder of that name further up does not make a package.
    const root = at('work', 'copy.asar', 'dist');
    expect(licenceFiles(root).document).toBe(path.join(root, 'licences', 'credits.html'));
  });

  it('reads this checkout’s own folder when it is given no root', () => {
    const dist = path.resolve(ELECTRON, 'licences');
    expect(licenceFiles()).toEqual(licenceFilesIn(dist));
  });

  it('names the three files of one folder', () => {
    expect(licenceFilesIn(at('tmp', 'credits'))).toEqual({
      list: at('tmp', 'credits', 'licences.json'),
      pin: at('tmp', 'credits', 'credits.json'),
      document: at('tmp', 'credits', 'credits.html'),
    });
  });
});

describe('licenceFilesFor', () => {
  const at = (...parts: string[]): string => path.join(path.sep, ...parts);
  const DIST = at('work', 'oriel', 'dist');
  const ARCHIVE = at('opt', 'Oriel', 'resources', 'app.asar');
  const NAMED = at('tmp', 'a-test', 'licences');

  it('gives an unpackaged Oriel the files of the folder that is named', () => {
    expect(licenceFilesFor(false, NAMED, DIST)).toEqual(licenceFilesIn(NAMED));
  });

  it('gives an unpackaged Oriel its own files when no folder is named', () => {
    expect(licenceFilesFor(false, undefined, DIST)).toEqual(licenceFiles(DIST));
    expect(licenceFilesFor(false, '', DIST)).toEqual(licenceFiles(DIST));
  });

  it('gives a packaged Oriel its own files, whatever is named', () => {
    expect(licenceFilesFor(true, NAMED, ARCHIVE)).toEqual(licenceFiles(ARCHIVE));
    expect(licenceFilesFor(true, NAMED, ARCHIVE).pin).toBe(
      path.join(ARCHIVE, 'licences', 'credits.json'),
    );
    expect(licenceFilesFor(true, undefined, ARCHIVE)).toEqual(licenceFiles(ARCHIVE));
  });
});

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
