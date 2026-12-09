import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { modelFile } from '../../testing/gguf';
import type { Timers } from '../ipc/throttle';
import { createMemoryStorage } from '../persistence/memory-storage';
import type { JsonFile } from '../services';
import { readAiDocument } from './ai-document';
import type { FileState } from './ai-state';
import type { AddedModel } from './catalogue';
import type { ModelFileFacts } from './gguf-rules';
import { createModelLines, type ModelLines } from './job-line';
import type { ModelStore } from './model-store';
import type { Clone } from './own-files';
import { createOwnStore, type OwnStoreDeps } from './own-store';

const root = mkdtempSync(path.join(os.tmpdir(), 'oriel-own-store-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const MEMORY = 16 * 1024 ** 3;
/** Where a file's rights keep its owner from reading it: not on Windows, and not for the system's own user. */
const rightsHold = process.platform !== 'win32' && process.getuid?.() !== 0;

const BYTES = modelFile();
const FACTS: ModelFileFacts = { architecture: 'llama', format: 'plain', contextTokens: 4096 };
/** The same header, other weights. */
const OTHER = (() => {
  const bytes = new Uint8Array(BYTES);
  bytes[bytes.length - 1] = 0x5a;
  return bytes;
})();
/** A model of 12 MB: three pieces to a copy. */
const LARGE = modelFile({
  tensors: [{ name: 'token_embd.weight', dimensions: [3 * 1024 * 1024], type: 0 }],
});

const MODEL: AddedModel = {
  id: 'own-0123abcd',
  name: 'my-model.gguf',
  sizeBytes: BYTES.length,
  format: 'plain',
  contextTokens: 4096,
  origin: 'added',
};

let home: string;
let folder: string;
let source: string;
let record: JsonFile;
let count = 0;
const open: ModelStore[] = [];

beforeEach(() => {
  for (const each of open.splice(0)) {
    each.close();
  }
  home = path.join(root, `case-${++count}`);
  folder = path.join(home, 'models');
  source = path.join(home, 'theirs', 'my-model.gguf');
  mkdirSync(path.dirname(source), { recursive: true });
  writeFileSync(source, BYTES);
  record = createMemoryStorage().file('ai');
});

const file = (): string => path.join(folder, 'own-0123abcd.gguf');
const names = (): string[] => (existsSync(folder) ? readdirSync(folder).sort() : []);
const listed = (): readonly string[] => readAiDocument(record.read()).added.map(({ id }) => id);

function storeWith(change: Partial<OwnStoreDeps> = {}): ModelStore {
  const store = createOwnStore({
    model: MODEL,
    folder,
    record,
    memoryBytes: MEMORY,
    freeBytes: () => undefined,
    ...change,
  });
  open.push(store);
  return store;
}

/** A store of a file that is added now, from the person's file. */
const adding = (change: Partial<OwnStoreDeps> = {}): ModelStore =>
  storeWith({ adding: { source, facts: FACTS }, ...change });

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

/** Every state the store goes through from now on. */
function states(store: ModelStore): FileState[] {
  const seen: FileState[] = [store.get()];
  store.subscribe((state) => seen.push(state));
  return seen;
}

/** Gives the store time to do something it should not do. */
const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50));
/** Waits until the disk is as `expected` says. */
const onDisk = (expected: () => void): Promise<void> =>
  vi.waitFor(expected, { timeout: 5000, interval: 10 });
/** Long enough for a disk that keeps its times by the clock's tick to give the next change another time. */
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 30));

/** A store whose file was added and is ready, and a second store that finds what the first left. */
async function added(): Promise<void> {
  const first = adding();
  await until(first, kind('ready'));
  first.close();
}

/** A clone that waits until the test lets it go, or until it is stopped. `stopped`: whether it was. */
function heldClone(): {
  readonly clone: Clone;
  readonly began: Promise<void>;
  release(): void;
  stopped(): boolean;
} {
  let release = (): void => undefined;
  let begun = (): void => undefined;
  let stopped = false;
  const began = new Promise<void>((resolve) => {
    begun = resolve;
  });
  const clone: Clone = (from, to, signal) =>
    new Promise<void>((resolve, reject) => {
      begun();
      release = () => {
        writeFileSync(to, readFileSync(from));
        resolve();
      };
      signal.addEventListener('abort', () => {
        stopped = true;
        reject(new Error('stopped'));
      });
    });
  return { clone, began, release: () => release(), stopped: () => stopped };
}

/** Takes the line every model's file is hashed in, until the test lets go of it. */
function hold(lines: ModelLines): () => void {
  let free = (): void => undefined;
  void lines.hash.run(
    new AbortController().signal,
    () =>
      new Promise<void>((resolve) => {
        free = resolve;
      }),
  );
  return () => free();
}

/** Lines of which something else holds the one for hashes. */
function heldLine(): { readonly lines: ModelLines; free(): void } {
  const lines = createModelLines();
  return { lines, free: hold(lines) };
}

describe('a file that is added now', () => {
  it('is copied, checked and then ready, and listed only then', async () => {
    const store = adding();
    const seen = states(store);
    expect(store.get()).toEqual({ kind: 'copying', receivedBytes: 0 });
    expect(store.path()).toBeNull();
    expect(store.unchanged()).toBe(false);
    expect(await store.confirm()).toBe(false);
    expect(listed()).toEqual([]);
    await until(store, kind('ready'));
    expect(seen.map((state) => state.kind)).toEqual(['copying', 'copying', 'checking', 'ready']);
    expect(seen[1]).toEqual({ kind: 'copying', receivedBytes: BYTES.length });
    expect(store.path()).toBe(file());
    expect(store.unchanged()).toBe(true);
    expect(await store.confirm()).toBe(true);
    expect(listed()).toEqual(['own-0123abcd']);
    expect(readAiDocument(record.read()).added[0]?.sha256).toBe(sha(BYTES));
    expect(readFileSync(file()).equals(BYTES)).toBe(true);
    expect(store.model).toBe(MODEL);
  });

  it('says how far the copy is, at most ten times a second', async () => {
    writeFileSync(source, LARGE);
    const store = adding({ model: { ...MODEL, sizeBytes: LARGE.length } });
    const seen = states(store);
    await until(store, kind('ready'));
    const copied = seen.filter(kind('copying'));
    // The first piece is said at once. What comes within the tenth of a second after it waits, and is
    // dropped when the copy is whole first: being checked is said in its place.
    expect(copied[0]).toEqual({ kind: 'copying', receivedBytes: 0 });
    expect(copied[1]).toEqual({ kind: 'copying', receivedBytes: 4 * 1024 * 1024 });
    for (const state of copied) {
      expect(state.kind === 'copying' && state.receivedBytes <= LARGE.length).toBe(true);
    }
    expect(seen.at(-2)).toEqual({ kind: 'checking' });
    expect(seen.at(-1)).toEqual({ kind: 'ready' });
  });

  it('shows no progress that comes after the copy was said to be checked', async () => {
    // A clock that stands still, and timers the test runs itself: every piece after the first waits for one.
    const late: (() => void)[] = [];
    const timers: Timers = {
      now: () => 0,
      setTimeout: (run) => late.push(run),
      clearTimeout: () => undefined,
    };
    writeFileSync(source, LARGE);
    const store = adding({ model: { ...MODEL, sizeBytes: LARGE.length }, timers });
    const seen = states(store);
    await until(store, kind('ready'));
    // The progress that was still to be shown has its turn now, long after it was true.
    expect(late).toHaveLength(1);
    for (const run of late) {
      run();
    }
    expect(seen).toEqual([
      { kind: 'copying', receivedBytes: 0 },
      { kind: 'copying', receivedBytes: 4 * 1024 * 1024 },
      { kind: 'checking' },
      { kind: 'ready' },
    ]);
  });

  it('says why a copy failed, and lists nothing', async () => {
    writeFileSync(source, BYTES.subarray(0, BYTES.length - 1));
    const store = adding();
    expect(await until(store, kind('failed'))).toEqual({
      kind: 'failed',
      reason: 'mismatch',
      receivedBytes: 0,
    });
    expect(store.path()).toBeNull();
    expect(names()).toEqual([]);
    expect(listed()).toEqual([]);

    writeFileSync(source, BYTES);
    const full = storeWith({
      adding: { source, facts: FACTS },
      model: { ...MODEL, id: 'own-00000002' },
      freeBytes: () => 0,
    });
    expect(await until(full, kind('failed'))).toEqual({
      kind: 'failed',
      reason: 'space',
      receivedBytes: 0,
    });
    // Nothing brings it back: there is nothing to fetch, and Oriel has only its copy.
    full.download();
    await pause();
    expect(full.get().kind).toBe('failed');
  });

  it('waits for its turn in the line every model’s file is hashed in', async () => {
    const { lines, free } = heldLine();
    const store = adding({ lines });
    await pause();
    expect(store.get()).toEqual({ kind: 'copying', receivedBytes: 0 });
    expect(names()).toEqual([]);
    free();
    await until(store, kind('ready'));
  });

  it('stops when it is cancelled, and nothing of the copy is kept', async () => {
    const { clone, began, stopped } = heldClone();
    const store = adding({ clone });
    await began;
    store.cancel();
    expect(store.get()).toEqual({ kind: 'absent' });
    // The copy is not left to run to its end first.
    expect(stopped()).toBe(true);
    await pause();
    expect(names()).toEqual([]);
    expect(listed()).toEqual([]);
    expect(store.get()).toEqual({ kind: 'absent' });
    expect(readFileSync(source).equals(BYTES)).toBe(true);
  });

  it('is cancelled while it waits in the line, and then never copied', async () => {
    const { lines, free } = heldLine();
    const store = adding({ lines });
    store.cancel();
    expect(store.get()).toEqual({ kind: 'absent' });
    free();
    await pause();
    expect(names()).toEqual([]);
    expect(listed()).toEqual([]);
  });

  it('is removed in the middle of its copy as well', async () => {
    const { clone, began, stopped } = heldClone();
    const store = adding({ clone });
    await began;
    store.remove();
    expect(store.get()).toEqual({ kind: 'absent' });
    expect(stopped()).toBe(true);
    await pause();
    expect(names()).toEqual([]);
    expect(listed()).toEqual([]);
  });

  it('says nothing of how a copy ended that was removed meanwhile', async () => {
    // The disk is asked for its room in the middle of the add: the person removes the model right then, and
    // the add ends a moment later for a reason of its own.
    const held: { store?: ModelStore } = {};
    held.store = adding({
      freeBytes: () => {
        held.store?.remove();
        return 0;
      },
    });
    const seen = states(held.store);
    await pause();
    expect(seen).toEqual([{ kind: 'copying', receivedBytes: 0 }, { kind: 'absent' }]);
    expect(names()).toEqual([]);
    expect(listed()).toEqual([]);
  });

  it('is left as it is when the browser quits: nothing is said after that', async () => {
    const { clone, began, release } = heldClone();
    const store = adding({ clone });
    await began;
    const seen = states(store);
    store.close();
    release();
    await pause();
    expect(seen).toEqual([{ kind: 'copying', receivedBytes: 0 }]);
    expect(listed()).toEqual([]);
    expect(store.path()).toBeNull();
    // Requests that come after the quit do nothing.
    store.remove();
    store.cancel();
    expect(await store.confirm()).toBe(false);
    expect(store.get()).toEqual({ kind: 'copying', receivedBytes: 0 });
  });
});

describe('a file the document lists', () => {
  it('is ready when its copy is as it was hashed, and nothing is hashed for that', async () => {
    await added();
    const store = storeWith();
    expect(store.get()).toEqual({ kind: 'ready' });
    expect(store.path()).toBe(file());
    expect(store.unchanged()).toBe(true);
  });

  it('is hashed again when its copy is not as it was, before anybody may use it', async () => {
    await added();
    await tick();
    utimesSync(file(), new Date(), new Date());
    const store = storeWith();
    expect(store.get()).toEqual({ kind: 'checking' });
    expect(store.path()).toBeNull();
    await until(store, kind('ready'));
    expect(store.unchanged()).toBe(true);
  });

  it('waits for its turn in the line before it is hashed again', async () => {
    await added();
    await tick();
    utimesSync(file(), new Date(), new Date());
    const { lines, free } = heldLine();
    const store = storeWith({ lines });
    await pause();
    expect(store.get()).toEqual({ kind: 'checking' });
    free();
    await until(store, kind('ready'));
  });

  it.runIf(rightsHold)(
    'says that the disk failed when its copy cannot be read to be hashed again',
    async () => {
      await added();
      // Other rights are a change to the file, so it is hashed again, and nobody can open it for that.
      chmodSync(file(), 0o000);
      const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        const store = storeWith();
        expect(store.get()).toEqual({ kind: 'checking' });
        expect(await until(store, kind('failed'))).toEqual({
          kind: 'failed',
          reason: 'disk',
          receivedBytes: 0,
        });
        expect(store.path()).toBeNull();
        // The model stays listed, and so does its copy: the person removes it, or the disk comes back.
        expect(listed()).toEqual(['own-0123abcd']);
        expect(names()).toEqual(['own-0123abcd.gguf']);
        // Only the disk's code is logged, never where the file is.
        expect(logged.mock.calls).toEqual([
          ["Oriel: an added model's file could not be checked:", 'EACCES'],
        ]);
      } finally {
        logged.mockRestore();
        chmodSync(file(), 0o600);
      }
    },
  );

  it('loses a copy that hashes to something else, and stays listed without one', async () => {
    await added();
    writeFileSync(file(), OTHER);
    const store = storeWith();
    expect(store.get()).toEqual({ kind: 'checking' });
    expect(await until(store, kind('absent'))).toEqual({ kind: 'absent' });
    expect(existsSync(file())).toBe(false);
    expect(listed()).toEqual(['own-0123abcd']);
    expect(store.path()).toBeNull();
  });

  it('is absent when its copy is gone, and nothing brings it back', async () => {
    await added();
    rmSync(file());
    const store = storeWith();
    expect(store.get()).toEqual({ kind: 'absent' });
    store.download();
    store.cancel();
    await pause();
    expect(store.get()).toEqual({ kind: 'absent' });
    expect(listed()).toEqual(['own-0123abcd']);
    // The file it was added from is not looked for.
    expect(names()).toEqual([]);
  });

  it('is nothing to a store of a model the document does not list', () => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(file(), BYTES);
    const store = storeWith();
    expect(store.get()).toEqual({ kind: 'absent' });
    expect(existsSync(file())).toBe(true);
  });
});

describe('confirm', () => {
  it('hashes a copy again that was touched, and takes it when it is still the one', async () => {
    const store = adding();
    await until(store, kind('ready'));
    await tick();
    utimesSync(file(), new Date(), new Date());
    expect(store.unchanged()).toBe(false);
    const seen = states(store);
    expect(await store.confirm()).toBe(true);
    expect(seen.map((state) => state.kind)).toEqual(['ready', 'checking', 'ready']);
    expect(store.unchanged()).toBe(true);
  });

  it('says no to a copy that was changed, and deletes it', async () => {
    const store = adding();
    await until(store, kind('ready'));
    writeFileSync(file(), OTHER);
    expect(await store.confirm()).toBe(false);
    expect(store.get()).toEqual({ kind: 'absent' });
    expect(existsSync(file())).toBe(false);
    expect(store.path()).toBeNull();
  });

  it('hashes again in the line every model’s file is hashed in', async () => {
    const lines = createModelLines();
    const store = adding({ lines });
    await until(store, kind('ready'));
    await tick();
    utimesSync(file(), new Date(), new Date());
    const free = hold(lines);
    let answered: boolean | null = null;
    const confirmed = store.confirm().then((ok) => {
      answered = ok;
      return ok;
    });
    await pause();
    expect(store.get()).toEqual({ kind: 'checking' });
    expect(answered).toBeNull();
    free();
    expect(await confirmed).toBe(true);
  });

  it('says no once the browser quits, and takes no copy for unchanged', async () => {
    const store = adding();
    await until(store, kind('ready'));
    expect(store.unchanged()).toBe(true);
    store.close();
    expect(store.unchanged()).toBe(false);
    expect(await store.confirm()).toBe(false);
    expect(store.get()).toEqual({ kind: 'ready' });
  });

  it('says no when a later request overtook it', async () => {
    const store = adding();
    await until(store, kind('ready'));
    await tick();
    utimesSync(file(), new Date(), new Date());
    const confirmed = store.confirm();
    store.remove();
    expect(await confirmed).toBe(false);
    expect(store.get()).toEqual({ kind: 'absent' });
  });
});

describe('remove', () => {
  it('deletes the copy and takes the model off the list, and leaves the person’s file', async () => {
    const store = adding();
    await until(store, kind('ready'));
    store.remove();
    expect(store.get()).toEqual({ kind: 'absent' });
    expect(store.path()).toBeNull();
    // The copy is still there for a moment, as it was hashed: it is nobody's model any more all the same.
    expect(store.unchanged()).toBe(false);
    expect(await store.confirm()).toBe(false);
    await onDisk(() => expect(names()).toEqual([]));
    expect(record.read()).toBeUndefined();
    expect(readFileSync(source).equals(BYTES)).toBe(true);
  });

  it('leaves a ready model alone when it is only told to cancel', async () => {
    const store = adding();
    await until(store, kind('ready'));
    store.cancel();
    await pause();
    expect(store.get()).toEqual({ kind: 'ready' });
    expect(names()).toEqual(['own-0123abcd.gguf']);
    expect(listed()).toEqual(['own-0123abcd']);
  });

  it('takes the model off the list at once, and deletes the copy only when whoever may have it open has let go', async () => {
    const store = adding();
    await until(store, kind('ready'));
    let asked = 0;
    let letGo = (): void => undefined;
    const open = new Promise<void>((resolve) => {
      letGo = resolve;
    });
    store.remove(() => {
      asked += 1;
      return open;
    });
    expect(store.get()).toEqual({ kind: 'absent' });
    await pause();
    expect(asked).toBe(1);
    // A browser that quits now leaves a copy that no model has: it is swept when Oriel next starts.
    expect(listed()).toEqual([]);
    expect(names()).toEqual(['own-0123abcd.gguf']);
    letGo();
    await onDisk(() => expect(names()).toEqual([]));
    expect(record.read()).toBeUndefined();
  });

  it('deletes the copy all the same when nobody can say whether it is open', async () => {
    const store = adding();
    await until(store, kind('ready'));
    store.remove(() => Promise.reject(new Error('the host is gone')));
    await onDisk(() => expect(names()).toEqual([]));
    expect(listed()).toEqual([]);
  });
});
