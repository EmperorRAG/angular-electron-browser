import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { existingFolder, fileExists, freeBytes, markAsDownloaded } from './files';

const folder = mkdtempSync(path.join(os.tmpdir(), 'oriel-files-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe('fileExists', () => {
  it('finds files and folders, and nothing where nothing is', () => {
    const file = path.join(folder, 'report.txt');
    writeFileSync(file, 'tide tables');
    expect(fileExists(file)).toBe(true);
    expect(fileExists(folder)).toBe(true);
    expect(fileExists(path.join(folder, 'missing.txt'))).toBe(false);
    expect(fileExists(path.join(folder, 'missing', 'deeper.txt'))).toBe(false);
  });

  it('counts a link that points nowhere: a download must not be written through it', () => {
    const link = path.join(folder, 'link.txt');
    symlinkSync(path.join(folder, 'nowhere.txt'), link);
    expect(fileExists(link)).toBe(true);
  });

  it('says yes when the path cannot be looked at', () => {
    expect(fileExists(`${folder}\0x`)).toBe(true);
  });
});

describe('freeBytes', () => {
  it('gives the room left in a folder', () => {
    expect(freeBytes(folder)).toBeGreaterThan(0);
  });

  it('gives nothing for a folder that is not there', () => {
    expect(freeBytes(path.join(folder, 'missing'))).toBeUndefined();
  });
});

describe('existingFolder', () => {
  it('makes a folder that is not there, and the folders above it', () => {
    const wanted = path.join(folder, 'tidied-away', 'Downloads');
    expect(existingFolder(wanted)).toBe(wanted);
    expect(statSync(wanted).isDirectory()).toBe(true);
  });

  it('leaves a folder that is there as it is', () => {
    const kept = path.join(folder, 'kept');
    existingFolder(kept);
    writeFileSync(path.join(kept, 'notes.txt'), 'six each morning');
    expect(existingFolder(kept)).toBe(kept);
    expect(fileExists(path.join(kept, 'notes.txt'))).toBe(true);
  });

  it('gives the folder back when it cannot be made, and does not throw', () => {
    const file = path.join(folder, 'in-the-way');
    writeFileSync(file, 'not a folder');
    const below = path.join(file, 'Downloads');
    expect(existingFolder(below)).toBe(below);
    // What was in the way is still what it was.
    expect(statSync(file).isFile()).toBe(true);
  });
});

describe('markAsDownloaded', () => {
  const onMac = process.platform === 'darwin';
  /** The mark on a file, as macOS's own tool reads it, or `''` when the file has none. */
  function markOn(file: string): string {
    try {
      return execFileSync('/usr/bin/xattr', ['-p', 'com.apple.quarantine', file], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim();
    } catch {
      return '';
    }
  }

  it.runIf(onMac)('marks a file as one a browser downloaded, on macOS', async () => {
    // A server chose the name. Nothing in it is read as anything but a name.
    const file = path.join(folder, '-w tides; $(touch marked) `touch marked` "\'.dmg');
    writeFileSync(file, 'no disk image');
    const before = Math.floor(Date.now() / 1000);
    await markAsDownloaded(file, 'Oriel');
    const [flags = '', when = '', who, which, ...more] = markOn(file).split(';');
    expect(flags).toBe('0081');
    expect(Number.parseInt(when, 16)).toBeGreaterThanOrEqual(before);
    expect(Number.parseInt(when, 16)).toBeLessThanOrEqual(Math.floor(Date.now() / 1000));
    expect(who).toBe('Oriel');
    expect(which).toMatch(/^[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}$/);
    expect(more).toEqual([]);
    expect(fileExists(path.join(folder, 'marked'))).toBe(false);
    expect(fileExists(path.resolve('marked'))).toBe(false);
  });

  it.runIf(onMac)('gives each file a mark of its own', async () => {
    const one = path.join(folder, 'one.zip');
    const other = path.join(folder, 'other.zip');
    writeFileSync(one, '1');
    writeFileSync(other, '2');
    await Promise.all([markAsDownloaded(one, 'Oriel'), markAsDownloaded(other, 'Oriel')]);
    expect(markOn(one).split(';')[3]).not.toBe(markOn(other).split(';')[3]);
  });

  it.runIf(onMac)(
    'settles when the file cannot be marked, and logs why without its name',
    async () => {
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        const missing = path.join(folder, 'secret-plans.dmg');
        await expect(markAsDownloaded(missing, 'Oriel')).resolves.toBeUndefined();
        await expect(markAsDownloaded('secret-plans.dmg', 'Oriel')).resolves.toBeUndefined();
        await expect(markAsDownloaded(`${missing}\0`, 'Oriel')).resolves.toBeUndefined();
        expect(logged).toHaveBeenCalledTimes(3);
        expect(JSON.stringify(logged.mock.calls)).not.toContain('secret-plans');
      } finally {
        logged.mockRestore();
      }
    },
  );

  it('does nothing where the system has no such mark', async () => {
    const file = path.join(folder, 'elsewhere.zip');
    writeFileSync(file, 'tide tables');
    await expect(markAsDownloaded(file, 'Oriel', 'linux')).resolves.toBeUndefined();
    await expect(markAsDownloaded(file, 'Oriel', 'win32')).resolves.toBeUndefined();
    expect(markOn(file)).toBe('');
  });
});
