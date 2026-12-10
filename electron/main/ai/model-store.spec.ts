import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Timers } from '../ipc/throttle';
import { createMemoryStorage } from '../persistence/memory-storage';
import type { JsonFile } from '../services';
import { readAiDocument } from './ai-document';
import type { FileState } from './ai-state';
import type { CatalogueModel } from './catalogue';
import { FIRST_WAIT_MS } from './download-rules';
import { createModelLines } from './job-line';
import type { Hop, HopAnswer } from './model-download';
import { createModelStore, type ModelStore, type ModelStoreDeps } from './model-store';

const root = mkdtempSync(path.join(os.tmpdir(), 'oriel-model-store-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

function bytesOf(seed: number, length = 8192): Uint8Array {
  const bytes = new Uint8Array(length);
  let state = seed;
  for (let at = 0; at < length; at++) {
    state = (state * 1103515245 + 12345) >>> 0;
    bytes[at] = state >>> 24;
  }
  return bytes;
}

const BYTES = bytesOf(21);
const OTHER = bytesOf(22);
const SIZE = BYTES.length;
const SHA = createHash('sha256').update(BYTES).digest('hex');
const PINNED = 'https://models.example/fieldwork/resolve/0123abcd/small.gguf';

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

const never = (): Promise<never> => new Promise(() => undefined);

interface Serve {
  /** What the server sends: the file's bytes, or other bytes of the same length. */
  readonly bytes?: Uint8Array;
  readonly status?: number;
  /** After this many bytes of the body, it goes silent until the request is aborted. */
  readonly holdAt?: number;
}

/** A server of the file that honours `Range`, and notes the `Range` of each request. */
function server(serve: () => Serve = () => ({})) {
  const ranges: (string | null)[] = [];
  const hop: Hop = async (_url, request) => {
    const range = request.headers['Range'] ?? null;
    ranges.push(range);
    const { bytes = BYTES, status, holdAt } = serve();
    const from = range ? Number(/^bytes=(\d+)-$/.exec(range)?.[1]) : 0;
    const answer: HopAnswer = {
      status: status ?? (range ? 206 : 200),
      header: (name) =>
        name === 'content-range' && range
          ? `bytes ${from}-${SIZE - 1}/${SIZE}`
          : name === 'content-length'
            ? String(SIZE - from)
            : null,
      body: (async function* () {
        for (let at = from; at < SIZE; at += 1024) {
          if (holdAt !== undefined && at >= holdAt) {
            await new Promise((resolve) => request.signal.addEventListener('abort', resolve));
            throw new Error('net::ERR_ABORTED');
          }
          yield bytes.subarray(at, Math.min(at + 1024, SIZE));
        }
      })(),
      cancel: () => undefined,
    };
    return answer;
  };
  return { hop, ranges };
}

/** Real timers, waits between tries included. */
const GLOBAL: Timers = {
  now: () => performance.now(),
  setTimeout: (run, ms) => setTimeout(run, ms),
  clearTimeout: (handle) => clearTimeout(handle as Parameters<typeof clearTimeout>[0]),
};

/** Real timers, except that a wait between tries passes at once. */
const QUICK: Timers = {
  now: () => performance.now(),
  setTimeout: (run, ms) => setTimeout(run, ms >= FIRST_WAIT_MS ? 0 : ms),
  clearTimeout: (handle) => clearTimeout(handle as Parameters<typeof clearTimeout>[0]),
};

let folder: string;
let record: JsonFile;
let count = 0;
const open: ModelStore[] = [];

beforeEach(() => {
  folder = path.join(root, `case-${++count}`, 'models');
  record = createMemoryStorage().file('ai');
  for (const each of open.splice(0)) {
    each.close();
  }
});

const file = (): string => path.join(folder, MODEL.file);
const part = (): string => `${file()}.part`;

function put(where: string, bytes: Uint8Array): void {
  mkdirSync(path.dirname(where), { recursive: true });
  writeFileSync(where, bytes);
}

function storeWith(hop: Hop, change: Partial<ModelStoreDeps> = {}): ModelStore {
  const store = createModelStore({
    model: MODEL,
    folder,
    record,
    hop,
    rule: { loopbackHttp: false },
    freeBytes: () => undefined,
    timers: QUICK,
    stallMs: 500,
    ...change,
  });
  open.push(store);
  return store;
}

/** Resolves with the store's state once `wanted` holds for it. */
function until(store: ModelStore, wanted: (state: FileState) => boolean): Promise<FileState> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`still ${JSON.stringify(store.get())}`)), 5000);
    const look = (state: FileState): boolean => {
      if (!wanted(state)) {
        return false;
      }
      clearTimeout(timer);
      stop();
      resolve(state);
      return true;
    };
    const stop = store.subscribe(look);
    look(store.get());
  });
}

const kind =
  (...kinds: FileState['kind'][]) =>
  (state: FileState): boolean =>
    kinds.includes(state.kind);

/** Gives the store time to do something it should not do: a test that waits for what it should do polls. */
const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50));

/** Waits until the disk is as `expected` says. */
const onDisk = (expected: () => void): Promise<void> =>
  vi.waitFor(expected, { timeout: 5000, interval: 10 });

/**
 * Something that may have the file open, as the AI host's engine may: whoever deletes the file waits until
 * it has let go, which is when the test says. `asked`: how often it was waited for.
 */
function holder(): { readonly free: () => Promise<void>; asked(): number; letGo(): void } {
  let asked = 0;
  let letGo = (): void => undefined;
  const open = new Promise<void>((resolve) => {
    letGo = resolve;
  });
  return {
    free: () => {
      asked += 1;
      return open;
    },
    asked: () => asked,
    letGo: () => letGo(),
  };
}

describe('the model store at start', () => {
  it('finds nothing', () => {
    expect(storeWith(server().hop).get()).toEqual({ kind: 'absent' });
  });

  it('finds the part a download left, by its length', () => {
    put(part(), BYTES.subarray(0, 3000));
    expect(storeWith(server().hop).get()).toEqual({ kind: 'partial', receivedBytes: 3000 });
  });

  it('finds the checked file ready, without hashing it, and lets a stray part go', async () => {
    const first = storeWith(server().hop);
    first.download();
    await until(first, kind('ready'));
    put(part(), BYTES.subarray(0, 10));
    const again = storeWith(server().hop);
    expect(again.get()).toEqual({ kind: 'ready' });
    expect(again.path()).toBe(file());
    await onDisk(() => expect(existsSync(part())).toBe(false));
  });

  it('hashes a whole file that has no record before anybody may use it', async () => {
    put(file(), BYTES);
    const store = storeWith(server().hop);
    expect(store.get()).toEqual({ kind: 'checking' });
    expect(store.path()).toBeNull();
    await until(store, kind('ready'));
    expect(readAiDocument(record.read()).checked.get(MODEL.id)?.sha256).toBe(SHA);
  });

  it('deletes a whole file that hashes wrong', async () => {
    put(file(), OTHER);
    const store = storeWith(server().hop);
    expect(store.get()).toEqual({ kind: 'checking' });
    expect(await until(store, kind('absent'))).toEqual({ kind: 'absent' });
    expect(existsSync(file())).toBe(false);
  });

  it('fetches nothing by itself', async () => {
    const { hop, ranges } = server();
    put(part(), BYTES.subarray(0, 3000));
    const store = storeWith(hop);
    await pause();
    expect(ranges).toEqual([]);
    expect(store.get().kind).toBe('partial');
  });
});

describe('download', () => {
  it('fetches the file, checks it and puts it in place', async () => {
    const { hop, ranges } = server();
    const store = storeWith(hop);
    const seen: FileState[] = [];
    store.subscribe((state) => seen.push(state));
    store.download();
    expect(store.get()).toEqual({ kind: 'downloading', receivedBytes: 0 });
    await until(store, kind('ready'));
    expect(ranges).toEqual([null]);
    expect(readFileSync(file())).toEqual(Buffer.from(BYTES));
    expect(existsSync(part())).toBe(false);
    const placed = statSync(file());
    expect(readAiDocument(record.read()).checked.get(MODEL.id)).toEqual({
      size: SIZE,
      mtimeMs: placed.mtimeMs,
      ctimeMs: placed.ctimeMs,
      ino: placed.ino,
      sha256: SHA,
    });
    expect(store.path()).toBe(file());
    expect(seen.map((each) => each.kind)).toContain('checking');
    // Nothing of the file's place, its address or its server is in what the window UI is told.
    const told = JSON.stringify(seen);
    expect(told).not.toContain(folder);
    expect(told).not.toContain('models.example');
  });

  it('goes on from a part, asking for the rest', async () => {
    put(part(), BYTES.subarray(0, 3000));
    const { hop, ranges } = server();
    const store = storeWith(hop);
    store.download();
    expect(store.get()).toEqual({ kind: 'downloading', receivedBytes: 3000 });
    await until(store, kind('ready'));
    expect(ranges).toEqual(['bytes=3000-']);
  });

  it('starts only from absent, partial or failed', async () => {
    const { hop, ranges } = server(() => ({ holdAt: 2048 }));
    const store = storeWith(hop);
    store.download();
    store.download();
    await until(store, (state) => state.kind === 'downloading' && state.receivedBytes === 2048);
    expect(ranges).toEqual([null]);
    store.remove();
    await onDisk(() => expect(existsSync(part())).toBe(false));
    expect(store.get()).toEqual({ kind: 'absent' });

    const ready = storeWith(server().hop);
    ready.download();
    await until(ready, kind('ready'));
    const later = server();
    const again = storeWith(later.hop);
    again.download();
    await pause();
    expect(later.ranges).toEqual([]);
    expect(again.get()).toEqual({ kind: 'ready' });
  });

  it('fails as gone when the server no longer has the file, keeping the part', async () => {
    put(part(), BYTES.subarray(0, 3000));
    const store = storeWith(server(() => ({ status: 404 })).hop);
    store.download();
    expect(await until(store, kind('failed'))).toEqual({
      kind: 'failed',
      reason: 'gone',
      receivedBytes: 3000,
    });
  });

  it('fails as refused after one request when the server will not give the file, keeping the part', async () => {
    put(part(), BYTES.subarray(0, 3000));
    // Mozilla's server answers so to a client that names itself as Chrome does.
    const refusing = server(() => ({ status: 406 }));
    const store = storeWith(refusing.hop, { timers: GLOBAL });
    const started = performance.now();
    store.download();
    expect(await until(store, kind('failed'))).toEqual({
      kind: 'failed',
      reason: 'refused',
      receivedBytes: 3000,
    });
    // Said at once: no wait between tries, and no second try.
    expect(performance.now() - started).toBeLessThan(FIRST_WAIT_MS);
    await pause();
    expect(refusing.ranges).toEqual(['bytes=3000-']);
    expect(existsSync(part())).toBe(true);
  });

  it('tries again after an error of the request’s that may pass, and only then gives up as network', async () => {
    const busy = server(() => ({ status: 429 }));
    const store = storeWith(busy.hop);
    store.download();
    expect(await until(store, kind('failed'))).toEqual({
      kind: 'failed',
      reason: 'network',
      receivedBytes: 0,
    });
    expect(busy.ranges.length).toBeGreaterThan(1);
  });

  it('fails as a mismatch when the bytes are not the pinned file, and keeps nothing of them', async () => {
    const store = storeWith(server(() => ({ bytes: OTHER })).hop);
    store.download();
    expect(await until(store, kind('failed'))).toEqual({
      kind: 'failed',
      reason: 'mismatch',
      receivedBytes: 0,
    });
    expect(existsSync(part())).toBe(false);
    expect(existsSync(file())).toBe(false);
    expect(record.read()).toBeUndefined();
  });

  it('can be tried again after it failed', async () => {
    let calls = 0;
    const store = storeWith(server(() => (++calls === 1 ? { status: 410 } : {})).hop);
    store.download();
    await until(store, kind('failed'));
    store.download();
    await until(store, kind('ready'));
  });

  it('fails as space when the disk has no room for the rest', async () => {
    const store = storeWith(server().hop, { freeBytes: () => 0 });
    store.download();
    expect(await until(store, kind('failed'))).toEqual({
      kind: 'failed',
      reason: 'space',
      receivedBytes: 0,
    });
  });

  it('shows progress at most ten times a second, and never loses the last', async () => {
    let clock = 1000;
    const waiting = new Map<number, { readonly at: number; readonly run: () => void }>();
    let handles = 0;
    const timers: Timers = {
      now: () => clock,
      setTimeout: (run, ms) => {
        waiting.set(++handles, { at: clock + ms, run });
        return handles;
      },
      clearTimeout: (handle) => {
        waiting.delete(handle as number);
      },
    };
    const store = storeWith(server(() => ({ holdAt: 5 * 1024 })).hop, {
      timers,
      stallMs: 10_000_000,
    });
    const shown: number[] = [];
    store.subscribe((state) => {
      if (state.kind === 'downloading') {
        shown.push(state.receivedBytes);
      }
    });
    store.download();
    // The download writes five pieces while the clock stands still.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(shown).toEqual([0, 0]);
    clock += 100;
    for (const [handle, timer] of [...waiting]) {
      if (timer.at <= clock) {
        waiting.delete(handle);
        timer.run();
      }
    }
    expect(shown).toEqual([0, 0, 5 * 1024]);
    expect(store.get()).toEqual({ kind: 'downloading', receivedBytes: 5 * 1024 });
    store.cancel();
    expect(store.get()).toEqual({ kind: 'partial', receivedBytes: 5 * 1024 });
  });
});

describe('cancel', () => {
  it('stops the download and keeps what arrived, which the next download goes on from', async () => {
    const holding = server(() => ({ holdAt: 4096 }));
    const store = storeWith(holding.hop);
    store.download();
    await until(store, (state) => state.kind === 'downloading' && state.receivedBytes === 4096);
    store.cancel();
    store.cancel();
    expect(store.get()).toEqual({ kind: 'partial', receivedBytes: 4096 });
    await pause();
    expect(store.get()).toEqual({ kind: 'partial', receivedBytes: 4096 });
    expect(statSync(part()).size).toBe(4096);

    const resumed = server();
    const next = storeWith(resumed.hop);
    expect(next.get()).toEqual({ kind: 'partial', receivedBytes: 4096 });
    next.download();
    await until(next, kind('ready'));
    expect(resumed.ranges).toEqual(['bytes=4096-']);
    expect(readFileSync(file())).toEqual(Buffer.from(BYTES));
  });

  it('leaves nothing when nothing had arrived', async () => {
    const store = storeWith(server(() => ({ holdAt: 0 })).hop);
    store.download();
    await until(store, (state) => state.kind === 'downloading' && existsSync(part()));
    store.cancel();
    expect(store.get()).toEqual({ kind: 'absent' });
    // Not even an empty part is left.
    await onDisk(() => expect(existsSync(part())).toBe(false));
    expect(store.get()).toEqual({ kind: 'absent' });
  });

  it('does nothing unless a download runs', async () => {
    put(part(), BYTES.subarray(0, 100));
    const store = storeWith(server().hop);
    store.cancel();
    expect(store.get()).toEqual({ kind: 'partial', receivedBytes: 100 });
  });

  it('lets a download start again at once', async () => {
    const holding = server(() => ({ holdAt: 2048 }));
    const store = storeWith(holding.hop);
    store.download();
    await until(store, (state) => state.kind === 'downloading' && state.receivedBytes === 2048);
    store.cancel();
    store.download();
    store.cancel();
    store.download();
    await until(store, (state) => state.kind === 'downloading' && state.receivedBytes === 2048);
    // One download at a time touched the part: it holds what one server sent, from its start.
    store.cancel();
    await pause();
    expect(readFileSync(part())).toEqual(Buffer.from(BYTES.subarray(0, 2048)));
    expect(store.get()).toEqual({ kind: 'partial', receivedBytes: 2048 });
  });
});

describe('remove', () => {
  it('deletes the checked file and its record', async () => {
    const store = storeWith(server().hop);
    store.download();
    await until(store, kind('ready'));
    store.remove();
    expect(store.get()).toEqual({ kind: 'absent' });
    expect(store.path()).toBeNull();
    await onDisk(() => expect(existsSync(file())).toBe(false));
    expect(record.read()).toBeUndefined();
  });

  it('stops a download and deletes what arrived', async () => {
    const store = storeWith(server(() => ({ holdAt: 4096 })).hop);
    store.download();
    await until(store, (state) => state.kind === 'downloading' && state.receivedBytes === 4096);
    store.remove();
    store.remove();
    expect(store.get()).toEqual({ kind: 'absent' });
    await onDisk(() => expect(existsSync(part())).toBe(false));
    await pause();
    expect(store.get()).toEqual({ kind: 'absent' });
  });

  it('deletes what arrived though a download is asked for and stopped while the removal waits', async () => {
    const store = storeWith(server(() => ({ holdAt: 4096 })).hop);
    store.download();
    await until(store, (state) => state.kind === 'downloading' && state.receivedBytes === 4096);
    // The download that was stopped has not let go of the part yet when the next two requests come.
    store.remove();
    store.download();
    expect(store.get()).toEqual({ kind: 'waiting', receivedBytes: 0 });
    store.cancel();
    expect(store.get()).toEqual({ kind: 'absent' });
    await onDisk(() => expect(existsSync(part())).toBe(false));
    await pause();
    expect(store.get()).toEqual({ kind: 'absent' });
    expect(existsSync(part())).toBe(false);
  });

  it('stops the check of a file found at start, and deletes it', async () => {
    put(file(), BYTES);
    const store = storeWith(server().hop);
    expect(store.get()).toEqual({ kind: 'checking' });
    store.remove();
    expect(store.get()).toEqual({ kind: 'absent' });
    await onDisk(() => expect(existsSync(file())).toBe(false));
    await pause();
    expect(store.get()).toEqual({ kind: 'absent' });
  });

  it.skipIf(process.platform === 'win32')(
    'says the file is still ready when it cannot be deleted',
    async () => {
      const store = storeWith(server().hop);
      store.download();
      await until(store, kind('ready'));
      // A folder that may not be written to stands in for a file the system will not let go of.
      chmodSync(folder, 0o500);
      try {
        store.remove();
        expect(store.get()).toEqual({ kind: 'absent' });
        expect(await until(store, kind('ready'))).toEqual({ kind: 'ready' });
        expect(existsSync(file())).toBe(true);
        expect(readAiDocument(record.read()).checked.get(MODEL.id)?.sha256).toBe(SHA);
      } finally {
        chmodSync(folder, 0o700);
      }
    },
  );

  it('deletes a part, and then a download starts from nothing', async () => {
    put(part(), OTHER.subarray(0, 3000));
    const { hop, ranges } = server();
    const store = storeWith(hop);
    store.remove();
    store.download();
    await until(store, kind('ready'));
    expect(ranges).toEqual([null]);
  });

  it('says at once that the file is gone, and deletes nothing until whoever may have it open has let go', async () => {
    const store = storeWith(server().hop);
    store.download();
    await until(store, kind('ready'));
    const host = holder();
    store.remove(host.free);
    expect(store.get()).toEqual({ kind: 'absent' });
    expect(store.path()).toBeNull();
    await pause();
    expect(host.asked()).toBe(1);
    expect(existsSync(file())).toBe(true);
    expect(readAiDocument(record.read()).checked.get(MODEL.id)?.sha256).toBe(SHA);
    expect(store.get()).toEqual({ kind: 'absent' });
    host.letGo();
    await onDisk(() => expect(existsSync(file())).toBe(false));
    expect(record.read()).toBeUndefined();
  });

  it('deletes the file all the same when nobody can say whether it is open', async () => {
    const store = storeWith(server().hop);
    store.download();
    await until(store, kind('ready'));
    store.remove(() => Promise.reject(new Error('the host is gone')));
    await onDisk(() => expect(existsSync(file())).toBe(false));
    expect(store.get()).toEqual({ kind: 'absent' });
  });

  it('fetches the file anew only once the old one has gone', async () => {
    const { hop, ranges } = server();
    const store = storeWith(hop);
    store.download();
    await until(store, kind('ready'));
    ranges.length = 0;
    const host = holder();
    store.remove(host.free);
    store.download();
    expect(store.get()).toEqual({ kind: 'downloading', receivedBytes: 0 });
    await pause();
    // Nothing is asked of the server while the old file is still to be deleted.
    expect(ranges).toEqual([]);
    expect(existsSync(file())).toBe(true);
    host.letGo();
    await until(store, kind('ready'));
    expect(ranges).toEqual([null]);
    expect(existsSync(file())).toBe(true);
  });
});

describe('confirm', () => {
  it('says yes at once for the file as it was checked', async () => {
    const store = storeWith(server().hop);
    store.download();
    await until(store, kind('ready'));
    expect(await store.confirm()).toBe(true);
    expect(store.get()).toEqual({ kind: 'ready' });
  });

  it('hashes the file again when its time changed, and keeps it when it still is the pinned file', async () => {
    const store = storeWith(server().hop);
    store.download();
    await until(store, kind('ready'));
    const later = new Date(Date.now() + 60_000);
    utimesSync(file(), later, later);
    const seen: FileState['kind'][] = [];
    store.subscribe((state) => seen.push(state.kind));
    expect(await store.confirm()).toBe(true);
    expect(seen).toEqual(['checking', 'ready']);
    expect(readAiDocument(record.read()).checked.get(MODEL.id)?.mtimeMs).toBe(
      statSync(file()).mtimeMs,
    );
  });

  it('deletes a file that was changed into another, and says no', async () => {
    const store = storeWith(server().hop);
    store.download();
    await until(store, kind('ready'));
    writeFileSync(file(), OTHER);
    expect(await store.confirm()).toBe(false);
    expect(store.get()).toEqual({ kind: 'absent' });
    expect(store.path()).toBeNull();
    expect(existsSync(file())).toBe(false);
  });

  it('says no unless the file is ready', async () => {
    expect(await storeWith(server().hop).confirm()).toBe(false);
  });

  it('says no when the file is removed while it is checked', async () => {
    const store = storeWith(server().hop);
    store.download();
    await until(store, kind('ready'));
    const later = new Date(Date.now() + 60_000);
    utimesSync(file(), later, later);
    const answer = store.confirm();
    store.remove();
    expect(await answer).toBe(false);
    expect(store.get()).toEqual({ kind: 'absent' });
  });
});

describe('unchanged', () => {
  it('says yes for the file as it was checked, without hashing or changing anything', async () => {
    const store = storeWith(server().hop);
    store.download();
    await until(store, kind('ready'));
    const seen: FileState['kind'][] = [];
    store.subscribe((state) => seen.push(state.kind));
    expect(store.unchanged()).toBe(true);
    expect(seen).toEqual([]);
  });

  it('says no once the time of the file is another, and leaves the looking to confirm', async () => {
    const store = storeWith(server().hop);
    store.download();
    await until(store, kind('ready'));
    const later = new Date(Date.now() + 60_000);
    utimesSync(file(), later, later);
    expect(store.unchanged()).toBe(false);
    // It only says so: the file is still called ready until somebody has it looked into.
    expect(store.get()).toEqual({ kind: 'ready' });
    expect(await store.confirm()).toBe(true);
    expect(store.unchanged()).toBe(true);
  });

  it('says no once the file is gone from the disk', async () => {
    const store = storeWith(server().hop);
    store.download();
    await until(store, kind('ready'));
    rmSync(file());
    expect(store.unchanged()).toBe(false);
  });

  it('says no unless the file is ready, and after the store is closed', async () => {
    expect(storeWith(server().hop).unchanged()).toBe(false);
    const store = storeWith(server().hop);
    store.download();
    await until(store, kind('ready'));
    store.close();
    expect(store.unchanged()).toBe(false);
  });
});

describe('close', () => {
  it('stops the download, keeps the part, and changes nothing afterwards', async () => {
    const { hop } = server(() => ({ holdAt: 3072 }));
    const store = storeWith(hop);
    store.download();
    await until(store, (state) => state.kind === 'downloading' && state.receivedBytes === 3072);
    store.close();
    store.remove();
    store.download();
    await pause();
    expect(store.get()).toEqual({ kind: 'downloading', receivedBytes: 3072 });
    expect(statSync(part()).size).toBe(3072);
    expect(storeWith(server().hop).get()).toEqual({ kind: 'partial', receivedBytes: 3072 });
  });

  it('deletes in that very step a file it was to remove once somebody had let go of it', async () => {
    const store = storeWith(server().hop);
    store.download();
    await until(store, kind('ready'));
    put(part(), OTHER.subarray(0, 100));
    const host = holder();
    store.remove(host.free);
    await pause();
    expect(existsSync(file())).toBe(true);
    store.close();
    // Not a moment later: a browser that quits runs nothing that still waits.
    expect(existsSync(file())).toBe(false);
    expect(existsSync(part())).toBe(false);
    host.letGo();
    await pause();
    expect(store.get()).toEqual({ kind: 'absent' });
    expect(storeWith(server().hop).get()).toEqual({ kind: 'absent' });
  });

  it('deletes nothing as it closes when no removal is still under way', async () => {
    const store = storeWith(server().hop);
    store.download();
    await until(store, kind('ready'));
    store.remove();
    await onDisk(() => expect(existsSync(file())).toBe(false));
    // The removal has ended. What was fetched since is the model's file, and stays.
    store.download();
    await until(store, kind('ready'));
    store.close();
    expect(existsSync(file())).toBe(true);
    expect(storeWith(server().hop).get()).toEqual({ kind: 'ready' });
  });
});

describe('several models, one line for fetching and one for hashing', () => {
  /** A second model with the same bytes under another name: what is pinned is the bytes. */
  const SECOND: CatalogueModel = {
    ...MODEL,
    id: 'fieldwork-second',
    name: 'Fieldwork Second',
    file: 'fieldwork-second.gguf',
  };
  const secondFile = (): string => path.join(folder, SECOND.file);
  const secondPart = (): string => `${secondFile()}.part`;

  /** A server that answers no request until the test opens it, and the requests it was sent. */
  function heldServer() {
    let open: () => void = () => undefined;
    const opened = new Promise<void>((resolve) => {
      open = resolve;
    });
    const inner = server();
    const hop: Hop = async (url, request) => {
      await Promise.race([
        opened,
        new Promise((_, reject) =>
          request.signal.addEventListener('abort', () => reject(new Error('net::ERR_ABORTED'))),
        ),
      ]);
      return inner.hop(url, request);
    };
    return { hop, ranges: inner.ranges, open: () => open() };
  }

  /** A job in a line that ends when the test says so. */
  function heldJob() {
    let end: () => void = () => undefined;
    const done = new Promise<void>((resolve) => {
      end = resolve;
    });
    return { job: () => done, end: () => end() };
  }

  it('fetches one file at a time: a second download says that it waits, and begins when the first has arrived', async () => {
    const lines = createModelLines();
    const slow = heldServer();
    const quick = server();
    put(secondPart(), BYTES.subarray(0, 2048));
    const first = storeWith(slow.hop, { lines });
    const second = storeWith(quick.hop, { lines, model: SECOND });
    expect(second.get()).toEqual({ kind: 'partial', receivedBytes: 2048 });

    first.download();
    // The line was free: nothing is said of waiting, not even for an instant.
    expect(first.get()).toEqual({ kind: 'downloading', receivedBytes: 0 });
    const seen: FileState['kind'][] = [];
    second.subscribe((state) => seen.push(state.kind));
    second.download();
    // What an earlier try kept of it is still said.
    expect(second.get()).toEqual({ kind: 'waiting', receivedBytes: 2048 });
    await pause();
    expect(second.get()).toEqual({ kind: 'waiting', receivedBytes: 2048 });
    expect(quick.ranges).toEqual([]);
    expect(second.path()).toBeNull();

    slow.open();
    expect(await until(first, kind('ready'))).toEqual({ kind: 'ready' });
    expect(await until(second, kind('ready'))).toEqual({ kind: 'ready' });
    // It went on from its part, once, and said each step on the way.
    expect(quick.ranges).toEqual(['bytes=2048-']);
    expect(seen[0]).toBe('waiting');
    expect(seen[1]).toBe('downloading');
    expect(seen.at(-2)).toBe('checking');
    expect(seen.at(-1)).toBe('ready');
    expect(new Uint8Array(readFileSync(secondFile()))).toEqual(BYTES);
    // Both lines are free again, once the last job has tidied up after itself.
    await vi.waitFor(() => expect(lines.fetch.idle() && lines.hash.idle()).toBe(true));
  });

  it('stops a download that waits: it keeps its part, leaves the line, and can be asked for again', async () => {
    const lines = createModelLines();
    const slow = heldServer();
    const quick = server();
    put(secondPart(), BYTES.subarray(0, 2048));
    const first = storeWith(slow.hop, { lines });
    const second = storeWith(quick.hop, { lines, model: SECOND });
    first.download();
    second.download();
    expect(second.get().kind).toBe('waiting');

    second.cancel();
    expect(second.get()).toEqual({ kind: 'partial', receivedBytes: 2048 });
    slow.open();
    await until(first, kind('ready'));
    await pause();
    // Its turn never came.
    expect(quick.ranges).toEqual([]);
    expect(second.get()).toEqual({ kind: 'partial', receivedBytes: 2048 });
    expect(statSync(secondPart()).size).toBe(2048);

    second.download();
    expect(second.get()).toEqual({ kind: 'downloading', receivedBytes: 2048 });
    await until(second, kind('ready'));
    expect(quick.ranges).toEqual(['bytes=2048-']);
  });

  it('fetches a file once that was asked for, stopped and asked for again while it waited', async () => {
    const lines = createModelLines();
    const slow = heldServer();
    const quick = server();
    const first = storeWith(slow.hop, { lines });
    const second = storeWith(quick.hop, { lines, model: SECOND });
    first.download();
    second.download();
    second.cancel();
    expect(second.get()).toEqual({ kind: 'absent' });
    second.download();
    expect(second.get()).toEqual({ kind: 'waiting', receivedBytes: 0 });

    slow.open();
    await until(second, kind('ready'));
    expect(quick.ranges).toEqual([null]);
  });

  it('removes what is there of a file that waits, without waiting for the download before it', async () => {
    const lines = createModelLines();
    const slow = heldServer();
    const quick = server();
    put(secondPart(), BYTES.subarray(0, 2048));
    const first = storeWith(slow.hop, { lines });
    const second = storeWith(quick.hop, { lines, model: SECOND });
    first.download();
    second.download();

    second.remove();
    expect(second.get()).toEqual({ kind: 'absent' });
    // The first download is still held: the part goes all the same.
    await onDisk(() => expect(existsSync(secondPart())).toBe(false));
    expect(first.get()).toEqual({ kind: 'downloading', receivedBytes: 0 });
    slow.open();
    await until(first, kind('ready'));
    await pause();
    expect(quick.ranges).toEqual([]);
    expect(second.get()).toEqual({ kind: 'absent' });
  });

  it('lets go of the line when the browser quits while a download waits', async () => {
    const lines = createModelLines();
    const slow = heldServer();
    const quick = server();
    const first = storeWith(slow.hop, { lines });
    const second = storeWith(quick.hop, { lines, model: SECOND });
    first.download();
    second.download();
    second.close();
    slow.open();
    await until(first, kind('ready'));
    await pause();
    expect(quick.ranges).toEqual([]);
    await vi.waitFor(() => expect(lines.fetch.idle()).toBe(true));
  });

  it('hashes one file at a time, in the order the files were taken up', async () => {
    const lines = createModelLines();
    const held = heldJob();
    void lines.hash.run(new AbortController().signal, held.job);
    put(file(), BYTES);
    put(secondFile(), BYTES);
    const first = storeWith(server().hop, { lines });
    const second = storeWith(server().hop, { lines, model: SECOND });
    const order: string[] = [];
    first.subscribe((state) => order.push(`first ${state.kind}`));
    second.subscribe((state) => order.push(`second ${state.kind}`));
    await pause();
    // Neither is read while the line is taken, and neither may be used.
    expect(first.get()).toEqual({ kind: 'checking' });
    expect(second.get()).toEqual({ kind: 'checking' });
    expect(readAiDocument(record.read()).checked.size).toBe(0);

    held.end();
    await until(second, kind('ready'));
    expect(order).toEqual(['first ready', 'second ready']);
    await vi.waitFor(() => expect(lines.hash.idle()).toBe(true));
  });

  it('keeps no hash waiting for a download: a file is checked while another model’s is fetched', async () => {
    const lines = createModelLines();
    const slow = heldServer();
    put(secondFile(), BYTES);
    const first = storeWith(slow.hop, { lines });
    first.download();
    // A whole file found at the start is hashed, and one whose time has changed is hashed again.
    const second = storeWith(server().hop, { lines, model: SECOND });
    expect(await until(second, kind('ready'))).toEqual({ kind: 'ready' });
    const later = new Date(Date.now() + 60_000);
    utimesSync(secondFile(), later, later);
    expect(second.unchanged()).toBe(false);
    expect(await second.confirm()).toBe(true);
    expect(first.get()).toEqual({ kind: 'downloading', receivedBytes: 0 });
    slow.open();
    await until(first, kind('ready'));
  });

  it('answers no for a file whose second look is stopped while it waits to be hashed', async () => {
    const lines = createModelLines();
    const store = storeWith(server().hop, { lines });
    store.download();
    await until(store, kind('ready'));
    const later = new Date(Date.now() + 60_000);
    utimesSync(file(), later, later);
    const held = heldJob();
    void lines.hash.run(new AbortController().signal, held.job);

    const answer = store.confirm();
    expect(store.get()).toEqual({ kind: 'checking' });
    await pause();
    expect(store.get()).toEqual({ kind: 'checking' });
    store.remove();
    // The answer does not wait for the line: the look left it.
    expect(await answer).toBe(false);
    expect(store.get()).toEqual({ kind: 'absent' });
    await onDisk(() => expect(existsSync(file())).toBe(false));
    held.end();
  });

  it('hashes what a download brought in the line for hashing, and lets the next download begin meanwhile', async () => {
    const lines = createModelLines();
    const held = heldJob();
    void lines.hash.run(new AbortController().signal, held.job);
    const first = storeWith(server().hop, { lines });
    const second = storeWith(server().hop, { lines, model: SECOND });
    first.download();
    second.download();
    expect(second.get().kind).toBe('waiting');
    // Both arrive, one after the other, while nothing can be hashed.
    await until(first, kind('checking'));
    await until(second, kind('checking'));
    await pause();
    expect(first.get()).toEqual({ kind: 'checking' });
    expect(second.get()).toEqual({ kind: 'checking' });
    expect(lines.fetch.idle()).toBe(true);

    held.end();
    expect(await until(first, kind('ready'))).toEqual({ kind: 'ready' });
    expect(await until(second, kind('ready'))).toEqual({ kind: 'ready' });
  });
});
