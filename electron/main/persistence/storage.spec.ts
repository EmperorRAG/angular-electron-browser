import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { createFileStorage, openStorage } from './storage';

/** Windows keeps no such permissions. */
const posix = process.platform !== 'win32';
/** Nothing is closed to root, so a folder cannot refuse it. */
const canBeRefused = posix && process.getuid?.() !== 0;
const modeOf = (file: string): number => statSync(file).mode & 0o777;
/** Longer than any test lasts: a write then happens only when `flush` asks for it. */
const NEVER = 60 * 60 * 1000;

describe('storage on disk', () => {
  let root: string;
  let folder: string;
  let errors: MockInstance<typeof console.error>;
  const text = (name: string): string => readFileSync(path.join(folder, name), 'utf8');
  const files = (): string[] => readdirSync(folder).sort();

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'oriel-storage-'));
    folder = path.join(root, 'oriel');
    errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  describe('the name of a document', () => {
    it.each(['settings', 'a', 'session-2', 'x9-'])('may be %j', (name) => {
      expect(() => createFileStorage(folder).file(name)).not.toThrow();
    });

    it.each([
      '',
      'Settings',
      '1st',
      '-a',
      'a_b',
      'a.b',
      'a b',
      'settings.json',
      '.',
      '..',
      '../settings',
      'a/b',
      'a\\b',
      '/etc/passwd',
      'c:settings',
      `settings${String.fromCharCode(10)}`,
      `settings${String.fromCharCode(0)}`,
      `caf${String.fromCharCode(0xe9)}`,
    ])('may not be %j, and no path is built from it', (name) => {
      const storage = createFileStorage(folder);
      expect(() => storage.file(name)).toThrow('cannot name a document');
      expect(existsSync(folder)).toBe(false);
    });
  });

  it('gives the same document for the same name', () => {
    const storage = createFileStorage(folder);
    expect(storage.file('settings')).toBe(storage.file('settings'));
    expect(storage.file('settings')).not.toBe(storage.file('bookmarks'));
    expect(storage.folder).toBe(folder);
  });

  it('reads nothing where nothing was written, and makes no folder for it', async () => {
    const storage = createFileStorage(folder);
    expect(storage.file('settings').read()).toBeUndefined();
    await expect(storage.flush()).resolves.toBeUndefined();
    expect(existsSync(folder)).toBe(false);
    expect(errors).not.toHaveBeenCalled();
  });

  it('reads the file once, then answers from memory', () => {
    mkdirSync(folder);
    writeFileSync(path.join(folder, 'settings.json'), '{"theme":"dark"}');
    const settings = createFileStorage(folder).file('settings');
    expect(settings.read()).toEqual({ theme: 'dark' });

    writeFileSync(path.join(folder, 'settings.json'), '{"theme":"light"}');
    expect(settings.read()).toEqual({ theme: 'dark' });
    expect(settings.read()).toBe(settings.read());
  });

  it('answers with what was written before it is on disk, and never reads over it', async () => {
    mkdirSync(folder);
    writeFileSync(path.join(folder, 'settings.json'), '{"theme":"dark"}');
    const storage = createFileStorage(folder, { delayMs: NEVER });
    const settings = storage.file('settings');
    const value = { theme: 'light' };
    settings.write(value);
    expect(settings.read()).toBe(value);
    expect(text('settings.json')).toBe('{"theme":"dark"}');

    await storage.flush();
    expect(text('settings.json')).toBe('{"theme":"light"}');
    // The file it replaced was never read, so it is not known to be worth keeping.
    expect(files()).toEqual(['settings.json']);
  });

  it('writes soon after a change, without being asked', async () => {
    const storage = createFileStorage(folder, { delayMs: 10 });
    storage.file('settings').write({ theme: 'dark' });
    expect(existsSync(folder)).toBe(false);
    await vi.waitFor(() => expect(text('settings.json')).toBe('{"theme":"dark"}'));
  });

  it('writes once for many changes in a row, and the last one wins', async () => {
    const storage = createFileStorage(folder, { delayMs: 20 });
    const bookmarks = storage.file('bookmarks');
    for (let count = 1; count <= 200; count++) {
      bookmarks.write({ count });
    }
    await storage.flush();
    expect(text('bookmarks.json')).toBe('{"count":200}');
    // A second write would have kept the first as the backup.
    expect(files()).toEqual(['bookmarks.json']);

    // The timer the first change started has nothing left to write.
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(files()).toEqual(['bookmarks.json']);
  });

  it('keeps the version before the newest as the backup', async () => {
    const storage = createFileStorage(folder, { delayMs: NEVER });
    const settings = storage.file('settings');
    for (const n of [1, 2, 3]) {
      settings.write({ n });
      await storage.flush();
    }
    expect(text('settings.json')).toBe('{"n":3}');
    expect(text('settings.json.bak')).toBe('{"n":2}');
    expect(files()).toEqual(['settings.json', 'settings.json.bak']);
  });

  it('flush waits for a write on its way, then writes what came after it', async () => {
    const storage = createFileStorage(folder, { delayMs: NEVER });
    const settings = storage.file('settings');
    settings.write({ n: 1 });
    const first = storage.flush();
    // One turn of the event loop: the first write has started and has taken its value.
    await new Promise((resolve) => setImmediate(resolve));
    settings.write({ n: 2 });
    await storage.flush();
    await first;
    expect(text('settings.json')).toBe('{"n":2}');
    expect(text('settings.json.bak')).toBe('{"n":1}');
    expect(files()).toEqual(['settings.json', 'settings.json.bak']);
  });

  it('reads after a restart what was flushed before it', async () => {
    const bookmarks = [{ title: 'Tide tables', url: 'https://tides.example/' }];
    const before = createFileStorage(folder, { delayMs: NEVER });
    before.file('settings').write({ theme: 'dark', zoom: 1.25 });
    before.file('bookmarks').write(bookmarks);
    await before.flush();

    const after = createFileStorage(folder);
    expect(after.file('settings').read()).toEqual({ theme: 'dark', zoom: 1.25 });
    expect(after.file('bookmarks').read()).toEqual(bookmarks);
    expect(after.file('session').read()).toBeUndefined();
    expect(errors).not.toHaveBeenCalled();
  });

  it('starts without a damaged file, sets it aside and says so once', async () => {
    mkdirSync(folder);
    writeFileSync(path.join(folder, 'settings.json'), '{"theme":"da');
    const storage = createFileStorage(folder, { delayMs: NEVER });
    const settings = storage.file('settings');
    expect(settings.read()).toBeUndefined();
    expect(settings.read()).toBeUndefined();
    expect(text('settings.json.corrupt')).toBe('{"theme":"da');
    expect(errors).toHaveBeenCalledTimes(1);
    expect(errors.mock.calls[0]?.[0]).toBe(
      'Oriel: settings.json could not be read and was set aside as settings.json.corrupt. ' +
        'There is no usable version before it, so the browser starts without.',
    );

    settings.write({ theme: 'light' });
    await storage.flush();
    expect(text('settings.json')).toBe('{"theme":"light"}');
    expect(files()).toEqual(['settings.json', 'settings.json.corrupt']);
  });

  it('uses the backup of a damaged file, and keeps it until a good file can take its place', async () => {
    mkdirSync(folder);
    writeFileSync(path.join(folder, 'settings.json'), 'not a document');
    writeFileSync(path.join(folder, 'settings.json.bak'), '{"theme":"dark"}');
    const storage = createFileStorage(folder, { delayMs: NEVER });
    const settings = storage.file('settings');
    expect(settings.read()).toEqual({ theme: 'dark' });
    expect(errors).toHaveBeenCalledTimes(1);

    settings.write({ theme: 'light' });
    await storage.flush();
    expect(text('settings.json')).toBe('{"theme":"light"}');
    expect(text('settings.json.bak')).toBe('{"theme":"dark"}');

    settings.write({ theme: 'sepia' });
    await storage.flush();
    expect(text('settings.json.bak')).toBe('{"theme":"light"}');
    expect(text('settings.json.corrupt')).toBe('not a document');
  });

  it('ignores what a write interrupted before its rename left behind, and clears it at the next write', async () => {
    mkdirSync(folder);
    writeFileSync(path.join(folder, 'settings.json'), '{"theme":"dark"}');
    writeFileSync(path.join(folder, 'settings.json.tmp'), '{"theme":"li');
    const storage = createFileStorage(folder, { delayMs: NEVER });
    const settings = storage.file('settings');
    expect(settings.read()).toEqual({ theme: 'dark' });
    expect(errors).not.toHaveBeenCalled();

    settings.write({ theme: 'light' });
    await storage.flush();
    expect(text('settings.json')).toBe('{"theme":"light"}');
    expect(text('settings.json.bak')).toBe('{"theme":"dark"}');
    expect(files()).toEqual(['settings.json', 'settings.json.bak']);
  });

  it('reads the version before when a write was interrupted between its two renames', () => {
    mkdirSync(folder);
    writeFileSync(path.join(folder, 'settings.json.bak'), '{"theme":"dark"}');
    writeFileSync(path.join(folder, 'settings.json.tmp'), '{"theme":"light"}');
    expect(createFileStorage(folder).file('settings').read()).toEqual({ theme: 'dark' });
  });

  it('makes a folder that is missing, however deep, when it first writes', async () => {
    const deep = path.join(root, 'not', 'there', 'yet');
    const storage = createFileStorage(deep, { delayMs: NEVER });
    expect(storage.file('settings').read()).toBeUndefined();
    storage.file('settings').write({ theme: 'dark' });
    await storage.flush();
    expect(readFileSync(path.join(deep, 'settings.json'), 'utf8')).toBe('{"theme":"dark"}');
  });

  it.runIf(posix)('keeps the folder and its files to the person who runs the browser', async () => {
    const storage = createFileStorage(folder, { delayMs: NEVER });
    for (const n of [1, 2]) {
      storage.file('settings').write({ n });
      await storage.flush();
    }
    expect(modeOf(folder)).toBe(0o700);
    expect(modeOf(path.join(folder, 'settings.json'))).toBe(0o600);
    expect(modeOf(path.join(folder, 'settings.json.bak'))).toBe(0o600);
  });

  it('says once that a document could not be saved, and tries again at the next change', async () => {
    // Something that cannot be replaced sits where the document belongs.
    mkdirSync(path.join(folder, 'settings.json'), { recursive: true });
    const storage = createFileStorage(folder, { delayMs: NEVER });
    const settings = storage.file('settings');

    expect(() => settings.write({ n: 1 })).not.toThrow();
    await expect(storage.flush()).rejects.toThrow('Not saved: settings.json.');
    settings.write({ n: 2 });
    await expect(storage.flush()).rejects.toThrow('Not saved: settings.json.');
    await expect(storage.flush()).rejects.toThrow('Not saved: settings.json.');
    expect(errors).toHaveBeenCalledTimes(1);
    expect(errors.mock.calls[0]?.[0]).toBe(
      'Oriel: settings.json could not be saved. It is tried again at the next change.',
    );
    // What was written is still what is read, and no half-written copy lies about.
    expect(settings.read()).toEqual({ n: 2 });
    expect(files()).toEqual(['settings.json']);

    rmSync(path.join(folder, 'settings.json'), { recursive: true });
    settings.write({ n: 3 });
    await storage.flush();
    expect(text('settings.json')).toBe('{"n":3}');
    expect(errors).toHaveBeenCalledTimes(1);
  });

  it('saves the other documents when one cannot be saved, and names the one that was not', async () => {
    mkdirSync(path.join(folder, 'bookmarks.json'), { recursive: true });
    const storage = createFileStorage(folder, { delayMs: NEVER });
    storage.file('bookmarks').write([1]);
    storage.file('settings').write({ theme: 'dark' });
    await expect(storage.flush()).rejects.toThrow('Not saved: bookmarks.json.');
    expect(text('settings.json')).toBe('{"theme":"dark"}');
  });

  it.each<[string, () => unknown]>([
    ['a number JSON has no way to write', () => 10n],
    ['a function', () => () => undefined],
    [
      'something that holds itself',
      () => {
        const ring: { self?: unknown } = {};
        ring.self = ring;
        return ring;
      },
    ],
  ])('counts %s as a write that failed, and leaves the file as it was', async (_what, make) => {
    const storage = createFileStorage(folder, { delayMs: NEVER });
    const settings = storage.file('settings');
    settings.write({ theme: 'dark' });
    await storage.flush();

    expect(() => settings.write(make())).not.toThrow();
    await expect(storage.flush()).rejects.toThrow('Not saved: settings.json.');
    expect(errors).toHaveBeenCalledTimes(1);
    expect(text('settings.json')).toBe('{"theme":"dark"}');
    expect(files()).toEqual(['settings.json']);
  });

  it('deletes a document that is written as nothing, so that a restart reads nothing', async () => {
    const storage = createFileStorage(folder, { delayMs: NEVER });
    const session = storage.file('session');
    for (const windows of [1, 2]) {
      session.write({ windows });
      await storage.flush();
    }
    expect(files()).toEqual(['session.json', 'session.json.bak']);

    session.write(undefined);
    expect(session.read()).toBeUndefined();
    await storage.flush();
    expect(files()).toEqual([]);
    expect(createFileStorage(folder).file('session').read()).toBeUndefined();

    session.write({ windows: 3 });
    await storage.flush();
    expect(files()).toEqual(['session.json']);
  });

  describe('remove', () => {
    const ofA = (): string[] => files().filter((name) => name.startsWith('ext-a.'));
    const lay = (name: string, content: string): void => {
      mkdirSync(folder, { recursive: true });
      writeFileSync(path.join(folder, name), content);
    };

    it('deletes the document, its backup, its temporary file and its damaged copy, and no other', async () => {
      const storage = createFileStorage(folder, { delayMs: NEVER });
      const a = storage.file('ext-a');
      for (const n of [1, 2]) {
        a.write({ n });
        await storage.flush();
      }
      storage.file('ext-b').write({ b: true });
      await storage.flush();
      lay('ext-a.json.tmp', '{"n":');
      lay('ext-a.json.corrupt', 'not a document');
      expect(ofA()).toEqual([
        'ext-a.json',
        'ext-a.json.bak',
        'ext-a.json.corrupt',
        'ext-a.json.tmp',
      ]);

      await expect(storage.remove('ext-a')).resolves.toBeUndefined();

      expect(files()).toEqual(['ext-b.json']);
      expect(text('ext-b.json')).toBe('{"b":true}');
      expect(a.read()).toBeUndefined();
      expect(storage.file('ext-a').read()).toBeUndefined();
      expect(createFileStorage(folder).file('ext-a').read()).toBeUndefined();
      expect(errors).not.toHaveBeenCalled();
    });

    it('lets no write queued just before it bring the document back', async () => {
      const storage = createFileStorage(folder, { delayMs: 20 });
      const a = storage.file('ext-a');
      a.write({ n: 1 });
      await storage.flush();
      a.write({ n: 2 });

      await storage.remove('ext-a');
      expect(files()).toEqual([]);

      // Longer than the delay the queued write waited for.
      await new Promise((resolve) => setTimeout(resolve, 80));
      expect(files()).toEqual([]);
      expect(a.read()).toBeUndefined();
      expect(createFileStorage(folder).file('ext-a').read()).toBeUndefined();
    });

    it('waits for a write already on its way, then deletes what it wrote', async () => {
      const storage = createFileStorage(folder, { delayMs: NEVER });
      const a = storage.file('ext-a');
      a.write({ n: 1 });
      const writing = storage.flush();
      // One turn of the event loop: the write has started and has taken its value.
      await new Promise((resolve) => setImmediate(resolve));

      await storage.remove('ext-a');
      await writing;
      expect(files()).toEqual([]);
    });

    it('answers undefined from memory afterwards, without reading the disk', async () => {
      const storage = createFileStorage(folder, { delayMs: NEVER });
      const a = storage.file('ext-a');
      a.write({ n: 1 });
      await storage.remove('ext-a');
      // A file laid there by something else afterwards is not read: the document knows it holds nothing.
      lay('ext-a.json', '{"n":9}');
      expect(a.read()).toBeUndefined();
    });

    it('deletes the files of a document that was never opened', async () => {
      lay('ext-a.json', '{"n":3}');
      lay('ext-a.json.bak', '{"n":2}');
      lay('ext-a.json.tmp', '{"n":');
      lay('ext-a.json.corrupt', 'not a document');
      lay('ext-ab.json', '{"other":true}');
      const storage = createFileStorage(folder, { delayMs: NEVER });

      await storage.remove('ext-a');

      expect(files()).toEqual(['ext-ab.json']);
      expect(storage.file('ext-a').read()).toBeUndefined();
      expect(storage.file('ext-ab').read()).toEqual({ other: true });
      expect(errors).not.toHaveBeenCalled();
    });

    it('answers for a document that has no file, and makes no folder for it', async () => {
      const storage = createFileStorage(folder, { delayMs: NEVER });
      await expect(storage.remove('ext-a')).resolves.toBeUndefined();
      expect(existsSync(folder)).toBe(false);
      expect(storage.file('ext-a').read()).toBeUndefined();
    });

    it.each(['', 'Ext-a', '../ext-a', 'ext-a.json', 'ext_a', 'a/b'])(
      'refuses the name %j and deletes nothing',
      async (name) => {
        lay('ext-a.json', '{"n":1}');
        const storage = createFileStorage(folder, { delayMs: NEVER });
        // At once, as `file` throws, and not as a promise that rejects.
        expect(() => storage.remove(name)).toThrow('cannot name a document');
        expect(files()).toEqual(['ext-a.json']);
      },
    );

    it("deletes a folder that sits under one of the document's names, with what it holds", async () => {
      lay('ext-a.json', '{"n":1}');
      mkdirSync(path.join(folder, 'ext-a.json.corrupt', 'inside'), { recursive: true });
      writeFileSync(path.join(folder, 'ext-a.json.corrupt', 'inside', 'file'), 'x');
      mkdirSync(path.join(folder, 'ext-a.json.tmp'));
      lay('ext-b.json', '{"b":true}');

      await createFileStorage(folder, { delayMs: NEVER }).remove('ext-a');

      expect(files()).toEqual(['ext-b.json']);
      expect(errors).not.toHaveBeenCalled();
    });

    it.runIf(posix)('removes a link as a link, never what it points to', async () => {
      const elsewhere = path.join(root, 'elsewhere.json');
      writeFileSync(elsewhere, '{"kept":true}');
      mkdirSync(folder, { recursive: true });
      symlinkSync(elsewhere, path.join(folder, 'ext-a.json'));
      symlinkSync(elsewhere, path.join(folder, 'ext-a.json.bak'));

      await createFileStorage(folder, { delayMs: NEVER }).remove('ext-a');

      expect(files()).toEqual([]);
      expect(readFileSync(elsewhere, 'utf8')).toBe('{"kept":true}');
    });

    it.runIf(posix)(
      'removes a link to a folder as a link, and leaves what the folder holds',
      async () => {
        const elsewhere = path.join(root, 'elsewhere');
        mkdirSync(elsewhere);
        writeFileSync(path.join(elsewhere, 'kept.json'), '{"kept":true}');
        mkdirSync(folder, { recursive: true });
        symlinkSync(elsewhere, path.join(folder, 'ext-a.json.corrupt'));

        await createFileStorage(folder, { delayMs: NEVER }).remove('ext-a');

        expect(files()).toEqual([]);
        expect(readFileSync(path.join(elsewhere, 'kept.json'), 'utf8')).toBe('{"kept":true}');
      },
    );
  });

  describe('openStorage', () => {
    it('makes the folder, for its owner only, and keeps documents in it', async () => {
      const storage = openStorage(folder);
      expect(storage.folder).toBe(folder);
      expect(statSync(folder).isDirectory()).toBe(true);
      if (posix) {
        expect(modeOf(folder)).toBe(0o700);
      }

      storage.file('settings').write({ theme: 'dark' });
      await storage.flush();
      expect(openStorage(folder).file('settings').read()).toEqual({ theme: 'dark' });
      expect(errors).not.toHaveBeenCalled();
    });

    it.runIf(posix)('closes a folder that was found open to others', () => {
      mkdirSync(folder, { mode: 0o755 });
      chmodSync(folder, 0o755);
      expect(openStorage(folder).folder).toBe(folder);
      expect(modeOf(folder)).toBe(0o700);
      expect(errors).not.toHaveBeenCalled();
    });

    it('keeps everything in memory, and says so once, when the folder cannot be made', async () => {
      writeFileSync(path.join(root, 'in-the-way'), '');
      const storage = openStorage(path.join(root, 'in-the-way', 'oriel'));
      expect(storage.folder).toBeNull();
      expect(errors).toHaveBeenCalledTimes(1);
      expect(errors.mock.calls[0]?.[0]).toContain('will last until the browser quits');

      storage.file('settings').write({ theme: 'dark' });
      expect(storage.file('settings').read()).toEqual({ theme: 'dark' });
      await expect(storage.flush()).resolves.toBeUndefined();
    });

    it.runIf(canBeRefused)(
      'keeps everything in memory when the folder cannot be written to',
      () => {
        mkdirSync(folder, { mode: 0o500 });
        try {
          expect(openStorage(folder).folder).toBeNull();
          expect(errors).toHaveBeenCalledTimes(1);
        } finally {
          chmodSync(folder, 0o700);
        }
      },
    );
  });
});
