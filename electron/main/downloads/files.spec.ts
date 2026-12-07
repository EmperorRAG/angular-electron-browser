import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { fileExists, freeBytes } from './files';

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
