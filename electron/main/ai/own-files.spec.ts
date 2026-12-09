import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { modelFile, text } from '../../testing/gguf';
import { createMemoryStorage } from '../persistence/memory-storage';
import type { JsonFile } from '../services';
import { addedRecords, readAiDocument } from './ai-document';
import type { AddedModel } from './catalogue';
import type { ModelFileFacts } from './gguf-rules';
import {
  type AddEnd,
  type AddProgress,
  type Clone,
  cloneFor,
  createOwnFiles,
  type OwnFiles,
  type OwnFilesDeps,
  readModelHead,
  sweepOwnFiles,
} from './own-files';
import type { AddedRecord } from './own-models';

/**
 * What `judgeModelFile` does besides judging, when a test says so: the one moment between the look into a
 * copy's header and its hash that a test can reach.
 */
const hooks = vi.hoisted(() => ({ judged: null as (() => void) | null }));
vi.mock('./gguf-rules', async (original) => {
  const real = await original<typeof import('./gguf-rules')>();
  return {
    ...real,
    judgeModelFile: (...given: Parameters<typeof real.judgeModelFile>) => {
      const verdict = real.judgeModelFile(...given);
      hooks.judged?.();
      return verdict;
    },
  };
});

const root = mkdtempSync(path.join(os.tmpdir(), 'oriel-own-files-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const sha = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');
const GIB = 1024 ** 3;
const MEMORY = 16 * GIB;
const posix = process.platform !== 'win32';

/**
 * A folder on another disk than the tests' own, where this computer has one that anybody may write to: Linux
 * keeps one in memory. A Mac has none, and the test that needs one runs on Linux alone.
 */
const otherDisk = ((): string | null => {
  const shared = '/dev/shm';
  try {
    return statSync(shared).isDirectory() && statSync(shared).dev !== statSync(root).dev
      ? shared
      : null;
  } catch {
    return null;
  }
})();

/** A model as small as one can be: no template, so plain text, and a conversation of 4,096 tokens. */
const BYTES = modelFile();
const FACTS: ModelFileFacts = { architecture: 'llama', format: 'plain', contextTokens: 4096 };
/** A file of the same length whose header says something else: a conversation of 8,192 tokens. */
const OTHER_FACTS = modelFile({ contextLength: 8192 });
/** A file of the same length and the same header, with other weights. */
const OTHER_WEIGHTS = (() => {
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

beforeEach(() => {
  hooks.judged = null;
  home = path.join(root, `case-${++count}`);
  folder = path.join(home, 'models');
  // The person's own file, somewhere of their own.
  source = path.join(home, 'theirs', 'my-model.gguf');
  put(source, BYTES);
  record = createMemoryStorage().file('ai');
});

const file = (): string => path.join(folder, 'own-0123abcd.gguf');
const part = (): string => `${file()}.part`;
const live = (): AbortSignal => new AbortController().signal;

function put(where: string, bytes: Uint8Array): void {
  mkdirSync(path.dirname(where), { recursive: true });
  writeFileSync(where, bytes);
}

function filesWith(change: Partial<OwnFilesDeps> = {}): OwnFiles {
  return createOwnFiles({ folder, model: MODEL, record, memoryBytes: MEMORY, ...change });
}

/** What `add` said while it worked. */
interface Said {
  readonly copied: number[];
  checking: number;
  readonly progress: AddProgress;
}
function listener(change: Partial<AddProgress> = {}): Said {
  const said: Said = {
    copied: [],
    checking: 0,
    progress: {
      copied(bytes) {
        said.copied.push(bytes);
        change.copied?.(bytes);
      },
      checking() {
        said.checking += 1;
        change.checking?.();
      },
    },
  };
  return said;
}

/** Adds the person's file with nothing in the way. */
async function add(
  files = filesWith(),
  said = listener(),
  signal = live(),
  facts = FACTS,
): Promise<AddEnd> {
  return files.add(source, facts, signal, said.progress);
}

const listed = (): readonly AddedRecord[] => readAiDocument(record.read()).added;
const names = (): string[] => (existsSync(folder) ? readdirSync(folder).sort() : []);

/** Long enough for a disk that keeps its times by the clock's tick to give the next change another time. */
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 30));
/** A time long past, so that the next write is at another time whatever the disk's clock counts in. */
const LONG_AGO = new Date(Date.UTC(2026, 0, 1));

/** A clone as a disk makes one, for a test: the same bytes, with the rights the original has. */
const copies: Clone = async (from, to) => {
  copyFileSync(from, to);
};

describe('readModelHead', () => {
  it('says what a model file is, by its header, and how long it is', async () => {
    expect(await readModelHead(source, MEMORY)).toEqual({
      kind: 'model',
      facts: FACTS,
      sizeBytes: BYTES.length,
    });
    put(source, OTHER_FACTS);
    expect(await readModelHead(source, MEMORY)).toMatchObject({
      facts: { ...FACTS, contextTokens: 8192 },
    });
  });

  it('reads the model the tests run', async () => {
    const stories = path.resolve(__dirname, '../../../e2e/fixtures/models/stories260K.gguf');
    expect(await readModelHead(stories, MEMORY)).toEqual({
      kind: 'model',
      facts: { architecture: 'llama', format: 'plain', contextTokens: 2048 },
      sizeBytes: 1_185_376,
    });
  });

  it.runIf(posix)('reads a file through a link: some tools keep their models so', async () => {
    const link = path.join(home, 'linked.gguf');
    symlinkSync(source, link);
    expect(await readModelHead(link, MEMORY)).toMatchObject({ kind: 'model', facts: FACTS });
  });

  it('reads on when a header is longer than what is read first', async () => {
    // Eighteen megabytes of entries before the first tensor: more than the first read holds.
    const long = modelFile({
      more: Array.from(
        { length: 18 },
        (_, at) => [`filler.text_${at}`, text('x'.repeat(1_000_000))] as const,
      ),
    });
    expect(long.length).toBeGreaterThan(17 * 1024 * 1024);
    put(source, long);
    expect(await readModelHead(source, MEMORY)).toEqual({
      kind: 'model',
      facts: FACTS,
      sizeBytes: long.length,
    });
    // A header that ends nowhere in the file is no model's, however much is read of it.
    put(source, long.subarray(0, 17 * 1024 * 1024));
    expect(await readModelHead(source, MEMORY)).toEqual({ kind: 'refused', reason: 'not-a-model' });
  });

  it('says why a file is not taken, in the rules’ own words', async () => {
    const refused = async (bytes: Uint8Array, memory = MEMORY): Promise<unknown> => {
      put(source, bytes);
      const read = await readModelHead(source, memory);
      return read.kind === 'refused' ? read.reason : read.kind;
    };
    expect(await refused(new Uint8Array())).toBe('not-a-model');
    expect(await refused(new TextEncoder().encode('GGUF'))).toBe('not-a-model');
    expect(await refused(new Uint8Array(4096).fill(7))).toBe('not-a-model');
    expect(await refused(BYTES.subarray(0, BYTES.length - 1))).toBe('not-a-model');
    expect(await refused(modelFile({ architecture: 'bert' }))).toBe('not-chat');
    expect(await refused(modelFile({ architecture: 'mamba' }))).toBe('unknown');
    expect(await refused(modelFile({ more: [['split.count', text('2')]] }))).toBe('split');
    // The computer's memory is what a file is held to.
    expect(await refused(BYTES, BYTES.length)).toBe('too-large');
    expect(await refused(BYTES, BYTES.length * 2)).toBe('model');
  });

  it('reads nothing that is not a file it can open, and says only that', async () => {
    const unreadable = { kind: 'refused', reason: 'unreadable' };
    expect(await readModelHead(path.join(home, 'theirs', 'none.gguf'), MEMORY)).toEqual(unreadable);
    expect(await readModelHead(path.join(home, 'theirs'), MEMORY)).toEqual(unreadable);
    // A path that does not say where it begins could name a file anywhere.
    expect(await readModelHead('my-model.gguf', MEMORY)).toEqual(unreadable);
    expect(await readModelHead(path.relative(process.cwd(), source), MEMORY)).toEqual(unreadable);
    expect(await readModelHead('', MEMORY)).toEqual(unreadable);
  });

  it.runIf(posix)('does not wait for a pipe under a file’s name', async () => {
    const pipe = path.join(home, 'theirs', 'pipe.gguf');
    execFileSync('mkfifo', [pipe]);
    // Nobody ever writes to it: an open that waited for a writer would never come back.
    expect(await readModelHead(pipe, MEMORY)).toEqual({ kind: 'refused', reason: 'unreadable' });
  });

  it('leaves the person’s file as it is', async () => {
    utimesSync(source, LONG_AGO, LONG_AGO);
    const before = statSync(source);
    await readModelHead(source, MEMORY);
    const after = statSync(source);
    expect(readFileSync(source).equals(BYTES)).toBe(true);
    expect([after.mtimeMs, after.size, after.ino, after.mode]).toEqual([
      before.mtimeMs,
      before.size,
      before.ino,
      before.mode,
    ]);
  });
});

describe('createOwnFiles', () => {
  it('puts the copy in the models folder, under a name of Oriel’s own', () => {
    expect(filesWith().file).toBe(path.join(folder, 'own-0123abcd.gguf'));
  });

  it('refuses a model whose id is not an added file’s, and a folder that is not absolute', () => {
    for (const id of ['gemma-4-e4b', 'own-0123abc', '../own-0123abcd', 'own-0123abcd/..', '']) {
      expect(() => filesWith({ model: { ...MODEL, id } }), id).toThrow();
    }
    expect(() => filesWith({ folder: 'models' })).toThrow();
  });
});

describe('add', () => {
  it('copies the file into Oriel’s folder, checks the copy and lists the model with its pin', async () => {
    const files = filesWith();
    const said = listener();
    expect(await add(files, said)).toEqual({ kind: 'done' });
    expect(readFileSync(file()).equals(BYTES)).toBe(true);
    expect(names()).toEqual(['own-0123abcd.gguf']);
    expect(listed()).toEqual([{ ...MODEL, sha256: sha(BYTES) }]);
    // What the copy was when it was hashed is recorded with it, so it need not be hashed again.
    const stats = statSync(file());
    expect(readAiDocument(record.read()).checked.get('own-0123abcd')).toEqual({
      size: BYTES.length,
      mtimeMs: stats.mtimeMs,
      ctimeMs: stats.ctimeMs,
      ino: stats.ino,
      sha256: sha(BYTES),
    });
    expect(files.look()).toEqual({ kind: 'whole', checked: true });
    expect(files.unchanged()).toBe(true);
    expect(said.copied).toEqual([BYTES.length]);
    expect(said.checking).toBe(1);
  });

  it.runIf(posix)('makes the folder and a copy that only their owner can read', async () => {
    // The person's file is one anybody may read.
    writeFileSync(source, BYTES, { mode: 0o644 });
    expect(await add()).toEqual({ kind: 'done' });
    expect(statSync(folder).mode & 0o777).toBe(0o700);
    expect(statSync(file()).mode & 0o777).toBe(0o600);
  });

  it('leaves the person’s file as it is', async () => {
    utimesSync(source, LONG_AGO, LONG_AGO);
    const before = statSync(source);
    expect(await add()).toEqual({ kind: 'done' });
    const after = statSync(source);
    expect(readFileSync(source).equals(BYTES)).toBe(true);
    expect([after.mtimeMs, after.size, after.ino, after.mode, after.nlink]).toEqual([
      before.mtimeMs,
      before.size,
      before.ino,
      before.mode,
      before.nlink,
    ]);
  });

  it('says how far the copy is, piece by piece, and then that it is being checked', async () => {
    put(source, LARGE);
    const model = { ...MODEL, sizeBytes: LARGE.length };
    const order: string[] = [];
    const said = listener({
      copied: () => order.push('copied'),
      checking: () => order.push('checking'),
    });
    expect(await add(filesWith({ model }), said)).toEqual({ kind: 'done' });
    const piece = 4 * 1024 * 1024;
    expect(said.copied).toEqual([piece, 2 * piece, 3 * piece, LARGE.length]);
    expect(order).toEqual(['copied', 'copied', 'copied', 'copied', 'checking']);
    expect(listed()).toEqual([{ ...model, sha256: sha(LARGE) }]);
  });

  it('takes a clone where the disk makes one, and gives it the rights of a copy of Oriel’s', async () => {
    writeFileSync(source, BYTES, { mode: 0o644 });
    const made: string[][] = [];
    const clone: Clone = async (from, to, signal) => {
      made.push([from, to]);
      await copies(from, to, signal);
    };
    const said = listener();
    expect(await add(filesWith({ clone }), said)).toEqual({ kind: 'done' });
    expect(made).toEqual([[source, part()]]);
    // Nothing was copied byte by byte, and the clone was looked at as any copy is.
    expect(said.copied).toEqual([]);
    expect(said.checking).toBe(1);
    expect(readFileSync(file()).equals(BYTES)).toBe(true);
    expect(listed()).toEqual([{ ...MODEL, sha256: sha(BYTES) }]);
    if (posix) {
      expect(statSync(file()).mode & 0o777).toBe(0o600);
    }
  });

  it('copies byte by byte when the disk makes no clone, after whatever the try left', async () => {
    const clone: Clone = async (_from, to) => {
      writeFileSync(to, 'half a clone');
      throw Object.assign(new Error('not here'), { code: 'ENOTSUP' });
    };
    const said = listener();
    expect(await add(filesWith({ clone }), said)).toEqual({ kind: 'done' });
    expect(said.copied).toEqual([BYTES.length]);
    expect(readFileSync(file()).equals(BYTES)).toBe(true);
  });

  it('asks for no clone of a file that is not the one that was looked at', async () => {
    const clone = vi.fn(copies);
    put(source, BYTES.subarray(0, BYTES.length - 1));
    expect(await add(filesWith({ clone }))).toEqual({ kind: 'failed', reason: 'mismatch' });
    expect(clone).not.toHaveBeenCalled();
  });

  it.runIf(otherDisk !== null)('asks for no clone of a file on another disk', async () => {
    const far = mkdtempSync(path.join(otherDisk ?? root, 'oriel-own-files-'));
    try {
      source = path.join(far, 'my-model.gguf');
      writeFileSync(source, BYTES);
      const clone = vi.fn(copies);
      const said = listener();
      expect(await add(filesWith({ clone }), said)).toEqual({ kind: 'done' });
      expect(clone).not.toHaveBeenCalled();
      expect(said.copied).toEqual([BYTES.length]);
    } finally {
      rmSync(far, { recursive: true, force: true });
    }
  });

  it('makes a copy with this system’s own way of cloning, or without it', async () => {
    const clone = cloneFor(process.platform);
    const said = listener();
    expect(await add(filesWith({ clone }), said)).toEqual({ kind: 'done' });
    expect(readFileSync(file()).equals(BYTES)).toBe(true);
    expect(readFileSync(source).equals(BYTES)).toBe(true);
    expect(listed()).toEqual([{ ...MODEL, sha256: sha(BYTES) }]);
    if (process.platform === 'darwin') {
      // A Mac's own disk clones: no byte was copied.
      expect(said.copied).toEqual([]);
    }
  });

  it('knows a way of cloning for macOS and for Linux, and none for Windows', () => {
    expect(cloneFor('darwin')).toBeTypeOf('function');
    expect(cloneFor('linux')).toBeTypeOf('function');
    expect(cloneFor('win32')).toBeUndefined();
    expect(cloneFor('freebsd')).toBeUndefined();
  });

  it('takes the copy for what it is, not the file that was looked at: its hash is the pin', async () => {
    // The file got other weights after the person was asked. Its header says what the question said.
    put(source, OTHER_WEIGHTS);
    expect(await add()).toEqual({ kind: 'done' });
    expect(listed()).toEqual([{ ...MODEL, sha256: sha(OTHER_WEIGHTS) }]);
    expect(readFileSync(file()).equals(OTHER_WEIGHTS)).toBe(true);
  });

  /** Nothing is left of a copy that was not taken: no file of the model's, and no entry in the document. */
  function nothingLeft(): void {
    expect(names()).toEqual([]);
    expect(record.read()).toBeUndefined();
  }

  it('takes no file of another length than the one that was looked at', async () => {
    for (const bytes of [BYTES.subarray(0, BYTES.length - 1), new Uint8Array(BYTES.length + 1)]) {
      put(source, bytes);
      expect(await add()).toEqual({ kind: 'failed', reason: 'mismatch' });
      nothingLeft();
    }
  });

  it('takes no copy whose header says something else than the person was asked about', async () => {
    put(source, OTHER_FACTS);
    expect(await add()).toEqual({ kind: 'failed', reason: 'mismatch' });
    nothingLeft();
    // Each of the three things Oriel goes by counts.
    put(source, BYTES);
    for (const facts of [
      { ...FACTS, architecture: 'gemma4' },
      { ...FACTS, format: 'chatml' },
      { ...FACTS, contextTokens: 2048 },
    ] as const) {
      expect(await add(filesWith(), listener(), live(), facts), JSON.stringify(facts)).toEqual({
        kind: 'failed',
        reason: 'mismatch',
      });
      nothingLeft();
    }
    // And a copy that is no model at all, of the right length, is none either.
    put(source, new Uint8Array(BYTES.length).fill(1));
    expect(await add()).toEqual({ kind: 'failed', reason: 'mismatch' });
    nothingLeft();
  });

  it('judges the copy by this computer’s memory, as the file was', async () => {
    expect(await add(filesWith({ memoryBytes: BYTES.length }))).toEqual({
      kind: 'failed',
      reason: 'mismatch',
    });
    nothingLeft();
  });

  it('takes no copy that was written between the look into its header and its hash', async () => {
    const said = listener({
      // The copy is whole and about to be looked at: from here on it is long since written.
      checking: () => utimesSync(part(), LONG_AGO, LONG_AGO),
    });
    let judged = 0;
    hooks.judged = () => {
      judged += 1;
      // The header was read and found good. Now the weights change, under the same name.
      writeFileSync(part(), OTHER_WEIGHTS);
    };
    expect(await add(filesWith(), said)).toEqual({ kind: 'failed', reason: 'mismatch' });
    expect(judged).toBe(1);
    nothingLeft();
  });

  it('takes no copy that is written while it is hashed', async () => {
    const said = listener({ checking: () => utimesSync(part(), LONG_AGO, LONG_AGO) });
    const signal = live();
    let asked = 0;
    // The copy asks whether to go on before it begins, before its one piece, and after it; the hash asks
    // before its one piece and after. By the fifth time every byte is hashed and the copy is still open.
    signal.throwIfAborted = (): void => {
      asked += 1;
      if (asked === 5) {
        writeFileSync(part(), OTHER_WEIGHTS);
      }
    };
    expect(await add(filesWith(), said, signal)).toEqual({ kind: 'failed', reason: 'mismatch' });
    expect(asked).toBe(5);
    nothingLeft();
  });

  it.runIf(posix)('takes no link for its copy, and leaves what the link points at', async () => {
    const elsewhere = path.join(home, 'elsewhere.gguf');
    put(elsewhere, BYTES);
    const said = listener({
      checking() {
        rmSync(part());
        symlinkSync(elsewhere, part());
      },
    });
    expect(await add(filesWith(), said)).toEqual({ kind: 'failed', reason: 'mismatch' });
    nothingLeft();
    expect(readFileSync(elsewhere).equals(BYTES)).toBe(true);
  });

  it('takes no copy that is another file under a second name', async () => {
    const elsewhere = path.join(home, 'elsewhere.gguf');
    const said = listener({ checking: () => linkSync(part(), elsewhere) });
    expect(await add(filesWith(), said)).toEqual({ kind: 'failed', reason: 'mismatch' });
    nothingLeft();
    expect(readFileSync(elsewhere).equals(BYTES)).toBe(true);
  });

  it('takes no copy that is gone before it is looked at', async () => {
    const said = listener({ checking: () => rmSync(part()) });
    expect(await add(filesWith(), said)).toEqual({ kind: 'failed', reason: 'mismatch' });
    nothingLeft();
  });

  it.runIf(posix)('writes nothing through a link that lies where the copy goes', async () => {
    const victim = path.join(home, 'victim.txt');
    put(victim, new TextEncoder().encode('untouched'));
    mkdirSync(folder, { recursive: true });
    symlinkSync(victim, part());
    symlinkSync(victim, file());
    expect(await add()).toEqual({ kind: 'done' });
    expect(readFileSync(victim, 'utf8')).toBe('untouched');
    expect(lstatSync(file()).isFile()).toBe(true);
    expect(readFileSync(file()).equals(BYTES)).toBe(true);
  });

  it('starts anew over whatever an earlier try left under its names', async () => {
    put(part(), new Uint8Array(BYTES.length * 2).fill(9));
    put(file(), new Uint8Array(7));
    expect(await add()).toEqual({ kind: 'done' });
    expect(names()).toEqual(['own-0123abcd.gguf']);
    expect(readFileSync(file()).equals(BYTES)).toBe(true);
  });

  it.runIf(posix)('writes nothing into a models folder that is a link', async () => {
    const elsewhere = path.join(home, 'elsewhere');
    mkdirSync(elsewhere);
    symlinkSync(elsewhere, folder);
    expect(await add()).toEqual({ kind: 'failed', reason: 'disk' });
    expect(readdirSync(elsewhere)).toEqual([]);
    expect(record.read()).toBeUndefined();
    // Nor with a clone, which would be made by a tool of the system's.
    const clone = vi.fn(copies);
    expect(await add(filesWith({ clone }))).toEqual({ kind: 'failed', reason: 'disk' });
    expect(clone).not.toHaveBeenCalled();
    expect(readdirSync(elsewhere)).toEqual([]);

    // What lies there under the copy's own names is somebody else's: it is not cleared away for a new copy,
    // and not tidied up after the one that failed.
    const theirs = ['own-0123abcd.gguf', 'own-0123abcd.gguf.part'];
    for (const name of theirs) {
      put(path.join(elsewhere, name), OTHER_WEIGHTS);
    }
    expect(await add()).toEqual({ kind: 'failed', reason: 'disk' });
    expect(readdirSync(elsewhere).sort()).toEqual(theirs);
  });

  it('copies nothing onto a disk that has no room for it, and goes on when the disk will not say', async () => {
    const free = vi.fn((_folder: string): number | undefined => BYTES.length);
    expect(await add(filesWith({ freeBytes: free }))).toEqual({ kind: 'failed', reason: 'space' });
    expect(free).toHaveBeenCalledWith(folder);
    nothingLeft();
    expect(await add(filesWith({ freeBytes: () => undefined }))).toEqual({ kind: 'done' });
  });

  it('asks a disk for no room that a clone does not take', async () => {
    const free = vi.fn(() => 0);
    expect(await add(filesWith({ freeBytes: free, clone: copies }))).toEqual({ kind: 'done' });
    expect(free).not.toHaveBeenCalled();
  });

  it('says that the disk failed when the file can no longer be read', async () => {
    rmSync(source);
    expect(await add()).toEqual({ kind: 'failed', reason: 'disk' });
    nothingLeft();
    // A folder under its name is no file to copy.
    mkdirSync(source);
    expect(await add()).toMatchObject({ kind: 'failed' });
    nothingLeft();
  });

  it('says that the disk is full when the disk says so in the middle, and that it failed for any other error', async () => {
    const failing = (code: string) => (): number => {
      throw Object.assign(new Error('the disk'), { code });
    };
    for (const code of ['ENOSPC', 'EDQUOT']) {
      expect(await add(filesWith({ freeBytes: failing(code) })), code).toEqual({
        kind: 'failed',
        reason: 'space',
      });
      nothingLeft();
    }
    expect(await add(filesWith({ freeBytes: failing('EIO') }))).toEqual({
      kind: 'failed',
      reason: 'disk',
    });
    nothingLeft();
  });

  it('lists no ninth file: the copy goes, and the list stays as it was', async () => {
    const records = addedRecords(record);
    for (let at = 0; at < 8; at += 1) {
      const id = `own-0000000${at}`;
      records.keep(
        { ...MODEL, id, sha256: sha(BYTES) },
        { size: BYTES.length, mtimeMs: 1, ctimeMs: 1, ino: at + 1, sha256: sha(BYTES) },
      );
    }
    expect(await add()).toEqual({ kind: 'failed', reason: 'disk' });
    expect(names()).toEqual([]);
    expect(listed().map((each) => each.id)).not.toContain('own-0123abcd');
    expect(listed()).toHaveLength(8);
  });

  it('copies nothing once it was stopped, and leaves nothing of a copy that is stopped midway', async () => {
    const stopped = new AbortController();
    stopped.abort();
    expect(await add(filesWith(), listener(), stopped.signal)).toEqual({ kind: 'stopped' });
    nothingLeft();

    put(source, LARGE);
    const midway = new AbortController();
    const said = listener({ copied: () => midway.abort() });
    const model = { ...MODEL, sizeBytes: LARGE.length };
    expect(await add(filesWith({ model }), said, midway.signal)).toEqual({ kind: 'stopped' });
    // One piece was written, and no more.
    expect(said.copied).toEqual([4 * 1024 * 1024]);
    expect(said.checking).toBe(0);
    nothingLeft();
  });

  it('stops while the copy is hashed, and leaves nothing of it', async () => {
    const controller = new AbortController();
    const said = listener({ checking: () => controller.abort() });
    expect(await add(filesWith(), said, controller.signal)).toEqual({ kind: 'stopped' });
    nothingLeft();
  });

  it('stops a clone that is being made, and leaves nothing of it', async () => {
    const controller = new AbortController();
    const clone: Clone = (_from, to, signal) =>
      new Promise((_resolve, reject) => {
        writeFileSync(to, 'half a clone');
        signal.addEventListener('abort', () => reject(new Error('stopped')));
        controller.abort();
      });
    expect(await add(filesWith({ clone }), listener(), controller.signal)).toEqual({
      kind: 'stopped',
    });
    nothingLeft();
  });
});

describe('look', () => {
  it('finds nothing of a model the document does not list, and deletes nothing for it', () => {
    put(file(), BYTES);
    expect(filesWith().look()).toEqual({ kind: 'none' });
    expect(existsSync(file())).toBe(true);
    expect(filesWith().unchanged()).toBe(false);
  });

  it('finds the copy, checked while it is as it was hashed', async () => {
    const files = filesWith();
    expect(await add(files)).toEqual({ kind: 'done' });
    expect(files.look()).toEqual({ kind: 'whole', checked: true });
    await tick();
    utimesSync(file(), new Date(), new Date());
    expect(files.look()).toEqual({ kind: 'whole', checked: false });
    expect(files.unchanged()).toBe(false);
    expect(existsSync(file())).toBe(true);
  });

  it('finds none when the copy is gone, and the model stays listed', async () => {
    const files = filesWith();
    await add(files);
    rmSync(file());
    expect(files.look()).toEqual({ kind: 'none' });
    expect(files.unchanged()).toBe(false);
    expect(listed()).toHaveLength(1);
  });

  it('deletes a file of another length under the copy’s name, with what was recorded of the copy', async () => {
    const files = filesWith();
    await add(files);
    writeFileSync(file(), BYTES.subarray(0, 100));
    expect(files.look()).toEqual({ kind: 'none' });
    expect(existsSync(file())).toBe(false);
    expect(readAiDocument(record.read()).checked.size).toBe(0);
    expect(listed()).toHaveLength(1);
  });

  it.runIf(posix)('removes a link under the copy’s name, even to the right bytes', async () => {
    const files = filesWith();
    await add(files);
    const elsewhere = path.join(home, 'elsewhere.gguf');
    renameSync(file(), elsewhere);
    symlinkSync(elsewhere, file());
    expect(files.look()).toEqual({ kind: 'none' });
    expect(lstatSync(file(), { throwIfNoEntry: false })).toBeUndefined();
    expect(readFileSync(elsewhere).equals(BYTES)).toBe(true);
  });

  it.runIf(posix)(
    'finds nothing in a models folder that is a link, and deletes nothing there',
    async () => {
      const files = filesWith();
      await add(files);
      const elsewhere = path.join(home, 'elsewhere');
      renameSync(folder, elsewhere);
      symlinkSync(elsewhere, folder);
      writeFileSync(path.join(elsewhere, 'own-0123abcd.gguf'), BYTES.subarray(0, 100));
      expect(files.look()).toEqual({ kind: 'none' });
      expect(files.unchanged()).toBe(false);
      expect(await files.check(live())).toBe(false);
      expect(readdirSync(elsewhere)).toEqual(['own-0123abcd.gguf']);
    },
  );
});

describe('unchanged', () => {
  it('fails once the copy was written again, even with its time set back', async () => {
    const files = filesWith();
    await add(files);
    const { atime, mtime } = statSync(file());
    await tick();
    writeFileSync(file(), OTHER_WEIGHTS);
    utimesSync(file(), atime, mtime);
    expect(statSync(file()).mtimeMs).toBe(mtime.getTime());
    expect(files.unchanged()).toBe(false);
  });

  it('fails for another file moved under the name, of the same length and time', async () => {
    const files = filesWith();
    await add(files);
    const { atime, mtime } = statSync(file());
    const other = path.join(folder, 'other.gguf');
    writeFileSync(other, OTHER_WEIGHTS);
    utimesSync(other, atime, mtime);
    renameSync(other, file());
    expect(files.unchanged()).toBe(false);
  });
});

describe('check', () => {
  it('records the copy again when it still hashes to its pin', async () => {
    const files = filesWith();
    await add(files);
    await tick();
    utimesSync(file(), new Date(), new Date());
    expect(files.unchanged()).toBe(false);
    expect(await files.check(live())).toBe(true);
    expect(files.unchanged()).toBe(true);
    expect(files.look()).toEqual({ kind: 'whole', checked: true });
  });

  it('deletes a copy that hashes to anything else, and keeps the model listed', async () => {
    const files = filesWith();
    await add(files);
    writeFileSync(file(), OTHER_WEIGHTS);
    expect(await files.check(live())).toBe(false);
    expect(existsSync(file())).toBe(false);
    expect(readAiDocument(record.read()).checked.size).toBe(0);
    expect(listed()).toEqual([{ ...MODEL, sha256: sha(BYTES) }]);
  });

  /**
   * Lists the model with the hash of `bytes` for its pin, as whoever can write the profile can, and puts those
   * bytes under the copy's name, with a record of them that does not hold: they are hashed before anything else.
   */
  function planted(bytes: Uint8Array, change: Partial<AddedModel> = {}): OwnFiles {
    const model: AddedModel = { ...MODEL, sizeBytes: bytes.length, ...change };
    put(file(), bytes);
    const pin = sha(bytes);
    addedRecords(record).keep(
      { ...model, sha256: pin },
      { size: bytes.length, mtimeMs: 1, ctimeMs: 1, ino: 1, sha256: pin },
    );
    return filesWith({ model });
  }

  it('judges a copy before it hashes it: one that is no model is deleted, whatever its pin', async () => {
    const files = planted(new Uint8Array(BYTES.length).fill(0x41));
    expect(files.look()).toEqual({ kind: 'whole', checked: false });
    expect(await files.check(live())).toBe(false);
    expect(existsSync(file())).toBe(false);
    expect(readAiDocument(record.read()).checked.size).toBe(0);
    expect(files.look()).toEqual({ kind: 'none' });
  });

  it('deletes a copy whose header says another way of writing turns, or another length, than the list', async () => {
    const chatml = planted(BYTES, { format: 'chatml' });
    expect(await chatml.check(live())).toBe(false);
    expect(existsSync(file())).toBe(false);
    const longer = planted(OTHER_FACTS);
    expect(await longer.check(live())).toBe(false);
    expect(existsSync(file())).toBe(false);
    // The same file, listed as its header says.
    const fits = planted(OTHER_FACTS, { contextTokens: 8192 });
    expect(await fits.check(live())).toBe(true);
    expect(fits.unchanged()).toBe(true);
  });

  it('says no when there is no copy, and of a model the document does not list', async () => {
    put(file(), BYTES);
    expect(await filesWith().check(live())).toBe(false);
    expect(existsSync(file())).toBe(true);
    const files = filesWith();
    await add(files);
    rmSync(file());
    expect(await files.check(live())).toBe(false);
  });

  it('stops when it is told to, and leaves the copy', async () => {
    const files = filesWith();
    await add(files);
    const stopped = new AbortController();
    stopped.abort();
    await expect(files.check(stopped.signal)).rejects.toThrow();
    expect(existsSync(file())).toBe(true);
    expect(files.unchanged()).toBe(true);
  });
});

describe('forget', () => {
  it('takes the model off the list and leaves its copy, which the next start sweeps', async () => {
    addedRecords(record).keep(
      { ...MODEL, id: 'own-00000001', sha256: sha(BYTES) },
      { size: BYTES.length, mtimeMs: 1, ctimeMs: 1, ino: 1, sha256: sha(BYTES) },
    );
    const files = filesWith();
    await add(files);
    files.forget();
    files.forget();
    expect(listed().map((each) => each.id)).toEqual(['own-00000001']);
    expect([...readAiDocument(record.read()).checked.keys()]).toEqual(['own-00000001']);
    expect(names()).toEqual(['own-0123abcd.gguf']);
    // No model's file any more: nothing is there for a store of it, and what tidies up at start deletes it.
    expect(files.look()).toEqual({ kind: 'none' });
    sweepOwnFiles(folder, ['own-00000001']);
    expect(names()).toEqual([]);
  });
});

describe('removeAll', () => {
  it('deletes the copy, whole or not, and takes the model off the list', async () => {
    const files = filesWith();
    await add(files);
    put(part(), BYTES.subarray(0, 10));
    expect(await files.removeAll()).toBe(true);
    expect(names()).toEqual([]);
    expect(record.read()).toBeUndefined();
    expect(readFileSync(source).equals(BYTES)).toBe(true);
  });

  it('is content with nothing to delete, and keeps what the document holds of other models', async () => {
    addedRecords(record).keep(
      { ...MODEL, id: 'own-00000001', sha256: sha(BYTES) },
      { size: BYTES.length, mtimeMs: 1, ctimeMs: 1, ino: 1, sha256: sha(BYTES) },
    );
    const files = filesWith();
    await add(files);
    expect(listed()).toHaveLength(2);
    expect(await files.removeAll()).toBe(true);
    expect(await files.removeAll()).toBe(true);
    expect(listed().map((each) => each.id)).toEqual(['own-00000001']);
    expect([...readAiDocument(record.read()).checked.keys()]).toEqual(['own-00000001']);
  });

  it('says so when something cannot be deleted, and takes the model off the list all the same', async () => {
    const files = filesWith();
    await add(files);
    // A folder with something in it, where the copy was: nothing of Oriel's deletes that.
    rmSync(file());
    put(path.join(file(), 'kept.txt'), new Uint8Array(1));
    expect(await files.removeAll()).toBe(false);
    expect(listed()).toEqual([]);
    expect(existsSync(path.join(file(), 'kept.txt'))).toBe(true);
  });

  it.runIf(posix)(
    'deletes nothing in a models folder that is a link, but for the document’s entry',
    async () => {
      const files = filesWith();
      await add(files);
      const elsewhere = path.join(home, 'elsewhere');
      renameSync(folder, elsewhere);
      symlinkSync(elsewhere, folder);
      expect(await files.removeAll()).toBe(true);
      expect(readdirSync(elsewhere)).toEqual(['own-0123abcd.gguf']);
      expect(record.read()).toBeUndefined();
    },
  );
});

describe('sweepOwnFiles', () => {
  const stays = [
    // A listed model's copy.
    'own-0123abcd.gguf',
    // Not an added file's names: another model's files, and names that only look alike.
    'gemma-4-e4b.gguf',
    'gemma-4-e4b.gguf.part',
    'own-0123abc.gguf',
    'own-0123abcg.gguf',
    'own-0123abcd.gguf.bak',
    'own-0123abcd.txt',
    'notes.txt',
  ];
  const goes = [
    // A listed model's copy that was never finished.
    'own-0123abcd.gguf.part',
    // No listed model's: a copy that could not be deleted, and one a quit cut short.
    'own-99999999.gguf',
    'own-aaaaaaaa.gguf.part',
  ];

  function fill(where: string): void {
    for (const name of [...stays, ...goes]) {
      put(path.join(where, name), BYTES.subarray(0, 16));
    }
  }

  it('deletes the copies that are no listed model’s, and every copy that was never finished', () => {
    fill(folder);
    sweepOwnFiles(folder, ['own-0123abcd']);
    expect(names()).toEqual([...stays].sort());
    // With no model listed, every copy goes.
    sweepOwnFiles(folder, []);
    expect(names()).toEqual(stays.filter((name) => name !== 'own-0123abcd.gguf').sort());
  });

  it.runIf(posix)(
    'removes a link under such a name and leaves what it points at, and leaves a folder',
    () => {
      const elsewhere = path.join(home, 'elsewhere.gguf');
      put(elsewhere, BYTES);
      mkdirSync(folder, { recursive: true });
      symlinkSync(elsewhere, path.join(folder, 'own-99999999.gguf'));
      put(path.join(folder, 'own-aaaaaaaa.gguf', 'kept.txt'), new Uint8Array(1));
      sweepOwnFiles(folder, []);
      expect(names()).toEqual(['own-aaaaaaaa.gguf']);
      expect(readFileSync(elsewhere).equals(BYTES)).toBe(true);
    },
  );

  it('touches nothing in a folder that is a link, is not there, or is not named in full', () => {
    const elsewhere = path.join(home, 'elsewhere');
    fill(elsewhere);
    if (posix) {
      symlinkSync(elsewhere, folder);
      sweepOwnFiles(folder, []);
      expect(readdirSync(elsewhere)).toHaveLength(stays.length + goes.length);
    }
    expect(() => sweepOwnFiles(path.join(home, 'none'), [])).not.toThrow();
    sweepOwnFiles(path.relative(process.cwd(), elsewhere), []);
    expect(readdirSync(elsewhere)).toHaveLength(stays.length + goes.length);
  });
});
