import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  ENGINE_BINARY_PIN,
  readEngineBinary,
  SCRIPTED_ENGINE_VARIABLE,
  scriptedEngineAsked,
} from './engine-pin';

const folder = mkdtempSync(path.join(tmpdir(), 'oriel-engine-pin-'));
afterAll(() => {
  rmSync(folder, { recursive: true, force: true });
});

/** A file of `bytes` and the pin it would have. */
function binary(name: string, bytes: Uint8Array) {
  const file = path.join(folder, name);
  writeFileSync(file, bytes);
  return {
    file,
    pin: { sizeBytes: bytes.byteLength, sha256: createHash('sha256').update(bytes).digest('hex') },
  };
}

describe('ENGINE_BINARY_PIN', () => {
  it("is record 4.0's unpacked binary", () => {
    expect(ENGINE_BINARY_PIN).toEqual({
      sizeBytes: 4_960_506,
      sha256: 'f38ef807636a7c994afedaab7ff8ffe0d590d21897f05139f747b80fd7bbe926',
    });
  });
});

describe('scriptedEngineAsked', () => {
  it('only an unpackaged Oriel takes the engine that answers by rule', () => {
    const asked = { [SCRIPTED_ENGINE_VARIABLE]: 'scripted' };
    expect(scriptedEngineAsked(false, asked)).toBe(true);
    expect(scriptedEngineAsked(true, asked)).toBe(false);
    expect(scriptedEngineAsked(false, {})).toBe(false);
    expect(scriptedEngineAsked(false, { [SCRIPTED_ENGINE_VARIABLE]: 'Scripted' })).toBe(false);
    expect(scriptedEngineAsked(false, { [SCRIPTED_ENGINE_VARIABLE]: '1' })).toBe(false);
    expect(SCRIPTED_ENGINE_VARIABLE).toBe('ORIEL_TRANSLATION_ENGINE');
  });
});

describe('readEngineBinary', () => {
  it('answers null for the engine that answers by rule, and reads nothing', async () => {
    await expect(
      readEngineBinary({ scripted: true, file: path.join(folder, 'absent') }),
    ).resolves.toBeNull();
  });

  it('answers the bytes of the pinned file as a plain Uint8Array', async () => {
    const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
    const { file, pin } = binary('good.wasm', bytes);
    const read = await readEngineBinary({ scripted: false, file, pin });
    expect(read).toEqual(bytes);
    expect(read?.constructor).toBe(Uint8Array);
  });

  it('rejects a file of another size or another hash, and one that is not there', async () => {
    const { file, pin } = binary('changed.wasm', new Uint8Array([1, 2, 3, 4]));
    await expect(
      readEngineBinary({ scripted: false, file, pin: { ...pin, sizeBytes: 5 } }),
    ).rejects.toThrow();
    await expect(
      readEngineBinary({ scripted: false, file, pin: { ...pin, sha256: '0'.repeat(64) } }),
    ).rejects.toThrow();
    await expect(
      readEngineBinary({ scripted: false, file: path.join(folder, 'absent'), pin }),
    ).rejects.toThrow();
  });

  it('never reads a file whose size is not the pin', async () => {
    const { pin } = binary('sized.wasm', new Uint8Array([1, 2, 3, 4]));
    const read = vi.fn(async (): Promise<Uint8Array> => new Uint8Array([1, 2, 3, 4]));
    await expect(
      readEngineBinary({
        scripted: false,
        file: 'any',
        pin,
        disk: { size: async () => pin.sizeBytes + 1, read },
      }),
    ).rejects.toThrow('not the pinned one');
    expect(read).not.toHaveBeenCalled();
  });

  it('refuses bytes of another length than the size it was told, by their hash', async () => {
    const { pin } = binary('grown.wasm', new Uint8Array([1, 2, 3, 4]));
    await expect(
      readEngineBinary({
        scripted: false,
        file: 'any',
        pin,
        disk: {
          size: async () => pin.sizeBytes,
          read: async () => new Uint8Array([1, 2, 3, 4, 5]),
        },
      }),
    ).rejects.toThrow('not the pinned one');
  });

  it('holds the real path to the real pin', async () => {
    const { file } = binary('not-bergamot.wasm', new Uint8Array(16));
    await expect(readEngineBinary({ scripted: false, file })).rejects.toThrow();
  });
});

describe('the binary kept in the repository', () => {
  it('is the pinned one', async () => {
    const file = path.resolve(
      __dirname,
      '..',
      '..',
      '..',
      'vendor',
      'bergamot',
      'bergamot-translator.wasm',
    );
    const bytes = await readEngineBinary({ scripted: false, file });
    expect(bytes?.byteLength).toBe(ENGINE_BINARY_PIN.sizeBytes);
  });
});
