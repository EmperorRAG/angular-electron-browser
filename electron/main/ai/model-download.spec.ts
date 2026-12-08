import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Timers } from '../ipc/throttle';
import { createMemoryStorage } from '../persistence/memory-storage';
import type { CatalogueModel } from './catalogue';
import { FIRST_WAIT_MS, IDLE_TRIES, MAX_HOPS } from './download-rules';
import { downloadModel, type Hop, type HopAnswer, type ModelDownloadDeps } from './model-download';
import { createModelFiles, type ModelFiles } from './model-files';

const root = mkdtempSync(path.join(os.tmpdir(), 'oriel-model-download-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function bytesOf(seed: number, length = 4096): Uint8Array {
  const bytes = new Uint8Array(length);
  let state = seed;
  for (let at = 0; at < length; at++) {
    state = (state * 1103515245 + 12345) >>> 0;
    bytes[at] = state >>> 24;
  }
  return bytes;
}

const BYTES = bytesOf(11);
const SIZE = BYTES.length;
const SHA = createHash('sha256').update(BYTES).digest('hex');
const PINNED = 'https://models.example/fieldwork/resolve/0123abcd/small.gguf';
const SIGNED = 'https://cdn.models.example/blobs/9f?Expires=1&Signature=good';

const MODEL: CatalogueModel = {
  id: 'fieldwork-small',
  name: 'Fieldwork Small',
  publisher: 'Fieldwork',
  licence: 'Apache License 2.0',
  file: 'fieldwork-small.gguf',
  sizeBytes: SIZE,
  sha256: SHA,
  url: PINNED,
  minMemoryBytes: 1,
  format: 'gemma4',
  contextTokens: 2048,
};

/** What a request carried. */
interface Seen {
  readonly url: string;
  readonly range: string | null;
  readonly encoding: string | null;
}

interface Reply {
  readonly status: number;
  readonly headers?: Readonly<Record<string, string>>;
  /** The body, in pieces. */
  readonly chunks?: readonly Uint8Array[];
  /** After the pieces: the connection drops, or goes silent for good. */
  readonly then?: 'drop' | 'hang';
}

const never = (): Promise<never> => new Promise(() => undefined);

/** A hop that answers each request with what `script` says, and notes what each request carried. */
function scripted(script: (url: string, seen: readonly Seen[]) => Reply | 'hang' | 'refuse') {
  const seen: Seen[] = [];
  let open = 0;
  const hop: Hop = async (url, request) => {
    seen.push({
      url,
      range: request.headers['Range'] ?? null,
      encoding: request.headers['Accept-Encoding'] ?? null,
    });
    const reply = script(url, seen);
    if (reply === 'hang') {
      return never();
    }
    if (reply === 'refuse') {
      throw new Error('net::ERR_CONNECTION_REFUSED');
    }
    open += 1;
    let cancelled = false;
    const answer: HopAnswer = {
      status: reply.status,
      header: (name) => reply.headers?.[name] ?? null,
      body: (async function* () {
        for (const chunk of reply.chunks ?? []) {
          if (cancelled || request.signal.aborted) {
            throw new Error('net::ERR_ABORTED');
          }
          yield chunk;
        }
        if (reply.then === 'drop') {
          throw new Error('net::ERR_CONNECTION_RESET');
        }
        if (reply.then === 'hang') {
          await never();
        }
      })(),
      cancel() {
        if (!cancelled) {
          cancelled = true;
          open -= 1;
        }
      },
    };
    return answer;
  };
  return { hop, seen, open: () => open };
}

/** Pieces of `bytes` from `from` on, `size` long each. */
function pieces(from: number, to = SIZE, size = 1000): Uint8Array[] {
  const list: Uint8Array[] = [];
  for (let at = from; at < to; at += size) {
    list.push(BYTES.subarray(at, Math.min(at + size, to)));
  }
  return list;
}

/** The redirect the pinned address answers with, naming the file's size and hash as Hugging Face does. */
const redirect = (to = SIGNED): Reply => ({
  status: 302,
  headers: { location: to, 'x-linked-size': String(SIZE), 'x-linked-etag': `"${SHA}"` },
});

/** The file, or the rest of it, as a server that honours `Range` sends it. */
function served(seen: readonly Seen[], extra: Partial<Reply> = {}): Reply {
  const range = seen.at(-1)?.range ?? null;
  const from = range ? Number(/^bytes=(\d+)-$/.exec(range)?.[1]) : 0;
  return range
    ? {
        status: 206,
        headers: {
          'content-range': `bytes ${from}-${SIZE - 1}/${SIZE}`,
          'content-length': String(SIZE - from),
        },
        chunks: pieces(from),
        ...extra,
      }
    : { status: 200, headers: { 'content-length': String(SIZE) }, chunks: pieces(0), ...extra };
}

/**
 * The global timers, except that a wait between tries passes at once: the tests do not sleep for seconds. Every
 * wait asked for is noted.
 */
function quickTimers() {
  const waits: number[] = [];
  const timers: Timers = {
    now: () => performance.now(),
    setTimeout: (run, ms) => {
      if (ms >= FIRST_WAIT_MS) {
        waits.push(ms);
      }
      return setTimeout(run, ms >= FIRST_WAIT_MS ? 0 : ms);
    },
    clearTimeout: (handle) => clearTimeout(handle as Parameters<typeof clearTimeout>[0]),
  };
  return { timers, waits };
}

let folder: string;
let files: ModelFiles;
let count = 0;

beforeEach(() => {
  folder = path.join(root, `case-${++count}`, 'models');
  files = createModelFiles({ folder, model: MODEL, record: createMemoryStorage().file('ai') });
});

const part = (): string => path.join(folder, `${MODEL.file}.part`);
const partBytes = (): Buffer => readFileSync(part());

function keepPart(bytes: Uint8Array): void {
  mkdirSync(folder, { recursive: true });
  writeFileSync(part(), bytes);
}

function run(hop: Hop, change: Partial<ModelDownloadDeps> = {}) {
  const progress: number[] = [];
  const { timers, waits } = quickTimers();
  const result = downloadModel({
    model: MODEL,
    files,
    hop,
    rule: { loopbackHttp: false },
    signal: new AbortController().signal,
    progress: (bytes) => progress.push(bytes),
    freeBytes: () => undefined,
    timers,
    stallMs: 200,
    ...change,
  });
  return { result, progress, waits };
}

describe('downloadModel', () => {
  it('fetches the file through the redirect of its pinned address', async () => {
    const server = scripted((url, seen) => (url === PINNED ? redirect() : served(seen)));
    const { result, progress, waits } = run(server.hop);
    expect(await result).toEqual({ kind: 'whole' });
    expect(partBytes()).toEqual(Buffer.from(BYTES));
    expect(server.seen).toEqual([
      { url: PINNED, range: null, encoding: 'identity' },
      { url: SIGNED, range: null, encoding: 'identity' },
    ]);
    expect(progress).toEqual([0, 1000, 2000, 3000, 4000, SIZE]);
    expect(waits).toEqual([]);
    expect(server.open()).toBe(0);
  });

  it('asks for the rest of the file, on every hop, when part of it is on the disk', async () => {
    keepPart(BYTES.subarray(0, 1500));
    const server = scripted((url, seen) => (url === PINNED ? redirect() : served(seen)));
    const { result, progress } = run(server.hop);
    expect(await result).toEqual({ kind: 'whole' });
    expect(partBytes()).toEqual(Buffer.from(BYTES));
    expect(server.seen.map((each) => each.range)).toEqual(['bytes=1500-', 'bytes=1500-']);
    expect(progress[0]).toBe(1500);
  });

  it('goes on by itself after a dropped connection, from where the bytes stopped', async () => {
    let tries = 0;
    const server = scripted((url, seen) => {
      if (url === PINNED) {
        return redirect();
      }
      tries += 1;
      return tries === 1
        ? {
            status: 200,
            headers: { 'content-length': String(SIZE) },
            chunks: pieces(0, 1500),
            then: 'drop',
          }
        : served(seen);
    });
    const { result, waits } = run(server.hop);
    expect(await result).toEqual({ kind: 'whole' });
    expect(partBytes()).toEqual(Buffer.from(BYTES));
    expect(server.seen.map((each) => [each.url, each.range])).toEqual([
      [PINNED, null],
      [SIGNED, null],
      [PINNED, 'bytes=1500-'],
      [SIGNED, 'bytes=1500-'],
    ]);
    expect(waits).toEqual([FIRST_WAIT_MS]);
  });

  it('goes on after a connection that went silent', async () => {
    let tries = 0;
    const server = scripted((url, seen) => {
      if (url === PINNED) {
        return redirect();
      }
      tries += 1;
      return tries === 1
        ? { ...served(seen), chunks: pieces(0, 2000), then: 'hang' }
        : served(seen);
    });
    const { result } = run(server.hop);
    expect(await result).toEqual({ kind: 'whole' });
    expect(server.seen.at(-1)?.range).toBe('bytes=2000-');
    expect(partBytes()).toEqual(Buffer.from(BYTES));
  });

  it('tries again when an answer does not come at all', async () => {
    const server = scripted((url, seen) =>
      seen.length === 1 ? 'hang' : url === PINNED ? redirect() : served(seen),
    );
    const { result, waits } = run(server.hop);
    expect(await result).toEqual({ kind: 'whole' });
    expect(waits).toEqual([2 * FIRST_WAIT_MS]);
  });

  it('asks the pinned address again when the signed address has expired', async () => {
    const fresh = 'https://cdn.models.example/blobs/9f?Expires=2&Signature=new';
    let signs = 0;
    const server = scripted((url, seen) => {
      if (url === PINNED) {
        signs += 1;
        return redirect(signs === 1 ? SIGNED : fresh);
      }
      return url === SIGNED ? { status: 403 } : served(seen);
    });
    const { result, waits } = run(server.hop);
    expect(await result).toEqual({ kind: 'whole' });
    expect(server.seen.map((each) => each.url)).toEqual([PINNED, SIGNED, PINNED, fresh]);
    // At once: the address was the problem, not the network.
    expect(waits).toEqual([]);
  });

  it('starts again from nothing when the server sends the whole file instead of the rest', async () => {
    keepPart(bytesOf(99, 1000));
    const server = scripted(() => ({
      status: 200,
      headers: { 'content-length': String(SIZE) },
      chunks: pieces(0),
    }));
    const { result, progress } = run(server.hop);
    expect(await result).toEqual({ kind: 'whole' });
    expect(partBytes()).toEqual(Buffer.from(BYTES));
    expect(progress.slice(0, 3)).toEqual([1000, 0, 1000]);
  });

  it('asks for more at once when the server sends a shorter range than was asked', async () => {
    const server = scripted((_url, seen) => {
      const range = seen.at(-1)?.range;
      const from = range ? Number(range.slice(6, -1)) : 0;
      const to = Math.min(from + 1500, SIZE);
      return {
        status: 206,
        headers: { 'content-range': `bytes ${from}-${to - 1}/${SIZE}` },
        chunks: pieces(from, to),
      };
    });
    const { result, waits } = run(server.hop);
    expect(await result).toEqual({ kind: 'whole' });
    expect(server.seen.map((each) => each.range)).toEqual([null, 'bytes=1500-', 'bytes=3000-']);
    expect(waits).toEqual([]);
    expect(partBytes()).toEqual(Buffer.from(BYTES));
  });

  it('asks nothing when the part is whole already', async () => {
    keepPart(BYTES);
    const server = scripted(() => ({ status: 500 }));
    const { result } = run(server.hop);
    expect(await result).toEqual({ kind: 'whole' });
    expect(server.seen).toEqual([]);
  });

  it('keeps going for as long as tries bring new bytes', async () => {
    // Every connection drops after 300 bytes: far more tries than a download gets in a row without bytes.
    const server = scripted((_url, seen) => {
      const reply = served(seen);
      const from = SIZE - (reply.chunks ?? []).reduce((sum, chunk) => sum + chunk.length, 0);
      return { ...reply, chunks: [BYTES.subarray(from, Math.min(from + 300, SIZE))], then: 'drop' };
    });
    const { result, waits } = run(server.hop);
    expect(await result).toEqual({ kind: 'whole' });
    expect(server.seen.length).toBeGreaterThan(IDLE_TRIES * 2);
    expect(new Set(waits)).toEqual(new Set([FIRST_WAIT_MS]));
    expect(partBytes()).toEqual(Buffer.from(BYTES));
  });

  it('gives up as network after a few tries in a row that bring nothing, waiting longer each time', async () => {
    keepPart(BYTES.subarray(0, 700));
    const server = scripted(() => ({ status: 503 }));
    const { result, waits } = run(server.hop);
    expect(await result).toEqual({ kind: 'failed', reason: 'network' });
    expect(server.seen).toHaveLength(IDLE_TRIES);
    expect(waits).toEqual([2000, 4000, 8000, 16000]);
    expect(partBytes()).toEqual(Buffer.from(BYTES.subarray(0, 700)));
  });

  it('gives up as network when no connection can be made', async () => {
    const server = scripted(() => 'refuse');
    const { result } = run(server.hop);
    expect(await result).toEqual({ kind: 'failed', reason: 'network' });
    expect(server.seen).toHaveLength(IDLE_TRIES);
  });

  it('says the file is gone when the pinned address no longer has it, and keeps the part', async () => {
    keepPart(BYTES.subarray(0, 700));
    const server = scripted(() => ({ status: 404 }));
    const { result } = run(server.hop);
    expect(await result).toEqual({ kind: 'failed', reason: 'gone' });
    expect(server.seen).toHaveLength(1);
    expect(partBytes()).toHaveLength(700);
  });

  it('stops at a size or a hash that is not the pinned one, before any byte', async () => {
    const server = scripted(() => ({
      status: 302,
      headers: { location: SIGNED, 'x-linked-etag': `"${'0'.repeat(64)}"` },
    }));
    const { result } = run(server.hop);
    expect(await result).toEqual({ kind: 'failed', reason: 'mismatch' });
    expect(server.seen).toHaveLength(1);
  });

  it('never puts more bytes on the disk than the file has', async () => {
    const server = scripted(() => ({
      status: 200,
      chunks: [...pieces(0), new Uint8Array(10)],
    }));
    const { result } = run(server.hop);
    expect(await result).toEqual({ kind: 'failed', reason: 'mismatch' });
    expect(partBytes()).toHaveLength(SIZE);
    const greedy = scripted(() => ({ status: 200, chunks: [bytesOf(3, SIZE + 1)] }));
    rmSync(part());
    expect(await run(greedy.hop).result).toEqual({ kind: 'failed', reason: 'mismatch' });
    expect(partBytes()).toHaveLength(0);
  });

  it('follows at most five redirects, and none to a plain http address', async () => {
    const loop = scripted((_url, seen) => redirect(`${SIGNED}&hop=${seen.length}`));
    expect(await run(loop.hop).result).toEqual({ kind: 'failed', reason: 'network' });
    expect(loop.seen).toHaveLength(MAX_HOPS + 1);
    const insecure = scripted(() => redirect('http://cdn.models.example/blobs/9f'));
    expect(await run(insecure.hop).result).toEqual({ kind: 'failed', reason: 'network' });
    expect(insecure.seen).toHaveLength(1);
  });

  it('asks nothing of an address the rule refuses', async () => {
    const server = scripted(() => ({ status: 200 }));
    const plain = { ...MODEL, url: 'http://models.example/small.gguf' };
    const { result } = run(server.hop, { model: plain });
    expect(await result).toEqual({ kind: 'failed', reason: 'gone' });
    expect(server.seen).toEqual([]);
  });

  it('takes http from this computer under the testing rule', async () => {
    const local = { ...MODEL, url: 'http://127.0.0.1:4310/models/a/pinned/small.gguf' };
    const server = scripted((_url, seen) => served(seen));
    const { result } = run(server.hop, { model: local, rule: { loopbackHttp: true } });
    expect(await result).toEqual({ kind: 'whole' });
  });

  it('does not start without room for the rest of the file', async () => {
    const server = scripted((_url, seen) => served(seen));
    const { result } = run(server.hop, { freeBytes: () => 10 });
    expect(await result).toEqual({ kind: 'failed', reason: 'space' });
    expect(server.seen).toEqual([]);
  });

  it('fails as disk when the part cannot be made', async () => {
    mkdirSync(path.dirname(folder), { recursive: true });
    writeFileSync(folder, 'a file where the folder goes');
    const server = scripted((_url, seen) => served(seen));
    const { result } = run(server.hop);
    expect(await result).toEqual({ kind: 'failed', reason: 'disk' });
    expect(server.seen).toEqual([]);
  });

  it('stops in the middle of a body, keeping what has arrived, and asks nothing more', async () => {
    const stop = new AbortController();
    const server = scripted(() => ({ ...served([]), then: 'hang' }));
    const { result, progress } = run(server.hop, {
      signal: stop.signal,
      progress: (bytes) => {
        progress.push(bytes);
        if (bytes >= 2000) {
          stop.abort();
        }
      },
    });
    expect(await result).toEqual({ kind: 'stopped' });
    expect(server.seen).toHaveLength(1);
    expect(partBytes().length).toBeGreaterThanOrEqual(2000);
    expect(partBytes()).toEqual(Buffer.from(BYTES.subarray(0, partBytes().length)));
    expect(server.open()).toBe(0);
  });

  it('stops while it waits for an answer, and while it waits to try again', async () => {
    const waiting = new AbortController();
    const silent = scripted(() => 'hang');
    // Below a wait between tries, so that the quick timers let it run its course.
    const asked = run(silent.hop, { signal: waiting.signal, stallMs: FIRST_WAIT_MS - 1 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    waiting.abort();
    expect(await asked.result).toEqual({ kind: 'stopped' });

    const resting = new AbortController();
    const failing = scripted(() => ({ status: 503 }));
    const slow: Timers = {
      now: () => performance.now(),
      setTimeout: (runIt, ms) => setTimeout(runIt, ms >= FIRST_WAIT_MS ? 60_000 : ms),
      clearTimeout: (handle) => clearTimeout(handle as Parameters<typeof clearTimeout>[0]),
    };
    const rested = run(failing.hop, { signal: resting.signal, timers: slow });
    await new Promise((resolve) => setTimeout(resolve, 20));
    resting.abort();
    expect(await rested.result).toEqual({ kind: 'stopped' });
    expect(failing.seen).toHaveLength(1);
  });

  it('stops before anything when it is stopped already', async () => {
    const stop = new AbortController();
    stop.abort();
    const server = scripted((_url, seen) => served(seen));
    expect(await run(server.hop, { signal: stop.signal }).result).toEqual({ kind: 'stopped' });
    expect(server.seen).toEqual([]);
    expect(existsSync(part())).toBe(false);
  });
});
