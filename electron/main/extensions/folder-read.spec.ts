import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FolderRead, ManifestJudge } from './folder-types';
import { readExtensionFolder } from './folder-read';
import { type ExtensionManifest, FILE_NAME, MANIFEST_LIMITS } from './manifest';

const posix = process.platform !== 'win32';
const KIB = 1024;

/** A manifest the fake judge takes: an id and the scripts' names. */
const manifestOf = (id: string, files: readonly string[]): Record<string, unknown> => ({
  oriel: 1,
  id,
  files,
});

/** Stands in for `readManifest(value, 'folder')`: takes any object with an id and flat names, and records it. */
function acceptingJudge(seen: unknown[]): ManifestJudge {
  return (value) => {
    seen.push(value);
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
}

const refusingJudge: ManifestJudge = () => ({ ok: false, field: 'id' });

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

let root: string;
let folder: string;
let seen: unknown[];
let judge: ManifestJudge;

const at = (name: string): string => path.join(folder, name);
const write = (name: string, content: string | Uint8Array): void => {
  writeFileSync(at(name), content);
};
const writeManifest = (files: readonly string[], id = 'notes'): void => {
  write('manifest.json', JSON.stringify(manifestOf(id, files)));
};
const reasonOf = (read: FolderRead): string => (read.ok ? 'ok' : read.reason);

/** Text of exactly `bytes` bytes. */
const textOf = (bytes: number, letter = 'a'): string => `//${letter.repeat(bytes - 2)}`;

beforeEach(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'oriel-folder-read-'));
  folder = path.join(root, 'picked');
  mkdirSync(folder);
  seen = [];
  judge = acceptingJudge(seen);
});

afterEach(() => {
  try {
    chmodSync(folder, 0o700);
  } catch {
    // Already gone.
  }
  rmSync(root, { recursive: true, force: true, maxRetries: 3 });
});

describe('readExtensionFolder', () => {
  it('reads a good folder: the judged manifest, exactly the named files, and their pins', async () => {
    writeManifest(['background.js', 'panel.js']);
    write('background.js', 'export const a = 1;\n');
    write('panel.js', 'export const b = "ü";\n');

    const read = await readExtensionFolder(folder, judge);

    expect(read.ok).toBe(true);
    if (!read.ok) {
      return;
    }
    expect(seen).toEqual([manifestOf('notes', ['background.js', 'panel.js'])]);
    expect(read.checked.manifest.id).toBe('notes');
    expect(read.checked.manifest.files).toEqual(['background.js', 'panel.js']);
    expect([...read.checked.files.keys()]).toEqual(['manifest.json', 'background.js', 'panel.js']);
    expect(new TextDecoder().decode(read.checked.files.get('panel.js'))).toBe(
      'export const b = "ü";\n',
    );
    expect(read.checked.pins.map((pin) => pin.name)).toEqual([
      'manifest.json',
      'background.js',
      'panel.js',
    ]);
    for (const pin of read.checked.pins) {
      const bytes = read.checked.files.get(pin.name);
      expect(bytes).toBeDefined();
      expect(pin.size).toBe(bytes?.length);
      expect(pin.sha256).toBe(sha(bytes ?? new Uint8Array()));
    }
  });

  it('drops a leading byte-order mark of manifest.json', async () => {
    write('manifest.json', `﻿${JSON.stringify(manifestOf('notes', ['background.js']))}`);
    write('background.js', 'export {};\n');
    expect(reasonOf(await readExtensionFolder(folder, judge))).toBe('ok');
  });

  it('answers no-manifest without manifest.json, for a file, and for a relative path', async () => {
    write('background.js', 'export {};\n');
    expect(reasonOf(await readExtensionFolder(folder, judge))).toBe('no-manifest');
    expect(reasonOf(await readExtensionFolder(at('background.js'), judge))).toBe('no-manifest');
    expect(reasonOf(await readExtensionFolder(path.join(root, 'nothing'), judge))).toBe(
      'no-manifest',
    );
    expect(reasonOf(await readExtensionFolder(path.relative(process.cwd(), folder), judge))).toBe(
      'no-manifest',
    );
    expect(reasonOf(await readExtensionFolder('picked', judge))).toBe('no-manifest');
  });

  it('refuses a manifest.json that is a link or has a second name', async () => {
    const elsewhere = path.join(root, 'elsewhere.json');
    writeFileSync(elsewhere, JSON.stringify(manifestOf('notes', ['background.js'])));
    write('background.js', 'export {};\n');
    symlinkSync(elsewhere, at('manifest.json'));
    expect(reasonOf(await readExtensionFolder(folder, judge))).toBe('files');
    expect(seen).toEqual([]);

    rmSync(at('manifest.json'));
    linkSync(elsewhere, at('manifest.json'));
    expect(reasonOf(await readExtensionFolder(folder, judge))).toBe('files');
    expect(seen).toEqual([]);
  });

  it('refuses a manifest.json that is a folder', async () => {
    mkdirSync(at('manifest.json'));
    expect(reasonOf(await readExtensionFolder(folder, judge))).toBe('files');
  });

  it('holds manifest.json to its limit, and to UTF-8, JSON and the judge', async () => {
    write('background.js', 'export {};\n');

    write('manifest.json', ' '.repeat(MANIFEST_LIMITS.bytes + 1));
    expect(reasonOf(await readExtensionFolder(folder, judge))).toBe('too-large');

    write('manifest.json', '');
    expect(reasonOf(await readExtensionFolder(folder, judge))).toBe('manifest');

    write('manifest.json', new Uint8Array([0x7b, 0xff, 0xfe, 0x7d]));
    expect(reasonOf(await readExtensionFolder(folder, judge))).toBe('manifest');

    write('manifest.json', '{"oriel": 1, "id": ');
    expect(reasonOf(await readExtensionFolder(folder, judge))).toBe('manifest');
    expect(seen).toEqual([]);

    writeManifest(['background.js']);
    expect(reasonOf(await readExtensionFolder(folder, refusingJudge))).toBe('manifest');
  });

  it('takes a manifest.json of exactly the limit', async () => {
    const json = JSON.stringify(manifestOf('notes', ['background.js']));
    write('manifest.json', json + ' '.repeat(MANIFEST_LIMITS.bytes - json.length));
    write('background.js', 'export {};\n');
    expect(reasonOf(await readExtensionFolder(folder, judge))).toBe('ok');
  });

  it('refuses a named script that is missing', async () => {
    writeManifest(['background.js', 'panel.js']);
    write('background.js', 'export {};\n');
    expect(reasonOf(await readExtensionFolder(folder, judge))).toBe('files');
  });

  it('refuses a named script that is a link, and reads nothing of where it leads', async () => {
    const secret = 'THE-CONTENT-OUTSIDE-THE-FOLDER';
    const outside = path.join(root, 'outside.js');
    writeFileSync(outside, `export const s = '${secret}';\n`);
    writeManifest(['background.js']);
    symlinkSync(outside, at('background.js'));

    const read = await readExtensionFolder(folder, judge);

    expect(reasonOf(read)).toBe('files');
    expect(JSON.stringify(read)).not.toContain(secret);
    expect(JSON.stringify(read)).not.toContain(root);
  });

  it('refuses a named script with a second name', async () => {
    const outside = path.join(root, 'outside.js');
    writeFileSync(outside, 'export {};\n');
    writeManifest(['background.js']);
    linkSync(outside, at('background.js'));
    expect(reasonOf(await readExtensionFolder(folder, judge))).toBe('files');
  });

  it('refuses a folder named as a script', async () => {
    writeManifest(['background.js']);
    mkdirSync(at('background.js'));
    expect(reasonOf(await readExtensionFolder(folder, judge))).toBe('files');
  });

  it('refuses an empty script, and one that is not UTF-8', async () => {
    writeManifest(['background.js']);
    write('background.js', '');
    expect(reasonOf(await readExtensionFolder(folder, judge))).toBe('files');

    write('background.js', new Uint8Array([0x2f, 0x2f, 0xc3, 0x28]));
    expect(reasonOf(await readExtensionFolder(folder, judge))).toBe('files');
  });

  it.skipIf(process.platform === 'win32')(
    'refuses a pipe named as a script without waiting for it',
    async () => {
      writeManifest(['background.js']);
      execFileSync('mkfifo', [at('background.js')]);
      expect(reasonOf(await readExtensionFolder(folder, judge))).toBe('files');
    },
  );

  it('holds a script to its limit', async () => {
    writeManifest(['background.js']);
    write('background.js', textOf(MANIFEST_LIMITS.fileBytes + 1));
    expect(reasonOf(await readExtensionFolder(folder, judge))).toBe('too-large');

    write('background.js', textOf(MANIFEST_LIMITS.fileBytes));
    expect(reasonOf(await readExtensionFolder(folder, judge))).toBe('ok');
  });

  it('holds the files together to their limit', async () => {
    const names = ['a.js', 'b.js', 'c.js', 'd.js', 'e.js'];
    writeManifest(names);
    for (const name of names) {
      write(name, textOf(900 * KIB));
    }
    expect(reasonOf(await readExtensionFolder(folder, judge))).toBe('too-large');

    writeManifest(names.slice(0, 4));
    expect(reasonOf(await readExtensionFolder(folder, judge))).toBe('ok');
  });

  it('opens no file the manifest does not name', async () => {
    writeManifest(['background.js']);
    write('background.js', 'export {};\n');
    write('notes.txt', 'not named');
    symlinkSync(path.join(root, 'nowhere'), at('dangling.js'));
    symlinkSync(root, at('up.js'));
    if (posix) {
      execFileSync('mkfifo', [at('pipe.js')]);
    }
    mkdirSync(at('sub'));

    const read = await readExtensionFolder(folder, judge);

    expect(reasonOf(read)).toBe('ok');
    if (read.ok) {
      expect([...read.checked.files.keys()]).toEqual(['manifest.json', 'background.js']);
    }
  });

  it('keeps the bytes it hashed, whatever the folder holds later', async () => {
    writeManifest(['background.js']);
    write('background.js', 'export const first = 1;\n');

    const read = await readExtensionFolder(folder, judge);
    write('background.js', 'export const second = 2;\n');

    expect(read.ok).toBe(true);
    if (!read.ok) {
      return;
    }
    const kept = read.checked.files.get('background.js') ?? new Uint8Array();
    expect(new TextDecoder().decode(kept)).toBe('export const first = 1;\n');
    expect(read.checked.pins[1]?.sha256).toBe(
      sha(new TextEncoder().encode('export const first = 1;\n')),
    );
  });

  it('never rejects: a folder that cannot be read is a refusal', async () => {
    writeManifest(['background.js']);
    write('background.js', 'export {};\n');
    chmodSync(folder, 0o000);

    const read = await readExtensionFolder(folder, judge);

    // Windows keeps no such mode, and reads the folder.
    if (posix) {
      expect(read.ok).toBe(false);
    }
  });

  it('never rejects when the judge throws', async () => {
    writeManifest(['background.js']);
    write('background.js', 'export {};\n');
    const throwing: ManifestJudge = () => {
      throw new Error('a judge that fails');
    };
    const read = await readExtensionFolder(folder, throwing);
    expect(read.ok).toBe(false);
  });

  it('holds the names the judge passes on to flat script names', async () => {
    writeManifest(['background.js']);
    write('background.js', 'export {};\n');
    writeFileSync(path.join(root, 'outside.js'), 'export {};\n');
    const careless: ManifestJudge = (value) => {
      const read = judge(value);
      return read.ok
        ? { ok: true, manifest: { ...read.manifest, files: ['../outside.js'] } }
        : read;
    };
    expect(reasonOf(await readExtensionFolder(folder, careless))).toBe('manifest');
  });
});

/** The rule-breaker's tries (final review of part C) that the suite had no test for. */
describe('a hostile folder', () => {
  it.skipIf(!posix)(
    'refuses a pipe named as a script at once, never waiting for a writer',
    async () => {
      writeManifest(['background.js']);
      execFileSync('mkfifo', [at('background.js')]);
      expect(reasonOf(await readExtensionFolder(folder, judge))).toBe('files');
    },
  );

  it('holds manifest.json and the scripts together to 4 MiB, to the byte', async () => {
    const names = ['a.js', 'b.js', 'c.js', 'd.js'];
    writeManifest(names);
    const manifestBytes = JSON.stringify(manifestOf('notes', names)).length;
    const rest = MANIFEST_LIMITS.totalBytes - manifestBytes - 3 * MANIFEST_LIMITS.fileBytes;
    for (const name of names.slice(0, 3)) {
      write(name, textOf(MANIFEST_LIMITS.fileBytes));
    }
    write('d.js', textOf(rest));
    expect(reasonOf(await readExtensionFolder(folder, judge))).toBe('ok');
    write('d.js', textOf(rest + 1));
    expect(reasonOf(await readExtensionFolder(folder, judge))).toBe('too-large');
  });
});
