import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type DocumentPaths,
  documentPaths,
  readDocument,
  removeDocument,
  writeDocument,
} from './document-file';

/** Windows keeps no such permissions. */
const posix = process.platform !== 'win32';
const modeOf = (file: string): number => statSync(file).mode & 0o777;

describe('a document on disk', () => {
  let root: string;
  let paths: DocumentPaths;
  let reports: string[];
  const report = (message: string): void => void reports.push(message);
  const read = (maxBytes?: number) => readDocument(paths, report, maxBytes);

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'oriel-document-'));
    paths = documentPaths(root, 'settings');
    reports = [];
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it('keeps its files side by side in the folder', () => {
    expect(paths).toEqual({
      folder: root,
      main: path.join(root, 'settings.json'),
      backup: path.join(root, 'settings.json.bak'),
      temporary: path.join(root, 'settings.json.tmp'),
      damaged: path.join(root, 'settings.json.corrupt'),
    });
  });

  describe('writing', () => {
    it('makes the folder and the file, for their owner only, and leaves no temporary file', async () => {
      const inside = documentPaths(path.join(root, 'profile', 'oriel'), 'settings');
      await writeDocument(inside, '{"a":1}', false);
      expect(readFileSync(inside.main, 'utf8')).toBe('{"a":1}');
      expect(readdirSync(inside.folder)).toEqual(['settings.json']);
      if (posix) {
        expect(modeOf(inside.folder)).toBe(0o700);
        expect(modeOf(inside.main)).toBe(0o600);
      }
    });

    it('keeps the version before as the backup when asked to', async () => {
      await writeDocument(paths, '1', false);
      await writeDocument(paths, '2', true);
      expect(readFileSync(paths.main, 'utf8')).toBe('2');
      expect(readFileSync(paths.backup, 'utf8')).toBe('1');
      await writeDocument(paths, '3', true);
      expect(readFileSync(paths.main, 'utf8')).toBe('3');
      expect(readFileSync(paths.backup, 'utf8')).toBe('2');
      if (posix) {
        expect(modeOf(paths.backup)).toBe(0o600);
      }
    });

    it('leaves the backup alone when the file it replaces is not known to be good', async () => {
      writeFileSync(paths.backup, '"good"');
      writeFileSync(paths.main, 'half a docu');
      await writeDocument(paths, '"new"', false);
      expect(readFileSync(paths.main, 'utf8')).toBe('"new"');
      expect(readFileSync(paths.backup, 'utf8')).toBe('"good"');
    });

    it('writes even when there is nothing to keep as the backup', async () => {
      await writeDocument(paths, '"only"', true);
      expect(readFileSync(paths.main, 'utf8')).toBe('"only"');
      expect(existsSync(paths.backup)).toBe(false);
    });

    it('replaces what an interrupted write left behind', async () => {
      writeFileSync(paths.temporary, '{"half":');
      await writeDocument(paths, '{"whole":true}', false);
      expect(readFileSync(paths.main, 'utf8')).toBe('{"whole":true}');
      expect(existsSync(paths.temporary)).toBe(false);
    });

    it.runIf(posix)('never writes through a link put in place of its temporary file', async () => {
      const victim = path.join(root, 'victim.txt');
      writeFileSync(victim, 'untouched');
      symlinkSync(victim, paths.temporary);
      await writeDocument(paths, '"new"', false);
      expect(readFileSync(victim, 'utf8')).toBe('untouched');
      expect(readFileSync(paths.main, 'utf8')).toBe('"new"');
    });

    it('rejects when the document cannot take its name, and leaves what was there', async () => {
      // A folder full of something sits where the document belongs.
      mkdirSync(paths.main);
      writeFileSync(path.join(paths.main, 'inside'), 'x');
      await expect(writeDocument(paths, '"new"', false)).rejects.toThrow();
      expect(readFileSync(path.join(paths.main, 'inside'), 'utf8')).toBe('x');
    });
  });

  describe('reading', () => {
    it('gives nothing, and says nothing, when there is no file', () => {
      expect(read()).toEqual({ value: undefined, fromMain: false });
      expect(reports).toEqual([]);
    });

    it('gives nothing when the folder itself is missing', () => {
      const elsewhere = documentPaths(path.join(root, 'missing'), 'settings');
      expect(readDocument(elsewhere, report)).toEqual({ value: undefined, fromMain: false });
      expect(reports).toEqual([]);
    });

    it('reads what was written', async () => {
      await writeDocument(paths, JSON.stringify({ homepage: 'https://notes.example/' }), false);
      expect(read()).toEqual({ value: { homepage: 'https://notes.example/' }, fromMain: true });
      expect(reports).toEqual([]);
    });

    it('reads a file that starts with a byte order mark', () => {
      writeFileSync(paths.main, `${String.fromCharCode(0xfeff)}{"a":1}`);
      expect(read()).toEqual({ value: { a: 1 }, fromMain: true });
    });

    it.each([
      ['cut short', '{"homepage":"https://notes.exa'],
      ['empty', ''],
      ['not JSON at all', '\u0000\u0001\u0002 not json'],
    ])('sets a file that is %s aside and uses the backup', (_what, damaged) => {
      writeFileSync(paths.main, damaged);
      writeFileSync(paths.backup, '{"from":"backup"}');
      expect(read()).toEqual({ value: { from: 'backup' }, fromMain: false });
      // Set aside, never deleted: the very bytes are still there for a person to look at.
      expect(readFileSync(paths.damaged, 'utf8')).toBe(damaged);
      expect(existsSync(paths.main)).toBe(false);
      expect(reports).toEqual([
        'settings.json could not be read and was set aside as settings.json.corrupt. The version before it is used.',
      ]);
    });

    it('gives nothing when the file is damaged and there is no backup', () => {
      writeFileSync(paths.main, '{{{');
      expect(read()).toEqual({ value: undefined, fromMain: false });
      expect(readFileSync(paths.damaged, 'utf8')).toBe('{{{');
      expect(reports).toHaveLength(1);
      expect(reports[0]).toContain('starts without');
    });

    it('gives nothing when the backup is damaged too, and leaves it where it is', () => {
      writeFileSync(paths.main, '{{{');
      writeFileSync(paths.backup, '}}}');
      expect(read()).toEqual({ value: undefined, fromMain: false });
      expect(readFileSync(paths.backup, 'utf8')).toBe('}}}');
    });

    it('uses the backup when a write was interrupted between its two renames', () => {
      writeFileSync(paths.backup, '{"version":"before"}');
      writeFileSync(paths.temporary, '{"version":"new"}');
      expect(read()).toEqual({ value: { version: 'before' }, fromMain: false });
      expect(reports).toEqual(['settings.json was missing. The version before it is used.']);
    });

    it('never reads the temporary file: a write interrupted before its renames changes nothing', () => {
      writeFileSync(paths.main, '{"version":"before"}');
      writeFileSync(paths.temporary, '{"version":"ne');
      expect(read()).toEqual({ value: { version: 'before' }, fromMain: true });
      writeFileSync(paths.temporary, '{"version":"new"}');
      expect(read()).toEqual({ value: { version: 'before' }, fromMain: true });
    });

    it('sets aside something that is not a file', () => {
      mkdirSync(paths.main);
      expect(read()).toEqual({ value: undefined, fromMain: false });
      expect(statSync(paths.damaged).isDirectory()).toBe(true);
      expect(existsSync(paths.main)).toBe(false);
    });

    it('does not parse a file larger than the limit', () => {
      writeFileSync(paths.main, JSON.stringify({ text: 'x'.repeat(200) }));
      expect(read(100)).toEqual({ value: undefined, fromMain: false });
      expect(existsSync(paths.damaged)).toBe(true);
    });

    it('keeps only the newest damaged file', () => {
      writeFileSync(paths.damaged, 'older');
      writeFileSync(paths.main, 'newer');
      read();
      expect(readFileSync(paths.damaged, 'utf8')).toBe('newer');
    });

    it('still answers when the damaged file cannot be set aside', () => {
      // A folder that is not empty holds the name the damaged file would take.
      mkdirSync(paths.damaged);
      writeFileSync(path.join(paths.damaged, 'kept'), 'x');
      writeFileSync(paths.main, '{{{');
      writeFileSync(paths.backup, '"backup"');
      expect(read()).toEqual({ value: 'backup', fromMain: false });
      expect(reports[0]).toContain('could not be set aside');
    });
  });

  describe('removing', () => {
    it('deletes the document, its backup and its temporary file, and keeps what was set aside', async () => {
      for (const file of [paths.main, paths.backup, paths.temporary, paths.damaged]) {
        writeFileSync(file, '1');
      }
      await removeDocument(paths);
      expect(readdirSync(root)).toEqual(['settings.json.corrupt']);
      expect(read()).toEqual({ value: undefined, fromMain: false });
    });

    it('does nothing when there is nothing, not even the folder', async () => {
      await expect(
        removeDocument(documentPaths(path.join(root, 'missing'), 'settings')),
      ).resolves.toBeUndefined();
    });
  });
});
