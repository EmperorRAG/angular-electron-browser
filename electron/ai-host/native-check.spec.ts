import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  MAX_NATIVE_DEPTH,
  MAX_NATIVE_FILES,
  NATIVE_FOLDER,
  NATIVE_LIST,
  readNativeList,
  verifyNative,
} from './native-check';

const HASH = 'a'.repeat(64);
const ADDON = `${NATIVE_FOLDER}/mac-arm64-metal/bins/mac-arm64-metal/llama-addon.node`;
const LIBRARY = `${NATIVE_FOLDER}/mac-arm64-metal/bins/mac-arm64-metal/libllama.dylib`;

const listed = (files: Readonly<Record<string, unknown>>): string => JSON.stringify({ files });
const sha256 = (bytes: string): string => createHash('sha256').update(bytes).digest('hex');

describe('the list of native files', () => {
  it('reads the files and their hashes', () => {
    const list = readNativeList(listed({ [ADDON]: HASH, [LIBRARY]: 'b'.repeat(64) }));
    expect([...(list ?? [])]).toEqual([
      [ADDON, HASH],
      [LIBRARY, 'b'.repeat(64)],
    ]);
  });

  it('is no list unless it is exactly one', () => {
    for (const text of [
      '',
      'not JSON',
      'null',
      '[]',
      '"files"',
      '{}',
      '{"files":null}',
      '{"files":[]}',
      '{"files":"all"}',
      // Nothing to check is nothing checked.
      listed({}),
    ]) {
      expect(readNativeList(text), text).toBeNull();
    }
  });

  it('takes no file outside the engine’s folder, and no path that climbs or wanders', () => {
    for (const file of [
      'llama-addon.node',
      'node_modules/node-llama-cpp/dist/index.js',
      `${NATIVE_FOLDER}`,
      `${NATIVE_FOLDER}/`,
      `/${ADDON}`,
      `${NATIVE_FOLDER}/../electron/main.js`,
      `${NATIVE_FOLDER}/mac/./llama-addon.node`,
      `${NATIVE_FOLDER}/mac//llama-addon.node`,
      `${NATIVE_FOLDER}/mac/llama-addon.node/`,
      `${NATIVE_FOLDER}/mac\\llama-addon.node`,
      `${NATIVE_FOLDER}\\mac\\llama-addon.node`,
    ]) {
      expect(readNativeList(listed({ [file]: HASH })), file).toBeNull();
    }
  });

  it('takes a hash only as 64 small hex digits', () => {
    for (const hash of [
      '',
      'a'.repeat(63),
      'a'.repeat(65),
      'A'.repeat(64),
      'g'.repeat(64),
      ` ${'a'.repeat(63)}`,
      1,
      null,
      [HASH],
      { sha256: HASH },
    ]) {
      expect(readNativeList(listed({ [ADDON]: hash })), JSON.stringify(hash)).toBeNull();
    }
  });

  it('takes no more files than an engine has', () => {
    const files = (count: number): Record<string, string> =>
      Object.fromEntries(
        Array.from({ length: count }, (_, at) => [`${NATIVE_FOLDER}/mac/bins/${at}.so`, HASH]),
      );
    expect(readNativeList(listed(files(MAX_NATIVE_FILES)))?.size).toBe(MAX_NATIVE_FILES);
    expect(readNativeList(listed(files(MAX_NATIVE_FILES + 1)))).toBeNull();
  });
});

describe('the check of the native files', () => {
  const folders: string[] = [];

  afterEach(() => {
    for (const folder of folders.splice(0)) {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  /**
   * A packaged app in a temp folder: `files` beside the archive, and inside it a list of `named` (by default
   * the files as they are). Returns what the check is given.
   */
  function packaged(
    files: Readonly<Record<string, string>>,
    named?: Readonly<Record<string, string>> | string,
  ): { list: string; root: string } {
    const folder = mkdtempSync(path.join(tmpdir(), 'oriel-native-'));
    folders.push(folder);
    const root = path.join(folder, 'app.asar.unpacked');
    for (const [file, bytes] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
      writeFileSync(path.join(root, file), bytes);
    }
    const list = path.join(folder, NATIVE_LIST);
    writeFileSync(
      list,
      typeof named === 'string'
        ? named
        : listed(
            named ??
              Object.fromEntries(
                Object.entries(files).map(([file, bytes]) => [file, sha256(bytes)]),
              ),
          ),
    );
    return { list, root };
  }

  const FILES = { [ADDON]: 'the addon', [LIBRARY]: 'the library' };
  const REFUSAL = 'ai-host: the native files are not the ones Oriel was packaged with';

  it('passes files that are the ones on the list', async () => {
    await expect(verifyNative(packaged(FILES))).resolves.toBeUndefined();
  });

  it('refuses a changed file, a missing one and one too many', async () => {
    const hashes = { [ADDON]: sha256('the addon'), [LIBRARY]: sha256('the library') };
    const others: Readonly<Record<string, string>>[] = [
      { ...FILES, [LIBRARY]: 'another library' },
      { [ADDON]: 'the addon' },
      { ...FILES, [`${NATIVE_FOLDER}/mac-arm64-metal/bins/mac-arm64-metal/extra.so`]: 'more' },
      // Its bytes are the library's, its place is not.
      { [ADDON]: 'the addon', [`${NATIVE_FOLDER}/mac-arm64-metal/libllama.dylib`]: 'the library' },
    ];
    for (const files of others) {
      await expect(verifyNative(packaged(files, hashes))).rejects.toThrow(REFUSAL);
    }
  });

  it('refuses when there is no list, no list that can be read, or no folder', async () => {
    const good = packaged(FILES);
    await expect(
      verifyNative({ list: path.join(path.dirname(good.list), 'none.json'), root: good.root }),
    ).rejects.toThrow(REFUSAL);
    await expect(verifyNative(packaged(FILES, 'not JSON'))).rejects.toThrow(REFUSAL);
    await expect(verifyNative(packaged(FILES, listed({})))).rejects.toThrow(REFUSAL);
    await expect(
      verifyNative({ list: good.list, root: path.join(good.root, 'elsewhere') }),
    ).rejects.toThrow(REFUSAL);
  });

  it('says the same whatever is wrong, and names no path', async () => {
    const good = packaged(FILES);
    const said = await verifyNative({ list: `${good.list}.gone`, root: good.root }).then(
      () => '',
      (error: unknown) => String(error),
    );
    expect(said).toBe(`Error: ${REFUSAL}`);
    expect(said).not.toContain(path.dirname(good.list));
  });

  it('refuses folders nested deeper than an engine’s', async () => {
    // A file in the engine's folder itself is one deep.
    const at = (depth: number): string =>
      [
        NATIVE_FOLDER,
        ...Array.from({ length: depth - 1 }, (_, level) => `d${level}`),
        'file.so',
      ].join('/');
    await expect(verifyNative(packaged({ [at(MAX_NATIVE_DEPTH)]: 'deep' }))).resolves.toBe(
      undefined,
    );
    await expect(verifyNative(packaged({ [at(MAX_NATIVE_DEPTH + 1)]: 'deeper' }))).rejects.toThrow(
      REFUSAL,
    );
  });

  // Windows lets only an administrator make a link.
  it.skipIf(process.platform === 'win32')(
    'refuses a link, even one to the very bytes on the list',
    async () => {
      const good = packaged(FILES);
      const elsewhere = path.join(path.dirname(good.list), 'libllama.dylib');
      writeFileSync(elsewhere, 'the library');
      rmSync(path.join(good.root, LIBRARY));
      symlinkSync(elsewhere, path.join(good.root, LIBRARY));
      await expect(verifyNative(good)).rejects.toThrow(REFUSAL);
    },
  );

  it.skipIf(process.platform === 'win32')('refuses a folder that is a link', async () => {
    const good = packaged(FILES);
    const bins = path.join(good.root, path.dirname(ADDON));
    const moved = path.join(path.dirname(good.list), 'bins');
    mkdirSync(moved);
    writeFileSync(path.join(moved, 'llama-addon.node'), 'the addon');
    writeFileSync(path.join(moved, 'libllama.dylib'), 'the library');
    rmSync(bins, { recursive: true });
    symlinkSync(moved, bins);
    await expect(verifyNative(good)).rejects.toThrow(REFUSAL);
  });
});
