import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { zstdCompressSync } from 'node:zlib';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LanguageFiles } from '@oriel/contract';
import { FIRST_WAIT_MS } from '../ai/download-rules';
import type { Hop, HopAnswer } from '../ai/model-download';
import type { Timers } from '../ipc/throttle';
import { createMemoryStorage } from '../persistence/memory-storage';
import type { JsonFile } from '../services';
import { createPacks, type PacksDeps } from './pack-store';
import { alwaysTranslate, readTranslationDocument } from './translation-document';
import type { Packs, PairSpec, PinnedPart } from './types';

const root = mkdtempSync(path.join(os.tmpdir(), 'oriel-pack-store-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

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

const KINDS = ['model', 'lex', 'vocab'] as const;

interface Made {
  readonly part: PinnedPart;
  readonly raw: Uint8Array;
  readonly packed: Uint8Array;
}

/** One file of a pair: made-up bytes, packed, and both pins. */
function made(from: string, kind: PinnedPart['kind'], seed: number): Made {
  const raw = bytesOf(seed, 6000 + seed * 10);
  const packed = new Uint8Array(zstdCompressSync(raw));
  const id = `${from}-en.${kind}`;
  return {
    raw,
    packed,
    part: {
      kind,
      id,
      url: `https://packs.example/files/${id}.zst`,
      sizeBytes: packed.length,
      sha256: sha(packed),
      rawBytes: raw.length,
      rawSha256: sha(raw),
    },
  };
}

const GERMAN = KINDS.map((kind, at) => made('de', kind, at + 1));
const JAPANESE = KINDS.map((kind, at) => made('ja', kind, at + 11));
const PAIRS: readonly PairSpec[] = [
  { from: 'de', to: 'en', parts: GERMAN.map((each) => each.part) },
  { from: 'ja', to: 'en', parts: JAPANESE.map((each) => each.part) },
];
const BY_URL = new Map([...GERMAN, ...JAPANESE].map((each) => [each.part.url, each]));

interface Serve {
  /** Other bytes of the same length, for the file at this address. */
  readonly bytes?: Uint8Array;
  /** After this many bytes, the body goes silent until the request is aborted. */
  readonly holdAt?: number;
  readonly status?: number;
}

/** A server of the files that honours `Range`, and notes each request and how many bodies are read at once. */
function server(serve: (url: string) => Serve = () => ({})) {
  const asked: string[] = [];
  let reading = 0;
  let most = 0;
  const hop: Hop = async (url, request) => {
    asked.push(url);
    const file = BY_URL.get(url);
    const { bytes = file?.packed, holdAt, status } = serve(url);
    if (!file || !bytes) {
      return {
        status: 404,
        header: () => null,
        body: (async function* () {})(),
        cancel: () => undefined,
      };
    }
    const size = bytes.length;
    const range = request.headers['Range'] ?? null;
    const from = range ? Number(/^bytes=(\d+)-$/.exec(range)?.[1]) : 0;
    const answer: HopAnswer = {
      status: status ?? (range ? 206 : 200),
      header: (name) =>
        name === 'content-range' && range
          ? `bytes ${from}-${size - 1}/${size}`
          : name === 'content-length'
            ? String(size - from)
            : null,
      body: (async function* () {
        reading += 1;
        most = Math.max(most, reading);
        try {
          for (let at = from; at < size; at += 512) {
            if (holdAt !== undefined && at >= holdAt) {
              await new Promise((resolve) => request.signal.addEventListener('abort', resolve));
              throw new Error('net::ERR_ABORTED');
            }
            await new Promise((resolve) => setTimeout(resolve, 0));
            yield bytes.subarray(at, Math.min(at + 512, size));
          }
        } finally {
          reading -= 1;
        }
      })(),
      cancel: () => undefined,
    };
    return answer;
  };
  return { hop, asked, most: () => most };
}

/** Real timers, except that a wait between tries passes at once. */
const QUICK: Timers = {
  now: () => performance.now(),
  setTimeout: (run, ms) => setTimeout(run, ms >= FIRST_WAIT_MS ? 0 : ms),
  clearTimeout: (handle) => clearTimeout(handle as Parameters<typeof clearTimeout>[0]),
};

let folder: string;
let record: JsonFile;
let count = 0;
const open: Packs[] = [];
/**
 * Runs once, the next time the record of what was hashed is read: a file's record is read after its stats are
 * taken and before it is opened, so this is the instant between Oriel's look at a file and its use of it.
 */
let between: (() => void) | null = null;

beforeEach(() => {
  folder = path.join(root, `case-${++count}`, 'translation');
  const inner = createMemoryStorage().file('translation');
  between = null;
  record = {
    read() {
      const value = inner.read();
      const run = between;
      between = null;
      run?.();
      return value;
    },
    write: (value) => inner.write(value),
  };
  for (const each of open.splice(0)) {
    each.close();
  }
});

const fileOf = (part: PinnedPart): string => path.join(folder, `${part.id}.zst`);

function packsWith(hop: Hop, change: Partial<PacksDeps> = {}): Packs {
  const packs = createPacks({
    pairs: PAIRS,
    folder,
    record,
    hop,
    rule: { loopbackHttp: false },
    freeBytes: () => undefined,
    timers: QUICK,
    stallMs: 500,
    ...change,
  });
  open.push(packs);
  return packs;
}

const filesOf = (packs: Packs, from: string): LanguageFiles | undefined =>
  packs.get().find((pack) => pack.from === from)?.files;

/** Resolves once the pair's files are as `wanted` says. */
function until(
  packs: Packs,
  from: string,
  wanted: (files: LanguageFiles) => boolean,
): Promise<LanguageFiles> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`still ${JSON.stringify(filesOf(packs, from))}`)),
      5000,
    );
    const look = (): boolean => {
      const files = filesOf(packs, from);
      if (!files || !wanted(files)) {
        return false;
      }
      clearTimeout(timer);
      stop();
      resolve(files);
      return true;
    };
    const stop = packs.subscribe(look);
    look();
  });
}

const kind =
  (...kinds: LanguageFiles['kind'][]) =>
  (files: LanguageFiles): boolean =>
    kinds.includes(files.kind);

const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 50));

const same = (one: Uint8Array | undefined, other: Uint8Array): boolean =>
  one !== undefined && Buffer.from(one).equals(Buffer.from(other));

/** Puts the German files in place and records them, as a download that ended would have. */
async function downloaded(hop = server().hop): Promise<Packs> {
  const packs = packsWith(hop);
  packs.download('de');
  await until(packs, 'de', kind('ready'));
  return packs;
}

describe('the store of language files at start', () => {
  it('offers each pair, with what its download fetches, and finds nothing', () => {
    const packs = packsWith(server().hop);
    expect(packs.writable).toBe(true);
    expect(packs.get()).toEqual([
      {
        from: 'de',
        to: 'en',
        sizeBytes: GERMAN.reduce((sum, each) => sum + each.packed.length, 0),
        files: { kind: 'absent' },
      },
      {
        from: 'ja',
        to: 'en',
        sizeBytes: JAPANESE.reduce((sum, each) => sum + each.packed.length, 0),
        files: { kind: 'absent' },
      },
    ]);
    expect(packs.has('de')).toBe(true);
    expect(packs.has('fr')).toBe(false);
  });

  it('is ready for files that are as they were when they were hashed', async () => {
    (await downloaded()).close();
    const again = packsWith(server().hop);
    expect(filesOf(again, 'de')).toEqual({ kind: 'ready' });
    expect(filesOf(again, 'ja')).toEqual({ kind: 'absent' });
  });

  it('hashes files that nobody recorded before it says they are ready', async () => {
    mkdirSync(folder, { recursive: true });
    for (const each of GERMAN) {
      writeFileSync(fileOf(each.part), each.packed);
    }
    const packs = packsWith(server().hop);
    expect(filesOf(packs, 'de')?.kind).toBe('downloading');
    await until(packs, 'de', kind('ready'));
    expect(readTranslationDocument(record.read()).checked.size).toBe(3);
  });
});

describe('a download', () => {
  it('fetches the three files one after the other, and the pair is then ready', async () => {
    const { hop, asked, most } = server();
    const packs = packsWith(hop);
    const seen: LanguageFiles[] = [];
    packs.subscribe(() => {
      const files = filesOf(packs, 'de');
      if (files) {
        seen.push(files);
      }
    });
    packs.download('de');
    expect(filesOf(packs, 'de')?.kind).toBe('downloading');
    await until(packs, 'de', kind('ready'));
    expect(asked).toEqual(GERMAN.map((each) => each.part.url));
    expect(most()).toBe(1);
    expect(seen.some((files) => files.kind === 'downloading' && files.receivedBytes > 0)).toBe(
      true,
    );
    for (const each of GERMAN) {
      expect(existsSync(fileOf(each.part))).toBe(true);
      expect(existsSync(`${fileOf(each.part)}.part`)).toBe(false);
    }
    // What was hashed is in the document `translation`, beside "Always translate".
    alwaysTranslate(record).set(['de']);
    expect([...readTranslationDocument(record.read()).checked.keys()].sort()).toEqual(
      GERMAN.map((each) => each.part.id).sort(),
    );
    expect(readTranslationDocument(record.read()).always).toEqual(['de']);
  });

  it('of two languages waits in one line: one file is fetched at a time', async () => {
    const { hop, asked, most } = server();
    const packs = packsWith(hop);
    packs.download('de');
    packs.download('ja');
    await Promise.all([until(packs, 'de', kind('ready')), until(packs, 'ja', kind('ready'))]);
    expect(most()).toBe(1);
    expect(asked).toEqual([...GERMAN, ...JAPANESE].map((each) => each.part.url));
  });

  it('that brings a file other than its pin fails as a mismatch', async () => {
    const lex = GERMAN[1] as Made;
    const { hop } = server((url) =>
      url === lex.part.url ? { bytes: bytesOf(99, lex.packed.length) } : {},
    );
    const packs = packsWith(hop);
    packs.download('de');
    expect(await until(packs, 'de', kind('failed'))).toEqual({
      kind: 'failed',
      reason: 'mismatch',
    });
    await pause();
    // Whatever came of the other files meanwhile, the pair stays failed, and nothing of the wrong file is kept.
    expect(filesOf(packs, 'de')).toEqual({ kind: 'failed', reason: 'mismatch' });
    expect(existsSync(fileOf(lex.part))).toBe(false);
    expect(existsSync(`${fileOf(lex.part)}.part`)).toBe(false);
    expect(await packs.files('de')).toBeNull();
  });

  it('from an address that is gone fails as gone, and the other files are not fetched', async () => {
    const model = GERMAN[0] as Made;
    const { hop, asked } = server((url) => (url === model.part.url ? { status: 404 } : {}));
    const packs = packsWith(hop);
    packs.download('de');
    expect(await until(packs, 'de', kind('failed'))).toEqual({ kind: 'failed', reason: 'gone' });
    await pause();
    expect(asked).toEqual([model.part.url]);
    expect(filesOf(packs, 'de')).toEqual({ kind: 'failed', reason: 'gone' });
  });

  it('that the server refuses fails as refused after one request, and the other files are not fetched', async () => {
    const model = GERMAN[0] as Made;
    const { hop, asked } = server((url) => (url === model.part.url ? { status: 406 } : {}));
    const packs = packsWith(hop);
    packs.download('de');
    expect(await until(packs, 'de', kind('failed'))).toEqual({ kind: 'failed', reason: 'refused' });
    await pause();
    expect(asked).toEqual([model.part.url]);
    expect(filesOf(packs, 'de')).toEqual({ kind: 'failed', reason: 'refused' });
  });

  it('that is cancelled keeps what came, fetches no more, and goes on from there', async () => {
    const model = GERMAN[0] as Made;
    let hold = true;
    const { hop, asked } = server((url) =>
      hold && url === model.part.url ? { holdAt: 1024 } : {},
    );
    const packs = packsWith(hop);
    packs.download('de');
    await vi.waitFor(
      () =>
        expect(
          existsSync(`${fileOf(model.part)}.part`) && statSync(`${fileOf(model.part)}.part`).size,
        ).toBe(1024),
      {
        timeout: 5000,
        interval: 10,
      },
    );
    packs.cancel('de');
    expect(await until(packs, 'de', kind('absent'))).toEqual({ kind: 'absent' });
    await pause();
    expect(asked).toEqual([model.part.url]);
    expect(statSync(`${fileOf(model.part)}.part`).size).toBe(1024);
    hold = false;
    packs.download('de');
    await until(packs, 'de', kind('ready'));
    expect(asked[1]).toBe(model.part.url);
  });
});

describe('files', () => {
  it('gives the three files unpacked and checked once the pair is ready', async () => {
    const packs = packsWith(server().hop);
    expect(await packs.files('de')).toBeNull();
    packs.download('de');
    await until(packs, 'de', kind('ready'));
    const files = await packs.files('de');
    expect(same(files?.model, GERMAN[0]?.raw ?? new Uint8Array())).toBe(true);
    expect(same(files?.lex, GERMAN[1]?.raw ?? new Uint8Array())).toBe(true);
    expect(same(files?.vocab, GERMAN[2]?.raw ?? new Uint8Array())).toBe(true);
    expect(await packs.files('ja')).toBeNull();
    expect(await packs.files('fr')).toBeNull();
  });

  it('answers nothing for a pair that is not ready, and looks into none of its files', async () => {
    const model = GERMAN[0] as Made;
    mkdirSync(folder, { recursive: true });
    writeFileSync(fileOf(model.part), model.packed);
    const packs = packsWith(server().hop);
    await vi.waitFor(
      () => expect(readTranslationDocument(record.read()).checked.has(model.part.id)).toBe(true),
      { timeout: 5000, interval: 10 },
    );
    await pause();
    // The model is ready and would be hashed again before its next use; the other two files are not there.
    utimesSync(fileOf(model.part), new Date(2001, 1, 1), new Date(2001, 1, 1));
    let told = 0;
    packs.subscribe(() => (told += 1));
    expect(await packs.files('de')).toBeNull();
    await pause();
    expect(told).toBe(0);
    expect(filesOf(packs, 'de')).toEqual({ kind: 'absent' });
  });

  it.runIf(process.platform !== 'win32')(
    'never reads a file through a link put in its place after it was looked at',
    async () => {
      const packs = await downloaded();
      const model = GERMAN[0] as Made;
      const elsewhere = path.join(path.dirname(folder), 'elsewhere.zst');
      between = () => {
        renameSync(fileOf(model.part), elsewhere);
        symlinkSync(elsewhere, fileOf(model.part));
      };
      expect(await packs.files('de')).toBeNull();
      expect(between).toBeNull();
      // What the link led to is left as it was.
      expect(statSync(elsewhere).size).toBe(model.packed.length);
    },
  );

  it('never reads a file that has grown since it was looked at', async () => {
    const packs = await downloaded();
    const model = GERMAN[0] as Made;
    between = () => appendFileSync(fileOf(model.part), new Uint8Array([1, 2, 3]));
    expect(await packs.files('de')).toBeNull();
    expect(between).toBeNull();
  });

  it('hashes a file again that was touched, and gives it when it is still the pinned one', async () => {
    const packs = await downloaded();
    const model = GERMAN[0] as Made;
    utimesSync(fileOf(model.part), new Date(2001, 1, 1), new Date(2001, 1, 1));
    const files = await packs.files('de');
    expect(same(files?.model, model.raw)).toBe(true);
    expect(filesOf(packs, 'de')).toEqual({ kind: 'ready' });
  });

  it('refuses a file that was changed on the disk, and deletes it', async () => {
    const packs = await downloaded();
    const lex = GERMAN[1] as Made;
    writeFileSync(fileOf(lex.part), bytesOf(77, lex.packed.length));
    expect(await packs.files('de')).toBeNull();
    expect(existsSync(fileOf(lex.part))).toBe(false);
    expect(filesOf(packs, 'de')).toEqual({ kind: 'absent' });
    // The next download fetches that file alone.
    const { hop, asked } = server();
    const again = packsWith(hop);
    again.download('de');
    await until(again, 'de', kind('ready'));
    expect(asked).toEqual([lex.part.url]);
  });

  it('refuses a pair whose file does not unpack to its second pin, and deletes that file', async () => {
    const vocab = GERMAN[2] as Made;
    const wrong: readonly PairSpec[] = [
      {
        from: 'de',
        to: 'en',
        parts: GERMAN.map((each) =>
          each === vocab ? { ...each.part, rawSha256: sha(bytesOf(5, 10)) } : each.part,
        ),
      },
    ];
    const packs = packsWith(server().hop, { pairs: wrong });
    packs.download('de');
    await until(packs, 'de', kind('ready'));
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await packs.files('de')).toBeNull();
    expect(errors).toHaveBeenCalledWith('Oriel: a language file is not as it was pinned (hash).');
    await vi.waitFor(() => expect(existsSync(fileOf(vocab.part))).toBe(false), {
      timeout: 5000,
      interval: 10,
    });
    expect(filesOf(packs, 'de')).toEqual({ kind: 'absent' });
  });

  it('refuses a file that unpacks to more than its pin says', async () => {
    const model = GERMAN[0] as Made;
    const wrong: readonly PairSpec[] = [
      {
        from: 'de',
        to: 'en',
        parts: GERMAN.map((each) =>
          each === model ? { ...each.part, rawBytes: each.raw.length - 1 } : each.part,
        ),
      },
    ];
    const packs = packsWith(server().hop, { pairs: wrong });
    packs.download('de');
    await until(packs, 'de', kind('ready'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await packs.files('de')).toBeNull();
  });
});

describe('remove', () => {
  it('deletes all three files and their records', async () => {
    const packs = await downloaded();
    alwaysTranslate(record).set(['de']);
    packs.remove('de');
    expect(filesOf(packs, 'de')).toEqual({ kind: 'absent' });
    await vi.waitFor(
      () => expect(readdirSync(folder).filter((name) => name.startsWith('de-en'))).toEqual([]),
      {
        timeout: 5000,
        interval: 10,
      },
    );
    expect(readTranslationDocument(record.read())).toEqual({ checked: new Map(), always: ['de'] });
    expect(await packs.files('de')).toBeNull();
  });

  it('stops a download that runs', async () => {
    const model = GERMAN[0] as Made;
    const { hop } = server((url) => (url === model.part.url ? { holdAt: 512 } : {}));
    const packs = packsWith(hop);
    packs.download('de');
    await until(packs, 'de', (files) => files.kind === 'downloading' && files.receivedBytes >= 512);
    packs.remove('de');
    await vi.waitFor(() => expect(existsSync(`${fileOf(model.part)}.part`)).toBe(false), {
      timeout: 5000,
      interval: 10,
    });
    expect(filesOf(packs, 'de')).toEqual({ kind: 'absent' });
  });
});

describe('where nothing is kept on disk', () => {
  it('fetches nothing, removes nothing and gives no files', async () => {
    const { hop, asked } = server();
    const packs = packsWith(hop, { folder: null });
    expect(packs.writable).toBe(false);
    expect(packs.get().map((pack) => pack.files)).toEqual([{ kind: 'absent' }, { kind: 'absent' }]);
    packs.download('de');
    packs.remove('de');
    packs.cancel('de');
    await pause();
    expect(asked).toEqual([]);
    expect(filesOf(packs, 'de')).toEqual({ kind: 'absent' });
    expect(await packs.files('de')).toBeNull();
    expect(packs.has('de')).toBe(true);
  });
});

describe('close', () => {
  it('stops what runs, keeps what came, and does nothing more', async () => {
    const model = GERMAN[0] as Made;
    const { hop, asked } = server((url) => (url === model.part.url ? { holdAt: 512 } : {}));
    const packs = packsWith(hop);
    packs.download('de');
    await until(packs, 'de', (files) => files.kind === 'downloading' && files.receivedBytes >= 512);
    packs.close();
    packs.download('ja');
    await pause();
    expect(asked).toEqual([model.part.url]);
    expect(existsSync(`${fileOf(model.part)}.part`)).toBe(true);
    expect(await packs.files('de')).toBeNull();
  });
});
