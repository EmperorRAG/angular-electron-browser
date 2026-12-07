import { mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { existingFolder, fileExists, freeBytes } from './files';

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
