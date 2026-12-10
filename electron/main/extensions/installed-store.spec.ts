import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readExtensionFolder } from './folder-read';
import type { CheckedFiles, InstalledStore, ManifestJudge, PinnedFile } from './folder-types';
import { createInstalledStore, readPins } from './installed-store';
import { type ExtensionManifest, FILE_NAME, MANIFEST_LIMITS } from './manifest';

const posix = process.platform !== 'win32';
const KIB = 1024;

/** Stands in for `readManifest(value, 'folder')`: takes any object with an id and flat names. */
const judge: ManifestJudge = (value) => {
  if (typeof value !== 'object' || value === null) {
    return { ok: false, field: 'manifest' };
  }
  const { id, files } = value as { id?: unknown; files?: unknown };
  if (
    typeof id !== 'string' ||
    !Array.isArray(files) ||
    files.length === 0 ||
    !files.every((name) => typeof name === 'string' && FILE_NAME.test(name))
  ) {
    return { ok: false, field: 'files' };
  }
  const names = files as string[];
  const manifest: ExtensionManifest = {
    oriel: 1,
    id,
    name: 'Notes',
    version: '1.0.0',
    author: 'Someone',
    description: '',
    permissions: [],
    background: names[0] ?? '',
    files: names,
    action: null,
    commands: [],
  };
  return { ok: true, manifest };
};

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const decode = (bytes: Uint8Array | undefined): string => new TextDecoder().decode(bytes);
const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const pinOf = (name: string, bytes: Uint8Array): PinnedFile => ({
  name,
  size: bytes.length,
  sha256: sha(bytes),
});

/** Checked files of `id` with these scripts, pinned as `readExtensionFolder` pins them. */
function checkedOf(id: string, scripts: Readonly<Record<string, string>>): CheckedFiles {
  const names = Object.keys(scripts);
  const manifestBytes = encode(JSON.stringify({ oriel: 1, id, files: names }));
  const files = new Map<string, Uint8Array>([['manifest.json', manifestBytes]]);
  for (const name of names) {
    files.set(name, encode(scripts[name] ?? ''));
  }
  const read = judge(JSON.parse(decode(manifestBytes)));
  if (!read.ok) {
    throw new Error('The test judge refused a test manifest.');
  }
  return {
    manifest: read.manifest,
    files,
    pins: [...files].map(([name, bytes]) => pinOf(name, bytes)),
  };
}

let root: string;
let folder: string;
let store: InstalledStore;

const copy = (id: string): string => path.join(folder, id);
/** What a folder holds, without Finder's own file. */
const namesIn = (where: string): string[] =>
  readdirSync(where)
    .filter((name) => name !== '.DS_Store')
    .sort();
const contentOf = (where: string): Record<string, string> =>
  Object.fromEntries(
    namesIn(where).map((name) => [name, readFileSync(path.join(where, name), 'utf8')]),
  );

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'oriel-installed-store-'));
  folder = path.join(root, 'oriel', 'extensions');
  store = createInstalledStore({ folder, judge });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
});

describe('createInstalledStore', () => {
  it('wants an absolute folder', () => {
    expect(() => createInstalledStore({ folder: 'oriel/extensions', judge })).toThrow();
  });
});

describe('add', () => {
  it('writes the copy with exactly the checked names and bytes, for its owner alone', async () => {
    const checked = checkedOf('notes', { 'background.js': 'export {};\n', 'panel.js': 'p();\n' });

    expect(await store.add(checked)).toBe('added');

    expect(namesIn(folder)).toEqual(['notes']);
    expect(namesIn(copy('notes'))).toEqual(['background.js', 'manifest.json', 'panel.js']);
    for (const [name, bytes] of checked.files) {
      expect(new Uint8Array(readFileSync(path.join(copy('notes'), name)))).toEqual(bytes);
    }
    if (posix) {
      expect(statSync(folder).mode & 0o777).toBe(0o700);
      expect(statSync(copy('notes')).mode & 0o777).toBe(0o700);
      for (const name of namesIn(copy('notes'))) {
        expect(statSync(path.join(copy('notes'), name)).mode & 0o777).toBe(0o600);
      }
    }
  });

  it('writes the checked bytes, never what the person’s folder holds by then', async () => {
    const picked = path.join(root, 'picked');
    mkdirSync(picked);
    writeFileSync(
      path.join(picked, 'manifest.json'),
      JSON.stringify({ oriel: 1, id: 'notes', files: ['background.js'] }),
    );
    writeFileSync(path.join(picked, 'background.js'), 'export const first = 1;\n');
    const read = await readExtensionFolder(picked, judge);
    if (!read.ok) {
      throw new Error('The test folder was refused.');
    }
    writeFileSync(path.join(picked, 'background.js'), 'export const later = 2;\n');

    expect(await store.add(read.checked)).toBe('added');

    expect(readFileSync(path.join(copy('notes'), 'background.js'), 'utf8')).toBe(
      'export const first = 1;\n',
    );
  });

  it('replaces a copy whole, and says so', async () => {
    await store.add(checkedOf('notes', { 'a.js': 'a1();\n', 'b.js': 'b1();\n' }));

    expect(await store.add(checkedOf('notes', { 'a.js': 'a2();\n', 'c.js': 'c2();\n' }))).toBe(
      'replaced',
    );

    expect(namesIn(folder)).toEqual(['notes']);
    expect(contentOf(copy('notes'))).toEqual({
      'a.js': 'a2();\n',
      'c.js': 'c2();\n',
      'manifest.json': JSON.stringify({ oriel: 1, id: 'notes', files: ['a.js', 'c.js'] }),
    });
  });

  it('takes the place of a link at the copy’s name without following it', async () => {
    const elsewhere = path.join(root, 'elsewhere');
    mkdirSync(elsewhere);
    writeFileSync(path.join(elsewhere, 'keep.txt'), 'keep');
    mkdirSync(folder, { recursive: true });
    symlinkSync(elsewhere, copy('notes'));

    expect(await store.add(checkedOf('notes', { 'a.js': 'a();\n' }))).toBe('added');

    expect(lstatSync(copy('notes')).isDirectory()).toBe(true);
    expect(namesIn(elsewhere)).toEqual(['keep.txt']);
  });

  it('writes nothing through a folder of copies that is a link', async () => {
    const elsewhere = path.join(root, 'elsewhere');
    mkdirSync(elsewhere);
    mkdirSync(path.dirname(folder), { recursive: true });
    symlinkSync(elsewhere, folder);

    await expect(store.add(checkedOf('notes', { 'a.js': 'a();\n' }))).rejects.toThrow();

    expect(namesIn(elsewhere)).toEqual([]);
  });

  it('rejects a failure of the disk without a path in its message', async () => {
    // A file where the folder of copies goes: Node's own error would name the path.
    mkdirSync(path.dirname(folder), { recursive: true });
    writeFileSync(folder, 'not a folder');

    const error: unknown = await store.add(checkedOf('notes', { 'a.js': 'a();\n' })).then(
      () => null,
      (reason: unknown) => reason,
    );

    expect(error).toBeInstanceOf(Error);
    const message = (error as Error).message;
    expect(message).not.toContain(root);
    expect(message).not.toContain('extensions');
    expect(message).not.toMatch(/E[A-Z]{3,}/);
  });

  it('rejects a copy that is not as its pins say, leaving no part and the old copy as it was', async () => {
    await store.add(checkedOf('notes', { 'a.js': 'old();\n' }));
    const before = contentOf(copy('notes'));
    const fresh = checkedOf('notes', { 'a.js': 'new();\n' });
    const wrong: CheckedFiles = {
      ...fresh,
      pins: fresh.pins.map((pin) =>
        pin.name === 'a.js' ? { ...pin, sha256: '0'.repeat(64) } : pin,
      ),
    };

    await expect(store.add(wrong)).rejects.toThrow();

    expect(namesIn(folder)).toEqual(['notes']);
    expect(contentOf(copy('notes'))).toEqual(before);
  });

  it('rejects a failing first copy and leaves nothing of it', async () => {
    const fresh = checkedOf('notes', { 'a.js': 'new();\n' });
    const wrong: CheckedFiles = {
      ...fresh,
      pins: fresh.pins.map((pin) =>
        pin.name === 'a.js' ? { ...pin, sha256: '0'.repeat(64) } : pin,
      ),
    };

    await expect(store.add(wrong)).rejects.toThrow();

    expect(namesIn(folder)).toEqual([]);
  });

  it('rejects files whose names are not the pinned ones, and writes nothing', async () => {
    const fresh = checkedOf('notes', { 'a.js': 'a();\n' });
    const files = new Map(fresh.files);
    files.set('../outside.js', encode('x();\n'));

    await expect(store.add({ ...fresh, files })).rejects.toThrow();

    expect(existsSync(path.join(root, 'oriel', 'outside.js'))).toBe(false);
    expect(existsSync(copy('notes'))).toBe(false);
  });
});

describe('served', () => {
  const scripts = { 'background.js': 'export {};\n', 'panel.js': 'p();\n' };

  it('answers the copy’s bytes and its judged manifest', async () => {
    const checked = checkedOf('notes', scripts);
    await store.add(checked);

    const served = await store.served('notes', checked.pins);

    expect(served?.manifest.id).toBe('notes');
    expect(served?.manifest.files).toEqual(['background.js', 'panel.js']);
    expect([...(served?.files.keys() ?? [])]).toEqual([
      'manifest.json',
      'background.js',
      'panel.js',
    ]);
    for (const [name, bytes] of checked.files) {
      expect(served?.files.get(name)).toEqual(bytes);
    }
    expect(served?.pins).toEqual(checked.pins);
  });

  it('answers null when a byte changed, a file is missing, or a size differs', async () => {
    const checked = checkedOf('notes', scripts);
    await store.add(checked);
    const panel = path.join(copy('notes'), 'panel.js');

    writeFileSync(panel, 'q();\n');
    expect(await store.served('notes', checked.pins)).toBeNull();

    rmSync(panel);
    expect(await store.served('notes', checked.pins)).toBeNull();

    writeFileSync(panel, 'p();\n');
    expect(await store.served('notes', checked.pins)).not.toBeNull();
    const longer = checked.pins.map((pin) =>
      pin.name === 'panel.js' ? { ...pin, size: pin.size + 1 } : pin,
    );
    expect(await store.served('notes', longer)).toBeNull();
  });

  it('answers null for a pinned file that is a link, even to the very bytes', async () => {
    const checked = checkedOf('notes', scripts);
    await store.add(checked);
    const outside = path.join(root, 'outside.js');
    writeFileSync(outside, 'p();\n');
    rmSync(path.join(copy('notes'), 'panel.js'));
    symlinkSync(outside, path.join(copy('notes'), 'panel.js'));

    expect(await store.served('notes', checked.pins)).toBeNull();
  });

  it('answers null for a pinned file with a second name', async () => {
    const checked = checkedOf('notes', scripts);
    await store.add(checked);
    linkSync(path.join(copy('notes'), 'panel.js'), path.join(root, 'second-name.js'));

    expect(await store.served('notes', checked.pins)).toBeNull();
  });

  it('answers null for a copy that is a link', async () => {
    const checked = checkedOf('notes', scripts);
    await store.add(checked);
    renameSync(copy('notes'), path.join(root, 'moved'));
    symlinkSync(path.join(root, 'moved'), copy('notes'));

    expect(await store.served('notes', checked.pins)).toBeNull();
    expect(store.manifestOf('notes', checked.pins)).toBeNull();
  });

  it('answers null when the pins are not pins', async () => {
    const checked = checkedOf('notes', scripts);
    await store.add(checked);
    const [manifestPin] = checked.pins;

    expect(await store.served('notes', [manifestPin as PinnedFile])).toBeNull();
    const shouting = checked.pins.map((pin) => ({ ...pin, sha256: pin.sha256.toUpperCase() }));
    expect(await store.served('notes', shouting)).toBeNull();
    expect(store.manifestOf('notes', shouting)).toBeNull();
  });

  it('answers null when the manifest names other files than the pins', async () => {
    const checked = checkedOf('notes', scripts);
    await store.add(checked);
    const fewer = checked.pins.filter((pin) => pin.name !== 'panel.js');

    expect(await store.served('notes', fewer)).toBeNull();
    expect(store.manifestOf('notes', fewer)).toBeNull();

    const extra = encode('x();\n');
    writeFileSync(path.join(copy('notes'), 'extra.js'), extra);
    const more = [...checked.pins, pinOf('extra.js', extra)];
    expect(await store.served('notes', more)).toBeNull();
    expect(store.manifestOf('notes', more)).toBeNull();
  });

  it('answers null when the manifest’s id is not the one asked for', async () => {
    const checked = checkedOf('notes', scripts);
    await store.add(checked);
    renameSync(copy('notes'), copy('other'));

    expect(await store.served('other', checked.pins)).toBeNull();
    expect(store.manifestOf('other', checked.pins)).toBeNull();
  });

  it('ignores a file of the copy that the pins do not name', async () => {
    const checked = checkedOf('notes', scripts);
    await store.add(checked);
    writeFileSync(path.join(copy('notes'), 'stray.js'), 'stray();\n');
    symlinkSync(path.join(root, 'nowhere'), path.join(copy('notes'), 'dangling.js'));
    if (posix) {
      execFileSync('mkfifo', [path.join(copy('notes'), 'pipe.js')]);
    }

    const served = await store.served('notes', checked.pins);

    expect([...(served?.files.keys() ?? [])]).toEqual([
      'manifest.json',
      'background.js',
      'panel.js',
    ]);
  });

  it('answers null when nothing was added', async () => {
    const checked = checkedOf('notes', scripts);
    expect(await store.served('notes', checked.pins)).toBeNull();
    expect(store.manifestOf('notes', checked.pins)).toBeNull();
  });
});

describe('manifestOf', () => {
  it('answers the manifest of a good copy', async () => {
    const checked = checkedOf('notes', { 'background.js': 'export {};\n' });
    await store.add(checked);

    expect(store.manifestOf('notes', checked.pins)).toEqual(checked.manifest);
  });

  it('answers null for a changed manifest.json', async () => {
    const checked = checkedOf('notes', { 'background.js': 'export {};\n' });
    await store.add(checked);
    const file = path.join(copy('notes'), 'manifest.json');
    const text = readFileSync(file, 'utf8');
    writeFileSync(file, text.replace('notes', 'notez'));

    expect(store.manifestOf('notes', checked.pins)).toBeNull();
  });

  it.runIf(posix)('opens no script', async () => {
    const checked = checkedOf('notes', { 'background.js': 'export {};\n' });
    await store.add(checked);
    rmSync(path.join(copy('notes'), 'background.js'));
    execFileSync('mkfifo', [path.join(copy('notes'), 'background.js')]);

    expect(store.manifestOf('notes', checked.pins)).toEqual(checked.manifest);
  });
});

describe('remove', () => {
  it('deletes the copy', async () => {
    await store.add(checkedOf('notes', { 'a.js': 'a();\n' }));

    expect(await store.remove('notes')).toBe(true);

    expect(namesIn(folder)).toEqual([]);
  });

  it('removes a link at the copy’s name, and nothing it leads to', async () => {
    const elsewhere = path.join(root, 'elsewhere');
    mkdirSync(elsewhere);
    writeFileSync(path.join(elsewhere, 'keep.js'), 'keep();\n');
    mkdirSync(folder, { recursive: true });
    symlinkSync(elsewhere, copy('notes'));

    expect(await store.remove('notes')).toBe(true);

    expect(existsSync(copy('notes'))).toBe(false);
    expect(namesIn(elsewhere)).toEqual(['keep.js']);
  });

  it('follows no link inside a copy', async () => {
    const elsewhere = path.join(root, 'elsewhere');
    mkdirSync(elsewhere);
    writeFileSync(path.join(elsewhere, 'keep.js'), 'keep();\n');
    await store.add(checkedOf('notes', { 'a.js': 'a();\n' }));
    symlinkSync(elsewhere, path.join(copy('notes'), 'inside'));

    expect(await store.remove('notes')).toBe(true);

    expect(namesIn(elsewhere)).toEqual(['keep.js']);
  });

  it('answers true when nothing is there', async () => {
    expect(await store.remove('notes')).toBe(true);
    mkdirSync(folder, { recursive: true });
    expect(await store.remove('notes')).toBe(true);
  });
});

describe('sweep', () => {
  it('removes unlisted copies, parts and set-aside copies, and keeps the rest', async () => {
    await store.add(checkedOf('notes', { 'a.js': 'a();\n' }));
    await store.add(checkedOf('gone', { 'a.js': 'a();\n' }));
    mkdirSync(path.join(folder, 'notes.part-0123abcd'));
    writeFileSync(path.join(folder, 'notes.part-0123abcd', 'a.js'), 'a();\n');
    mkdirSync(path.join(folder, 'notes.old-89abcdef'));
    writeFileSync(path.join(folder, 'README.md'), 'mine');
    writeFileSync(path.join(folder, '.DS_Store'), 'finder');
    writeFileSync(path.join(folder, 'notes.part-xyz'), 'not a part name');

    store.sweep(['notes']);

    expect(readdirSync(folder).sort()).toEqual([
      '.DS_Store',
      'README.md',
      'notes',
      'notes.part-xyz',
    ]);
    expect(namesIn(copy('notes'))).toEqual(['a.js', 'manifest.json']);
  });

  it('follows no link inside what it removes', async () => {
    const elsewhere = path.join(root, 'elsewhere');
    mkdirSync(elsewhere);
    writeFileSync(path.join(elsewhere, 'keep.js'), 'keep();\n');
    await store.add(checkedOf('gone', { 'a.js': 'a();\n' }));
    symlinkSync(elsewhere, path.join(copy('gone'), 'inside'));
    symlinkSync(elsewhere, path.join(folder, 'linked'));

    store.sweep([]);

    expect(namesIn(folder)).toEqual([]);
    expect(namesIn(elsewhere)).toEqual(['keep.js']);
  });

  it('does nothing in a folder of copies that is a link, or that is not there', () => {
    const elsewhere = path.join(root, 'elsewhere');
    mkdirSync(path.join(elsewhere, 'gone'), { recursive: true });
    mkdirSync(path.join(elsewhere, 'gone.part-0123abcd'));

    expect(() => store.sweep([])).not.toThrow();

    mkdirSync(path.dirname(folder), { recursive: true });
    symlinkSync(elsewhere, folder);
    store.sweep([]);

    expect(namesIn(elsewhere)).toEqual(['gone', 'gone.part-0123abcd']);
  });
});

describe('ids', () => {
  const bad = ['../x', 'A', '', 'x', '.', '..', 'notes/../x', 'notes.part-0123abcd'];

  it('never makes a path of an id off EXTENSION_ID', async () => {
    const good = checkedOf('notes', { 'a.js': 'a();\n' });
    await store.add(good);
    for (const id of bad) {
      const checked: CheckedFiles = { ...good, manifest: { ...good.manifest, id } };
      expect(() => store.add(checked), id).toThrow();
      expect(() => store.remove(id), id).toThrow();
      expect(await store.served(id, good.pins), id).toBeNull();
      expect(store.manifestOf(id, good.pins), id).toBeNull();
    }
    expect(namesIn(folder)).toEqual(['notes']);
    expect(namesIn(root)).toEqual(['oriel']);
  });
});

describe('readPins', () => {
  const manifestPin: PinnedFile = { name: 'manifest.json', size: 120, sha256: 'a'.repeat(64) };
  const scriptPin: PinnedFile = { name: 'background.js', size: 40, sha256: 'b'.repeat(64) };
  const good = [manifestPin, scriptPin];

  it('takes good pins', () => {
    expect(readPins(good)).toEqual(good);
    expect(readPins(JSON.parse(JSON.stringify(good)))).toEqual(good);
  });

  it('takes up to 33 pins, and no more', () => {
    const scripts = Array.from({ length: MANIFEST_LIMITS.files }, (_, at) => ({
      ...scriptPin,
      name: `s${at}.js`,
    }));
    expect(readPins([manifestPin, ...scripts])).not.toBeNull();
    expect(readPins([manifestPin, ...scripts, { ...scriptPin, name: 'one-more.js' }])).toBeNull();
  });

  const refusals: readonly (readonly [string, unknown])[] = [
    ['not an array', { 0: manifestPin, 1: scriptPin, length: 2 }],
    ['nothing', undefined],
    ['the manifest alone', [manifestPin]],
    ['an item that is no object', [manifestPin, 'background.js']],
    ['an item that is null', [manifestPin, null]],
    ['an item that is an array', [manifestPin, ['background.js', 40, 'b'.repeat(64)]]],
    ['a key more', [manifestPin, { ...scriptPin, mode: 0o600 }]],
    ['a key fewer', [manifestPin, { name: 'background.js', size: 40 }]],
    ['a symbol key', [manifestPin, { ...scriptPin, [Symbol('x')]: 1 }]],
    [
      'an object of another prototype',
      [manifestPin, Object.assign(Object.create({ inherited: 1 }) as object, scriptPin)],
    ],
    [
      'a getter',
      [
        manifestPin,
        Object.defineProperty({ name: 'background.js', size: 40 }, 'sha256', {
          get: () => 'b'.repeat(64),
          enumerable: true,
        }),
      ],
    ],
    ['a name twice', [manifestPin, scriptPin, scriptPin]],
    ['no manifest.json', [scriptPin, { ...scriptPin, name: 'panel.js' }]],
    ['manifest.json twice', [manifestPin, manifestPin]],
    ['a name with a path', [manifestPin, { ...scriptPin, name: '../background.js' }]],
    ['a name off FILE_NAME', [manifestPin, { ...scriptPin, name: 'Background.js' }]],
    ['a name that is not a script', [manifestPin, { ...scriptPin, name: 'notes.txt' }]],
    ['a name that is no string', [manifestPin, { ...scriptPin, name: 7 }]],
    ['a size of 0', [manifestPin, { ...scriptPin, size: 0 }]],
    ['a size that is no integer', [manifestPin, { ...scriptPin, size: 1.5 }]],
    ['a size that is a string', [manifestPin, { ...scriptPin, size: '40' }]],
    [
      'a script over its limit',
      [manifestPin, { ...scriptPin, size: MANIFEST_LIMITS.fileBytes + 1 }],
    ],
    ['a manifest over its limit', [{ ...manifestPin, size: MANIFEST_LIMITS.bytes + 1 }, scriptPin]],
    [
      'sizes together over the limit',
      [
        manifestPin,
        ...['a', 'b', 'c', 'd', 'e'].map((name) => ({
          ...scriptPin,
          name: `${name}.js`,
          size: 900 * KIB,
        })),
      ],
    ],
    ['a hash in capitals', [manifestPin, { ...scriptPin, sha256: 'B'.repeat(64) }]],
    ['a hash too short', [manifestPin, { ...scriptPin, sha256: 'b'.repeat(63) }]],
    ['a hash that is no string', [manifestPin, { ...scriptPin, sha256: 1 }]],
  ];

  it.each(refusals)('refuses %s', (_, value) => {
    expect(readPins(value)).toBeNull();
  });

  /**
   * Pins of the very copy just added, each list breaking one rule of `readPins` and nothing else: the names, sizes
   * and hashes are the copy's own, so no later check of `served` or `manifestOf` would refuse them, and only
   * `readPins` can. The other rules cannot be broken that way (a wrong size, hash or name, or a count or total past
   * the limits, is refused by the reading or the manifest's own names as well), and are held above, to `readPins`.
   */
  const brokenOnlyForReadPins = (
    pins: readonly PinnedFile[],
  ): readonly (readonly [string, unknown])[] => {
    const [manifest, script] = pins;
    if (manifest === undefined || script === undefined) {
      throw new Error('The test copy has no script.');
    }
    return [
      ['a key more', [manifest, { ...script, mode: 0o600 }]],
      ['a symbol key', [manifest, { ...script, [Symbol('x')]: 1 }]],
      [
        'an object of another prototype',
        [manifest, Object.assign(Object.create({ inherited: 1 }) as object, script)],
      ],
      [
        'a getter',
        [
          manifest,
          Object.defineProperty({ name: script.name, size: script.size }, 'sha256', {
            get: () => script.sha256,
            enumerable: true,
          }),
        ],
      ],
      ['a script named twice', [manifest, script, script]],
      ['manifest.json twice', [manifest, manifest, script]],
    ];
  };

  it('is what refuses pins that are the copy’s own but for one rule, in served and manifestOf', async () => {
    const checked = checkedOf('notes', { 'background.js': 'export {};\n' });
    await store.add(checked);
    // The copy's own pins serve it: what refuses below is the rule broken, nothing else.
    expect(await store.served('notes', checked.pins)).not.toBeNull();
    expect(store.manifestOf('notes', checked.pins)).not.toBeNull();

    for (const [rule, value] of brokenOnlyForReadPins(checked.pins)) {
      expect(readPins(value), rule).toBeNull();
      expect(await store.served('notes', value as readonly PinnedFile[]), rule).toBeNull();
      expect(store.manifestOf('notes', value as readonly PinnedFile[]), rule).toBeNull();
    }
  });
});
