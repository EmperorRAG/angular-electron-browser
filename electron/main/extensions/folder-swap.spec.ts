import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A name that comes to stand for another file between the look (`lstat`) and the open: on Windows, which has no
 * `O_NOFOLLOW`, a link put there in between is followed, and only the file's identity tells (final security review
 * of part C, F5). The look is made to find another file than the open will, as such a swap would; the reader and
 * Oriel's copy must refuse it, on every system.
 */

const swap = vi.hoisted(() => ({ on: false }));

/** The look sees a file of another number while `swap.on`: what a link put at the name in between brings about. */
function shifted<T extends { ino: bigint | number }>(stats: T): T {
  if (!swap.on) {
    return stats;
  }
  const ino = typeof stats.ino === 'bigint' ? stats.ino + 1n : stats.ino + 1;
  return Object.assign(Object.create(Object.getPrototypeOf(stats) as object) as T, stats, { ino });
}

vi.mock('node:fs/promises', async (original) => {
  const actual = await original<typeof import('node:fs/promises')>();
  const lstat = (async (...args: Parameters<typeof actual.lstat>) =>
    shifted(await actual.lstat(...args))) as typeof actual.lstat;
  return { ...actual, default: { ...actual, lstat }, lstat };
});

vi.mock('node:fs', async (original) => {
  const actual = await original<typeof import('node:fs')>();
  const lstatSync = ((...args: Parameters<typeof actual.lstatSync>) => {
    const stats = actual.lstatSync(...args);
    return stats === undefined ? stats : shifted(stats);
  }) as typeof actual.lstatSync;
  return { ...actual, default: { ...actual, lstatSync }, lstatSync };
});

const { openFlat, sameFile } = await import('./folder-read');
const { createInstalledStore } = await import('./installed-store');

let root = '';

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'oriel-swap-'));
  swap.on = false;
});

afterEach(() => {
  swap.on = false;
  rmSync(root, { recursive: true, force: true });
});

describe('a name that stands for another file at the open than at the look', () => {
  it('compares device and number exactly', () => {
    expect(sameFile({ dev: 1n, ino: 2n }, { dev: 1n, ino: 2n })).toBe(true);
    expect(sameFile({ dev: 1n, ino: 2n }, { dev: 1n, ino: 3n })).toBe(false);
    expect(sameFile({ dev: 1n, ino: 2n }, { dev: 4n, ino: 2n })).toBe(false);
    // Numbers past 2^53, as Windows' file indexes are, are not rounded together.
    expect(sameFile({ dev: 1n, ino: 2n ** 60n }, { dev: 1n, ino: 2n ** 60n + 1n })).toBe(false);
  });

  it('is refused by the folder’s reader, and the same file is taken', async () => {
    const file = path.join(root, 'background.js');
    writeFileSync(file, 'export {};');
    const plain = await openFlat(file);
    expect(plain.kind).toBe('open');
    if (plain.kind === 'open') {
      await plain.handle.close();
    }
    swap.on = true;
    expect(await openFlat(file)).toEqual({ kind: 'bad' });
  });

  it('is refused when Oriel’s copy is read against its pins', async () => {
    const manifest = {
      oriel: 1,
      id: 'notes',
      name: 'Notes',
      version: '1.0.0',
      author: 'Someone',
      description: '',
      permissions: [],
      background: 'main.js',
      files: ['main.js'],
      action: null,
      commands: [],
    } as const;
    const store = createInstalledStore({
      folder: path.join(root, 'extensions'),
      judge: () => ({ ok: true, manifest }),
    });
    const files = new Map([
      ['manifest.json', new TextEncoder().encode(JSON.stringify({ id: 'notes' }))],
      ['main.js', new TextEncoder().encode('export {};')],
    ]);
    const pins = [...files].map(([name, bytes]) => ({
      name,
      size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    }));
    await store.add({ manifest, files, pins });
    expect(store.manifestOf('notes', pins)?.id).toBe('notes');
    expect(await store.served('notes', pins)).not.toBeNull();
    swap.on = true;
    expect(store.manifestOf('notes', pins)).toBeNull();
    expect(await store.served('notes', pins)).toBeNull();
  });
});
