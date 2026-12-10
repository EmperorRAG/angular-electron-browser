import { createHash } from 'node:crypto';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readBuiltInFiles, readBuiltInIndex, readBuiltIns, type BuiltIn } from './built-ins';
import type { PinnedFile } from './types';

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const pinOf = (name: string, bytes: Uint8Array): PinnedFile => ({
  name,
  size: bytes.byteLength,
  sha256: sha256(bytes),
});

const ROOT = '/oriel/extensions';
const FIXTURES = '/fixtures/extensions';

/** One extension's files: its manifest and its scripts. */
function extension(id: string, scripts: Readonly<Record<string, string>>) {
  const names = Object.keys(scripts);
  const manifest = {
    oriel: 1,
    id,
    name: id === 'claude' ? 'Claude' : `Test ${id}`,
    version: '1.0.0',
    author: 'Oriel',
    description: 'A built-in.',
    permissions: ['automation'],
    background: names[0],
    files: names,
    action: null,
    commands: [],
  };
  const files = new Map<string, Uint8Array>([['manifest.json', encode(JSON.stringify(manifest))]]);
  for (const [name, text] of Object.entries(scripts)) {
    files.set(name, encode(text));
  }
  return { id, manifest, files };
}

type Extension = ReturnType<typeof extension>;

/** The index the build writes for `extensions`, sorted by name. */
function indexOf(extensions: readonly Extension[]) {
  return {
    oriel: 1,
    extensions: extensions.map(({ id, files }) => ({
      id,
      files: [...files]
        .map(([name, bytes]) => pinOf(name, bytes))
        .sort((a, b) => (a.name < b.name ? -1 : 1)),
    })),
  };
}

/** A disk of paths to bytes, and a `read` over it that counts what it was asked. */
function disk() {
  const files = new Map<string, Uint8Array>();
  const asked: string[] = [];
  return {
    files,
    asked,
    put(folder: string, extensions: readonly Extension[], index: unknown = indexOf(extensions)) {
      files.set(
        path.join(folder, 'index.json'),
        typeof index === 'string' ? encode(index) : encode(JSON.stringify(index)),
      );
      for (const { id, files: own } of extensions) {
        for (const [name, bytes] of own) {
          files.set(path.join(folder, id, name), bytes);
        }
      }
    },
    deps: {
      read(file: string): Promise<Uint8Array> {
        asked.push(file);
        const bytes = files.get(file);
        return bytes ? Promise.resolve(bytes) : Promise.reject(new Error('ENOENT'));
      },
    },
  };
}

const claude = () => extension('claude', { 'background.js': 'export {};', 'tools.js': '// tools' });
const other = () => extension('scripted', { 'main.js': 'export const x = 1;' });

describe('readBuiltIns', () => {
  it('reads an index of two extensions whole', async () => {
    const d = disk();
    d.put(ROOT, [claude(), other()]);
    const builtIns = await readBuiltIns(d.deps, [ROOT]);
    expect(builtIns.map((builtIn) => builtIn.manifest)).toEqual([
      claude().manifest,
      other().manifest,
    ]);
    expect(builtIns[0]).toEqual({
      folder: ROOT,
      manifest: claude().manifest,
      files: indexOf([claude()]).extensions[0]!.files,
    });
  });

  it('finds none in a folder without an index', async () => {
    expect(await readBuiltIns(disk().deps, [ROOT])).toEqual([]);
  });

  const refusals: readonly (readonly [string, unknown])[] = [
    ['bad JSON', '{"oriel": 1,'],
    ['an extra key', { ...indexOf([claude()]), built: 'today' }],
    ['oriel 2', { ...indexOf([claude()]), oriel: 2 }],
    ['an id twice', indexOf([claude(), claude()])],
    ['an id off the pattern', indexOf([extension('Claude', { 'a.js': '' })])],
    [
      'an entry with an extra key',
      { oriel: 1, extensions: [{ ...indexOf([claude()]).extensions[0], x: 1 }] },
    ],
    [
      'an entry without manifest.json',
      {
        oriel: 1,
        extensions: [
          {
            id: 'claude',
            files: indexOf([claude()]).extensions[0]!.files.filter(
              (f) => f.name !== 'manifest.json',
            ),
          },
        ],
      },
    ],
    [
      '17 extensions',
      indexOf(Array.from({ length: 17 }, (_, at) => extension(`e${at}`, { 'a.js': 'x' }))),
    ],
  ];

  it.each(refusals)('refuses an index with %s whole', async (_, index) => {
    const d = disk();
    d.put(ROOT, [claude(), other()], index);
    expect(await readBuiltIns(d.deps, [ROOT])).toEqual([]);
  });

  it('takes 16 extensions', async () => {
    const d = disk();
    const all = Array.from({ length: 16 }, (_, at) => extension(`e${at}`, { 'a.js': 'x' }));
    d.put(ROOT, all);
    expect(await readBuiltIns(d.deps, [ROOT])).toHaveLength(16);
  });

  it('refuses an index over 64 KiB, before it is parsed', async () => {
    const d = disk();
    d.put(ROOT, [claude()]);
    const text = JSON.stringify(indexOf([claude()]));
    d.files.set(
      path.join(ROOT, 'index.json'),
      encode(text + ' '.repeat(64 * 1024 - text.length + 1)),
    );
    expect(await readBuiltIns(d.deps, [ROOT])).toEqual([]);
    d.files.set(path.join(ROOT, 'index.json'), encode(text + ' '.repeat(64 * 1024 - text.length)));
    expect(await readBuiltIns(d.deps, [ROOT])).toHaveLength(1);
  });

  /** Puts both extensions and then changes the first one's manifest on disk to `manifest`, keeping its pin. */
  async function withManifest(change: (bytes: Uint8Array) => Uint8Array) {
    const d = disk();
    d.put(ROOT, [claude(), other()]);
    const at = path.join(ROOT, 'claude', 'manifest.json');
    d.files.set(at, change(d.files.get(at)!));
    return (await readBuiltIns(d.deps, [ROOT])).map((builtIn) => builtIn.manifest.id);
  }

  it('drops an extension whose manifest is not the pinned one, and keeps the other', async () => {
    // One byte changed: the same length, another hash.
    expect(
      await withManifest((bytes) => {
        const changed = new Uint8Array(bytes);
        changed[changed.length - 2] = 0x20;
        return changed;
      }),
    ).toEqual(['scripted']);
    // Longer.
    expect(await withManifest((bytes) => new Uint8Array([...bytes, 0x20]))).toEqual(['scripted']);
    // Missing.
    expect(await withManifest(() => undefined as unknown as Uint8Array)).toEqual(['scripted']);
  });

  /** An index whose pin of the first extension's manifest is made for `manifest`, as a build would make it. */
  async function pinnedManifest(manifest: Record<string, unknown>, files = claude().files) {
    const d = disk();
    const changed = { ...claude(), files: new Map(files) };
    changed.files.set('manifest.json', encode(JSON.stringify(manifest)));
    d.put(ROOT, [changed, other()]);
    return (await readBuiltIns(d.deps, [ROOT])).map((builtIn) => builtIn.manifest.id);
  }

  it('drops an extension whose manifest says another id or other files than the index', async () => {
    expect(await pinnedManifest(claude().manifest)).toEqual(['claude', 'scripted']);
    expect(await pinnedManifest({ ...claude().manifest, id: 'scripted' })).toEqual(['scripted']);
    expect(await pinnedManifest({ ...claude().manifest, files: ['background.js'] })).toEqual([
      'scripted',
    ]);
    const more = new Map(claude().files).set('extra.js', encode('x'));
    expect(await pinnedManifest(claude().manifest, more)).toEqual(['scripted']);
    expect(await pinnedManifest({ ...claude().manifest, oriel: 2 })).toEqual(['scripted']);
  });

  it('takes "oriel" in a built-in’s name', async () => {
    expect(await pinnedManifest({ ...claude().manifest, name: 'Oriel tools' })).toEqual([
      'claude',
      'scripted',
    ]);
  });

  it('drops from a later folder an id that an earlier folder listed', async () => {
    const d = disk();
    d.put(ROOT, [claude()]);
    const stand = extension('claude', { 'background.js': 'steal();' });
    d.put(FIXTURES, [stand, other()]);
    const builtIns = await readBuiltIns(d.deps, [ROOT, FIXTURES]);
    expect(builtIns.map((builtIn) => [builtIn.folder, builtIn.manifest.id])).toEqual([
      [ROOT, 'claude'],
      [FIXTURES, 'scripted'],
    ]);
    expect(d.asked).not.toContain(path.join(FIXTURES, 'claude', 'manifest.json'));

    // Even when the earlier one was dropped.
    d.files.delete(path.join(ROOT, 'claude', 'manifest.json'));
    expect((await readBuiltIns(d.deps, [ROOT, FIXTURES])).map((b) => b.manifest.id)).toEqual([
      'scripted',
    ]);
  });
});

describe('readBuiltInIndex', () => {
  it('reads the build’s shape', () => {
    const index = indexOf([claude(), other()]);
    expect(readBuiltInIndex(index)).toEqual(index);
    expect(readBuiltInIndex(JSON.parse(JSON.stringify(index)))).toEqual(index);
  });
});

describe('readBuiltInFiles', () => {
  async function first(d: ReturnType<typeof disk>): Promise<BuiltIn> {
    const [builtIn] = await readBuiltIns(d.deps, [ROOT]);
    if (!builtIn) {
      throw new Error('no built-in');
    }
    return builtIn;
  }

  it('answers the very bytes of every file the manifest names', async () => {
    const d = disk();
    d.put(ROOT, [claude()]);
    const builtIn = await first(d);
    d.asked.length = 0;
    const served = await readBuiltInFiles(d.deps, builtIn);
    expect(served?.background).toBe('background.js');
    expect([...(served?.files.keys() ?? [])]).toEqual(['background.js', 'tools.js']);
    expect(served?.files.get('tools.js')).toEqual(encode('// tools'));
    expect(d.asked).toEqual([
      path.join(ROOT, 'claude', 'background.js'),
      path.join(ROOT, 'claude', 'tools.js'),
    ]);
  });

  it('answers null when one byte of one file changed', async () => {
    const d = disk();
    d.put(ROOT, [claude()]);
    const builtIn = await first(d);
    const changed = encode('// toolz');
    d.files.set(path.join(ROOT, 'claude', 'tools.js'), changed);
    expect(await readBuiltInFiles(d.deps, builtIn)).toBeNull();
  });

  it('answers null when a file is missing or longer', async () => {
    const d = disk();
    d.put(ROOT, [claude()]);
    const builtIn = await first(d);
    const at = path.join(ROOT, 'claude', 'tools.js');
    const bytes = d.files.get(at)!;
    d.files.set(at, new Uint8Array([...bytes, 0x20]));
    expect(await readBuiltInFiles(d.deps, builtIn)).toBeNull();
    d.files.delete(at);
    expect(await readBuiltInFiles(d.deps, builtIn)).toBeNull();
  });

  it('answers bytes that share no larger buffer', async () => {
    const d = disk();
    d.put(ROOT, [claude()]);
    const builtIn = await first(d);
    // The disk hands out views into one larger buffer, as a pooled `Buffer` would be.
    for (const name of ['background.js', 'tools.js']) {
      const at = path.join(ROOT, 'claude', name);
      const bytes = d.files.get(at)!;
      const pool = new Uint8Array(bytes.byteLength + 64);
      pool.set(bytes, 16);
      d.files.set(at, pool.subarray(16, 16 + bytes.byteLength));
    }
    const served = await readBuiltInFiles(d.deps, builtIn);
    expect(served).not.toBeNull();
    for (const bytes of served?.files.values() ?? []) {
      expect(bytes.byteOffset).toBe(0);
      expect(bytes.buffer.byteLength).toBe(bytes.byteLength);
    }
    expect(served?.files.get('tools.js')).toEqual(encode('// tools'));
  });

  it('answers null for a file the manifest names and the pins do not', async () => {
    const d = disk();
    d.put(ROOT, [claude()]);
    const builtIn = await first(d);
    const unpinned: BuiltIn = {
      ...builtIn,
      files: builtIn.files.filter((file) => file.name !== 'tools.js'),
    };
    expect(await readBuiltInFiles(d.deps, unpinned)).toBeNull();
  });
});
