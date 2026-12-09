/**
 * A language's file as the engine gets it: the packed bytes, checked against their pin, unpacked with zstd and
 * checked against the second pin. Node's `zlib` and `crypto`, nothing of Electron's.
 *
 * The unpacked size is the hard limit: zlib stops as soon as more would come out, so a file that would unpack to
 * more is refused, never cut short and never held in memory whole. The decoder runs on the thread pool, and the
 * hashes are taken a few megabytes at a time, so the main process goes on answering meanwhile.
 */
import { createHash } from 'node:crypto';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { promisify } from 'node:util';
import { zstdDecompress } from 'node:zlib';
import type { PinnedPart } from './types';

const decompress = promisify(zstdDecompress);

/** How much is hashed before the main process is let do something else. */
const HASH_STEP = 4 * 1024 * 1024;

/**
 * Why bytes are not the file. `packed`: they are not the pinned packed file. `format`: zstd would not read them.
 * `size`: they unpack to more or to fewer bytes than the pin. `hash`: to the right number of other bytes.
 */
export type UnpackFailure = 'packed' | 'format' | 'size' | 'hash';

export type Unpacked =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly why: UnpackFailure };

/** SHA-256 of `bytes` in lower-case hex, taken a step at a time. */
export async function sha256Of(bytes: Uint8Array): Promise<string> {
  const hash = createHash('sha256');
  for (let at = 0; at < bytes.length; at += HASH_STEP) {
    hash.update(bytes.subarray(at, Math.min(at + HASH_STEP, bytes.length)));
    if (at + HASH_STEP < bytes.length) {
      await yieldTurn();
    }
  }
  return hash.digest('hex');
}

/**
 * `packed` unpacked, when it is the part's packed file and unpacks to its unpacked file. Never rejects.
 */
export async function unpack(
  packed: Uint8Array,
  part: Pick<PinnedPart, 'sizeBytes' | 'sha256' | 'rawBytes' | 'rawSha256'>,
): Promise<Unpacked> {
  // The decoder reads only the bytes that were pinned: nothing else of the disk's reaches it.
  if (packed.length !== part.sizeBytes || (await sha256Of(packed)) !== part.sha256) {
    return { ok: false, why: 'packed' };
  }
  let raw: Uint8Array;
  try {
    raw = await decompress(packed, { maxOutputLength: part.rawBytes });
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : null;
    return { ok: false, why: code === 'ERR_BUFFER_TOO_LARGE' ? 'size' : 'format' };
  }
  if (raw.length !== part.rawBytes) {
    return { ok: false, why: 'size' };
  }
  if ((await sha256Of(raw)) !== part.rawSha256) {
    return { ok: false, why: 'hash' };
  }
  return { ok: true, bytes: raw };
}
