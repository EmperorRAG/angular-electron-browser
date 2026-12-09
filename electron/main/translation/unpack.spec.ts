import { createHash } from 'node:crypto';
import { zstdCompressSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { sha256Of, unpack } from './unpack';

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

function bytesOf(seed: number, length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  let state = seed;
  for (let at = 0; at < length; at++) {
    state = (state * 1103515245 + 12345) >>> 0;
    bytes[at] = state >>> 24;
  }
  return bytes;
}

/**
 * A zstd frame of `bytes` letters `a` (rounded up to whole blocks), made by hand: blocks that each say "this byte,
 * 128 KB times" in four bytes. Hundreds of megabytes come to a few kilobytes, and making it costs nothing.
 */
function repeated(bytes: number): Uint8Array {
  const block = 128 * 1024;
  const blocks = Math.ceil(bytes / block);
  // The magic number, then a header with no size and a window of 128 KB.
  const frame = new Uint8Array(6 + blocks * 4);
  frame.set([0x28, 0xb5, 0x2f, 0xfd, 0x00, 0x38]);
  for (let at = 0; at < blocks; at++) {
    // The block's size, its type (1: one byte repeated) and whether it is the last.
    const header = block * 8 + 2 + (at === blocks - 1 ? 1 : 0);
    frame.set([header & 0xff, (header >> 8) & 0xff, (header >> 16) & 0xff, 0x61], 6 + at * 4);
  }
  return frame;
}

const RAW = bytesOf(7, 20_000);
const PACKED = new Uint8Array(zstdCompressSync(RAW));

/** The pins of `packed`, as a catalogue would write them, unpacking to `raw`. */
const pinOf = (packed: Uint8Array, raw: Uint8Array) => ({
  sizeBytes: packed.length,
  sha256: sha(packed),
  rawBytes: raw.length,
  rawSha256: sha(raw),
});

describe('unpack', () => {
  it('gives the unpacked file when both pins hold', async () => {
    const result = await unpack(PACKED, pinOf(PACKED, RAW));
    expect(result.ok).toBe(true);
    expect(result.ok && Buffer.from(result.bytes).equals(Buffer.from(RAW))).toBe(true);
  });

  it('refuses bytes that are not the pinned packed file before the decoder sees them', async () => {
    const other = new Uint8Array(PACKED);
    other[other.length - 1] = (other[other.length - 1] ?? 0) ^ 1;
    expect(await unpack(other, pinOf(PACKED, RAW))).toEqual({ ok: false, why: 'packed' });
    expect(await unpack(PACKED.subarray(1), pinOf(PACKED, RAW))).toEqual({
      ok: false,
      why: 'packed',
    });
  });

  it('refuses bytes of the pinned hash but not of the pinned size', async () => {
    // A pin that says one size and the hash of a file of another: both must hold.
    const pin = { ...pinOf(PACKED, RAW), sizeBytes: PACKED.length + 1 };
    expect(await unpack(PACKED, pin)).toEqual({ ok: false, why: 'packed' });
  });

  it('refuses a file that unpacks to more than its pin says, and does not cut it short', async () => {
    const pin = {
      ...pinOf(PACKED, RAW),
      rawBytes: RAW.length - 1,
      rawSha256: sha(RAW.subarray(0, -1)),
    };
    expect(await unpack(PACKED, pin)).toEqual({ ok: false, why: 'size' });
  });

  it('stops a small file that would unpack to a great deal at the pinned size, before it is unpacked', async () => {
    const bomb = repeated(256 * 1024 * 1024);
    expect(bomb.length).toBeLessThan(16 * 1024);
    const pin = {
      sizeBytes: bomb.length,
      sha256: sha(bomb),
      rawBytes: 1000,
      rawSha256: 'a'.repeat(64),
    };
    // What the process holds in buffers is looked at between the decoder's steps. Unpacked whole and only
    // then measured, the 256 MB would all be held at once; stopped at the pin, next to nothing is.
    const before = process.memoryUsage().arrayBuffers;
    let most = 0;
    let done = false;
    const look = (): void => {
      most = Math.max(most, process.memoryUsage().arrayBuffers - before);
      if (!done) {
        setImmediate(look);
      }
    };
    look();
    const result = await unpack(bomb, pin);
    done = true;
    look();
    expect(result).toEqual({ ok: false, why: 'size' });
    expect(most).toBeLessThan(32 * 1024 * 1024);
  });

  it('reads the frame the bomb above is made of as zstd does', async () => {
    const small = repeated(300 * 1024);
    const raw = new Uint8Array(3 * 128 * 1024).fill(0x61);
    const result = await unpack(small, pinOf(small, raw));
    expect(result.ok && Buffer.from(result.bytes).equals(Buffer.from(raw))).toBe(true);
  });

  it('refuses a file that unpacks to fewer bytes than its pin says', async () => {
    const pin = { ...pinOf(PACKED, RAW), rawBytes: RAW.length + 1 };
    expect(await unpack(PACKED, pin)).toEqual({ ok: false, why: 'size' });
  });

  it('refuses a file that unpacks to as many other bytes', async () => {
    const pin = { ...pinOf(PACKED, RAW), rawSha256: sha(bytesOf(8, RAW.length)) };
    expect(await unpack(PACKED, pin)).toEqual({ ok: false, why: 'hash' });
  });

  it('refuses what zstd will not read', async () => {
    const garbage = bytesOf(9, 500);
    expect(await unpack(garbage, pinOf(garbage, RAW))).toEqual({ ok: false, why: 'format' });
    const cut = PACKED.subarray(0, PACKED.length - 4);
    expect(await unpack(cut, pinOf(cut, RAW))).toEqual({ ok: false, why: 'format' });
  });
});

describe('sha256Of', () => {
  it('hashes in steps as it would at once', async () => {
    const large = bytesOf(3, 9 * 1024 * 1024 + 17);
    expect(await sha256Of(large)).toBe(sha(large));
    expect(await sha256Of(new Uint8Array(0))).toBe(sha(new Uint8Array(0)));
  });
});
