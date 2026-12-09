import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { MAX_READER_BINARY_BYTES } from '../../../engines/reader-protocol';
import { READER_BINARY_PATH } from '../../paths';
import { READER_BINARY_PIN, readReaderBinary } from './reader-pin';

const folder = mkdtempSync(path.join(tmpdir(), 'oriel-reader-pin-'));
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

describe('READER_BINARY_PIN', () => {
  it("is ONNX Runtime 1.31.1's binary for WebAssembly, within the port's limit", () => {
    expect(READER_BINARY_PIN).toEqual({
      sizeBytes: 14_848_852,
      sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d',
    });
    expect(READER_BINARY_PIN.sizeBytes).toBeLessThanOrEqual(MAX_READER_BINARY_BYTES);
  });
});

describe('readReaderBinary', () => {
  it('answers null for the reader that answers by rule, and reads nothing', async () => {
    const disk = { size: vi.fn(), read: vi.fn() };
    await expect(readReaderBinary({ scripted: true, disk })).resolves.toBeNull();
    expect(disk.size).not.toHaveBeenCalled();
    expect(disk.read).not.toHaveBeenCalled();
  });

  it('reads READER_BINARY_PATH, the binary in the engines folder, unless told otherwise', async () => {
    expect(path.basename(READER_BINARY_PATH)).toBe('ort.wasm');
    const size = vi.fn(async (): Promise<number> => 0);
    await expect(
      readReaderBinary({ scripted: false, disk: { size, read: vi.fn() } }),
    ).rejects.toThrow();
    expect(size).toHaveBeenCalledWith(READER_BINARY_PATH);
  });

  it('answers the bytes of the pinned file as a plain Uint8Array', async () => {
    const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
    const { file, pin } = binary('good.wasm', bytes);
    const read = await readReaderBinary({ scripted: false, file, pin });
    expect(read).toEqual(bytes);
    expect(read?.constructor).toBe(Uint8Array);
  });

  it('rejects a file of another size or another hash, and one that is not there', async () => {
    const { file, pin } = binary('changed.wasm', new Uint8Array([1, 2, 3, 4]));
    await expect(
      readReaderBinary({ scripted: false, file, pin: { ...pin, sizeBytes: 5 } }),
    ).rejects.toThrow();
    await expect(
      readReaderBinary({ scripted: false, file, pin: { ...pin, sha256: '0'.repeat(64) } }),
    ).rejects.toThrow();
    await expect(
      readReaderBinary({ scripted: false, file: path.join(folder, 'absent'), pin }),
    ).rejects.toThrow();
  });

  it('never reads a file whose size is not the pin', async () => {
    const read = vi.fn(async (): Promise<Uint8Array> => new Uint8Array(4));
    await expect(
      readReaderBinary({
        scripted: false,
        disk: { size: async () => READER_BINARY_PIN.sizeBytes + 1, read },
      }),
    ).rejects.toThrow('not the pinned one');
    expect(read).not.toHaveBeenCalled();
  });

  it('refuses bytes of the right size but another hash', async () => {
    await expect(
      readReaderBinary({
        scripted: false,
        disk: {
          size: async () => READER_BINARY_PIN.sizeBytes,
          read: async () => new Uint8Array(READER_BINARY_PIN.sizeBytes),
        },
      }),
    ).rejects.toThrow('not the pinned one');
  });

  it("holds the real path to the real pin: Bergamot's binary is not ONNX Runtime's", async () => {
    const { file } = binary('not-ort.wasm', new Uint8Array(16));
    await expect(readReaderBinary({ scripted: false, file })).rejects.toThrow();
  });
});

describe('the binary of the installed package', () => {
  it('is the pinned one', async () => {
    const file = path.resolve(
      __dirname,
      '..',
      '..',
      '..',
      '..',
      'node_modules',
      'onnxruntime-web',
      'dist',
      'ort-wasm-simd-threaded.wasm',
    );
    const bytes = await readReaderBinary({ scripted: false, file });
    expect(bytes?.byteLength).toBe(READER_BINARY_PIN.sizeBytes);
  });
});
