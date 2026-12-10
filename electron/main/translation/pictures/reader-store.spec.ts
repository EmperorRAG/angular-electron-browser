import { createHash } from 'node:crypto';
import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LanguageFiles, PictureReader } from '@oriel/contract';
import type { FileState } from '../../ai/ai-state';
import { FIRST_WAIT_MS } from '../../ai/download-rules';
import type { Hop } from '../../ai/model-download';
import type { Timers } from '../../ipc/throttle';
import { createMemoryStorage } from '../../persistence/memory-storage';
import type { JsonFile } from '../../services';
import { readPicturesDocument } from './pictures-document';
import { READER_KINDS, readerFileName, readerPartId } from './reader-catalogue';
import { createReaders, type ReadersDeps, readerState, sameReader } from './reader-store';
import type { ReaderFiles, ReaderPart, Readers, ReaderSpec } from './types';

const root = mkdtempSync(path.join(os.tmpdir(), 'oriel-reader-store-'));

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

// ---------------------------------------------------------------------------------------------------------
// A server of the files, of this spec's own, on this computer's loopback at a port the system picks.

interface Serve {
  /** Other bytes of the same length, for the file at this address. */
  readonly bytes?: Uint8Array;
  /** After this many bytes, the body goes silent until the client lets go. */
  readonly holdAt?: number;
  readonly status?: number;
}

/** What the server does for each address: as the test says, or as the catalogue's file is. */
let serve: (url: string) => Serve = () => ({});
/** Every address asked for, in order, and the range each asked for. */
let asked: string[] = [];
let ranges: (string | undefined)[] = [];
/** Bodies being read at once, and the most of them at any time. */
let reading = 0;
let most = 0;
let origin = '';
const byUrl = new Map<string, Uint8Array>();

const server = http.createServer((request, response) => {
  const url = `${origin}${request.url ?? ''}`;
  asked.push(url);
  ranges.push(request.headers.range);
  const file = byUrl.get(url);
  const { bytes = file, holdAt, status } = serve(url);
  if (!bytes || (status !== undefined && status !== 200)) {
    response.writeHead(status ?? 404).end();
    return;
  }
  const size = bytes.length;
  const range = request.headers.range;
  const from = range ? Number(/^bytes=(\d+)-$/.exec(range)?.[1] ?? 0) : 0;
  response.writeHead(range ? 206 : 200, {
    'content-length': String(size - from),
    ...(range ? { 'content-range': `bytes ${from}-${size - 1}/${size}` } : {}),
  });
  let at = from;
  const next = (): void => {
    if (response.destroyed) {
      return;
    }
    if (at >= size) {
      response.end();
      return;
    }
    if (holdAt !== undefined && at >= holdAt) {
      // Silent until the client goes.
      return;
    }
    const end = Math.min(at + 512, size, holdAt ?? size);
    response.write(bytes.subarray(at, end));
    at = end;
    setImmediate(next);
  };
  next();
});

/** One request on Node's own `http`, as `net-hop.ts` makes one on Electron's: it follows nothing. */
const hop: Hop = (url, request) =>
  new Promise((resolve, reject) => {
    const asking = http.get(
      url,
      { headers: request.headers, signal: request.signal, agent: false },
      (response) => {
        response.on('error', () => undefined);
        resolve({
          status: response.statusCode ?? 0,
          header: (name) => {
            const value = response.headers[name];
            return value === undefined ? null : Array.isArray(value) ? value.join(', ') : value;
          },
          body: (async function* () {
            reading += 1;
            most = Math.max(most, reading);
            try {
              for await (const chunk of response) {
                yield chunk as Uint8Array;
              }
            } finally {
              reading -= 1;
            }
          })(),
          cancel: () => response.destroy(),
        });
      },
    );
    asking.on('error', reject);
  });

// ---------------------------------------------------------------------------------------------------------
// Two readers of made-up files.

interface Made {
  readonly part: ReaderPart;
  readonly bytes: Uint8Array;
}

let JAPANESE: readonly Made[] = [];
let KOREAN: readonly Made[] = [];
let SPECS: readonly ReaderSpec[] = [];

function made(from: string, kind: ReaderPart['kind'], seed: number): Made {
  const bytes = bytesOf(seed, 3000 + seed * 10);
  const part: ReaderPart = {
    kind,
    id: readerPartId(from, kind),
    file: readerFileName(from, kind),
    url: `${origin}/readers/${readerFileName(from, kind)}`,
    sizeBytes: bytes.length,
    sha256: sha(bytes),
  };
  byUrl.set(part.url, bytes);
  return { part, bytes };
}

const at = (list: readonly Made[], index: number): Made => list[index] as Made;

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  JAPANESE = READER_KINDS.map((kind, index) => made('ja', kind, index + 1));
  KOREAN = READER_KINDS.map((kind, index) => made('ko', kind, index + 11));
  SPECS = [
    { from: 'ja', parts: JAPANESE.map((each) => each.part) },
    { from: 'ko', parts: KOREAN.map((each) => each.part) },
  ];
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  rmSync(root, { recursive: true, force: true });
});

/** Real timers, except that a wait between tries passes at once. */
const QUICK: Timers = {
  now: () => performance.now(),
  setTimeout: (run, ms) => setTimeout(run, ms >= FIRST_WAIT_MS ? 0 : ms),
  clearTimeout: (handle) => clearTimeout(handle as Parameters<typeof clearTimeout>[0]),
};

let folder: string;
let record: JsonFile;
let count = 0;
const open: Readers[] = [];
/**
 * Runs once, the next time the record of what was hashed is read: a file's record is read after its stats are
 * taken and before it is opened, so this is the instant between Oriel's look at a file and its use of it. With
 * `passing`, that many reads go by first: `files` looks at the reader's files one by one, in their order.
 */
let between: (() => void) | null = null;
let passing = 0;

beforeEach(() => {
  folder = path.join(root, `case-${++count}`, 'pictures');
  const inner = createMemoryStorage().file('pictures');
  between = null;
  passing = 0;
  record = {
    read() {
      const value = inner.read();
      if (between && passing > 0) {
        passing -= 1;
        return value;
      }
      const run = between;
      between = null;
      run?.();
      return value;
    },
    write: (value) => inner.write(value),
  };
  serve = () => ({});
  asked = [];
  ranges = [];
  most = 0;
  for (const each of open.splice(0)) {
    each.close();
  }
});

const fileOf = (part: ReaderPart): string => path.join(folder, part.file);

function readersWith(change: Partial<ReadersDeps> = {}): Readers {
  const readers = createReaders({
    specs: SPECS,
    folder,
    record,
    hop,
    rule: { loopbackHttp: true },
    freeBytes: () => undefined,
    timers: QUICK,
    stallMs: 500,
    ...change,
  });
  open.push(readers);
  return readers;
}

const filesOf = (readers: Readers, from: string): LanguageFiles | undefined =>
  readers.get().find((reader) => reader.from === from)?.files;

/** Resolves once the reader's files are as `wanted` says. */
function until(
  readers: Readers,
  from: string,
  wanted: (files: LanguageFiles) => boolean,
): Promise<LanguageFiles> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`still ${JSON.stringify(filesOf(readers, from))}`)),
      5000,
    );
    const look = (): boolean => {
      const files = filesOf(readers, from);
      if (!files || !wanted(files)) {
        return false;
      }
      clearTimeout(timer);
      stop();
      resolve(files);
      return true;
    };
    const stop = readers.subscribe(look);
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

const sizeOf = (list: readonly Made[]): number =>
  list.reduce((sum, each) => sum + each.bytes.length, 0);

/** Puts the Japanese files in place and records them, as a download that ended would have. */
async function downloaded(): Promise<Readers> {
  const readers = readersWith();
  readers.download('ja');
  await until(readers, 'ja', kind('ready'));
  return readers;
}

/** Writes `bytes` over the start of `file` in place: the same file on the disk, other bytes. */
function overwrite(file: string, bytes: Uint8Array): void {
  const descriptor = openSync(file, 'r+');
  try {
    writeSync(descriptor, bytes, 0, bytes.length, 0);
  } finally {
    closeSync(descriptor);
  }
}

describe('readerState and sameReader', () => {
  const spec: ReaderSpec = {
    from: 'ja',
    parts: READER_KINDS.map((each, index) => ({
      kind: each,
      id: readerPartId('ja', each),
      file: readerFileName('ja', each),
      url: `https://files.example/${each}`,
      sizeBytes: 100 * (index + 1),
      sha256: 'a'.repeat(64),
    })),
  };
  const READY: FileState = { kind: 'ready' };
  const ABSENT: FileState = { kind: 'absent' };

  it('say the four files as one, with what Download fetches', () => {
    expect(readerState(spec, [READY, READY, READY, READY])).toEqual({
      from: 'ja',
      sizeBytes: 1000,
      files: { kind: 'ready' },
    });
    expect(
      readerState(spec, [READY, { kind: 'downloading', receivedBytes: 50 }, ABSENT, ABSENT]),
    ).toEqual({ from: 'ja', sizeBytes: 1000, files: { kind: 'downloading', receivedBytes: 150 } });
    expect(
      readerState(spec, [
        READY,
        { kind: 'failed', reason: 'gone', receivedBytes: 0 },
        ABSENT,
        ABSENT,
      ]).files,
    ).toEqual({ kind: 'failed', reason: 'gone' });
    expect(readerState(spec, []).files).toEqual({ kind: 'absent' });
  });

  it('tell two states apart by what the window UI is shown', () => {
    const base: PictureReader = { from: 'ja', sizeBytes: 10, files: { kind: 'absent' } };
    expect(sameReader(base, { ...base })).toBe(true);
    expect(sameReader(base, { ...base, from: 'ko' })).toBe(false);
    expect(sameReader(base, { ...base, sizeBytes: 11 })).toBe(false);
    expect(sameReader(base, { ...base, files: { kind: 'ready' } })).toBe(false);
    const downloading = (receivedBytes: number): PictureReader => ({
      ...base,
      files: { kind: 'downloading', receivedBytes },
    });
    expect(sameReader(downloading(1), downloading(1))).toBe(true);
    expect(sameReader(downloading(1), downloading(2))).toBe(false);
    const failed = (reason: 'network' | 'disk'): PictureReader => ({
      ...base,
      files: { kind: 'failed', reason },
    });
    expect(sameReader(failed('network'), failed('network'))).toBe(true);
    expect(sameReader(failed('network'), failed('disk'))).toBe(false);
  });
});

describe('the store of readers’ files at start', () => {
  it('offers each reader, with what its download fetches, and finds nothing', () => {
    const readers = readersWith();
    expect(readers.writable).toBe(true);
    expect(readers.get()).toEqual([
      { from: 'ja', sizeBytes: sizeOf(JAPANESE), files: { kind: 'absent' } },
      { from: 'ko', sizeBytes: sizeOf(KOREAN), files: { kind: 'absent' } },
    ]);
    expect(readers.has('ja')).toBe(true);
    expect(readers.has('de')).toBe(false);
  });

  it('is ready for files that are as they were when they were hashed', async () => {
    (await downloaded()).close();
    asked = [];
    const again = readersWith();
    expect(filesOf(again, 'ja')).toEqual({ kind: 'ready' });
    expect(filesOf(again, 'ko')).toEqual({ kind: 'absent' });
    await pause();
    expect(asked).toEqual([]);
  });

  it('hashes files that nobody recorded before it says they are ready', async () => {
    mkdirSync(folder, { recursive: true });
    for (const each of JAPANESE) {
      writeFileSync(fileOf(each.part), each.bytes);
    }
    const readers = readersWith();
    expect(filesOf(readers, 'ja')?.kind).toBe('downloading');
    await until(readers, 'ja', kind('ready'));
    expect([...readPicturesDocument(record.read()).checked.keys()].sort()).toEqual(
      JAPANESE.map((each) => each.part.id).sort(),
    );
    expect(asked).toEqual([]);
  });

  it('refuses a catalogue’s file whose name is not a reader’s file name', () => {
    const japanese = SPECS[0] as ReaderSpec;
    const wrong: ReaderSpec = {
      from: 'ja',
      parts: japanese.parts.map((each, index) =>
        index === 0 ? { ...each, file: '../ja.detector.onnx' } : each,
      ),
    };
    expect(() => readersWith({ specs: [wrong] })).toThrow();
    expect(() =>
      readersWith({
        specs: [
          {
            from: 'ja',
            parts: japanese.parts.map((each, index) =>
              index === 3 ? { ...each, file: 'ja.vocab.gguf' } : each,
            ),
          },
        ],
      }),
    ).toThrow();
  });
});

describe('a download', () => {
  it('fetches the four files one after the other, and the reader is then ready', async () => {
    const readers = readersWith();
    const seen: LanguageFiles[] = [];
    readers.subscribe(() => {
      const files = filesOf(readers, 'ja');
      if (files) {
        seen.push(files);
      }
    });
    readers.download('ja');
    expect(filesOf(readers, 'ja')?.kind).toBe('downloading');
    await until(readers, 'ja', kind('ready'));
    expect(asked).toEqual(JAPANESE.map((each) => each.part.url));
    expect(most).toBe(1);
    expect(seen.some((files) => files.kind === 'downloading' && files.receivedBytes > 0)).toBe(
      true,
    );
    expect(readdirSync(folder).sort()).toEqual(JAPANESE.map((each) => each.part.file).sort());
    expect([...readPicturesDocument(record.read()).checked.keys()].sort()).toEqual(
      JAPANESE.map((each) => each.part.id).sort(),
    );
  });

  it('of two readers waits in one line: one file is fetched at a time', async () => {
    const readers = readersWith();
    readers.download('ja');
    readers.download('ko');
    await Promise.all([until(readers, 'ja', kind('ready')), until(readers, 'ko', kind('ready'))]);
    expect(most).toBe(1);
    expect(asked).toEqual([...JAPANESE, ...KOREAN].map((each) => each.part.url));
  });

  it('asks nothing of this computer under Oriel’s own rule, and fails: the pinned address cannot be asked', async () => {
    const readers = readersWith({ rule: { loopbackHttp: false } });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    readers.download('ja');
    expect(await until(readers, 'ja', kind('failed'))).toEqual({
      kind: 'failed',
      reason: 'gone',
    });
    await pause();
    expect(asked).toEqual([]);
  });

  it('that brings a file other than its pin fails as a mismatch, and stops the others', async () => {
    const encoder = at(JAPANESE, 1);
    const decoder = at(JAPANESE, 2);
    // The decoder is fetched while the encoder is hashed, and its body never ends: only a stop ends it.
    serve = (url) =>
      url === encoder.part.url
        ? { bytes: bytesOf(99, encoder.bytes.length) }
        : url === decoder.part.url
          ? { holdAt: 512 }
          : {};
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const readers = readersWith();
    readers.download('ja');
    expect(await until(readers, 'ja', kind('failed'))).toEqual({
      kind: 'failed',
      reason: 'mismatch',
    });
    await vi.waitFor(() => expect(reading).toBe(0), { timeout: 5000, interval: 10 });
    await pause();
    expect(filesOf(readers, 'ja')).toEqual({ kind: 'failed', reason: 'mismatch' });
    expect(asked.slice(0, 2)).toEqual([at(JAPANESE, 0).part.url, encoder.part.url]);
    expect(asked.slice(2).every((url) => url === decoder.part.url)).toBe(true);
    expect(existsSync(fileOf(encoder.part))).toBe(false);
    expect(existsSync(`${fileOf(encoder.part)}.part`)).toBe(false);
    expect(existsSync(fileOf(decoder.part))).toBe(false);
    expect(await readers.files('ja')).toBeNull();
  });

  it('from an address that is gone fails as gone, and the other files are not fetched', async () => {
    const detector = at(JAPANESE, 0);
    serve = (url) => (url === detector.part.url ? { status: 404 } : {});
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const readers = readersWith();
    readers.download('ja');
    expect(await until(readers, 'ja', kind('failed'))).toEqual({
      kind: 'failed',
      reason: 'gone',
    });
    await pause();
    expect(asked).toEqual([detector.part.url]);
    expect(filesOf(readers, 'ja')).toEqual({ kind: 'failed', reason: 'gone' });
  });

  it('that is cancelled keeps what came, fetches no more, and goes on from there', async () => {
    const detector = at(JAPANESE, 0);
    let hold = true;
    serve = (url) => (hold && url === detector.part.url ? { holdAt: 1024 } : {});
    const readers = readersWith();
    readers.download('ja');
    await vi.waitFor(
      () =>
        expect(
          existsSync(`${fileOf(detector.part)}.part`) &&
            statSync(`${fileOf(detector.part)}.part`).size,
        ).toBe(1024),
      { timeout: 5000, interval: 10 },
    );
    readers.cancel('ja');
    expect(await until(readers, 'ja', kind('absent'))).toEqual({ kind: 'absent' });
    await pause();
    const before = asked.length;
    expect(asked.every((url) => url === detector.part.url)).toBe(true);
    expect(statSync(`${fileOf(detector.part)}.part`).size).toBe(1024);
    hold = false;
    readers.download('ja');
    await until(readers, 'ja', kind('ready'));
    // The detector asked again, from where it stopped, and then the other three.
    expect(asked.slice(before)).toEqual(JAPANESE.map((each) => each.part.url));
    expect(ranges[before]).toBe('bytes=1024-');
    const files = await readers.files('ja');
    expect(same(files?.detector, detector.bytes)).toBe(true);
  });
});

describe('files', () => {
  it('gives the four files, the very bytes pinned, once the reader is ready', async () => {
    const readers = readersWith();
    expect(await readers.files('ja')).toBeNull();
    readers.download('ja');
    await until(readers, 'ja', kind('ready'));
    const files = (await readers.files('ja')) as ReaderFiles;
    expect(Object.keys(files).sort()).toEqual(['decoder', 'detector', 'encoder', 'vocab']);
    for (const [index, each] of READER_KINDS.entries()) {
      expect(same(files[each], at(JAPANESE, index).bytes)).toBe(true);
    }
    expect(await readers.files('ko')).toBeNull();
    expect(await readers.files('de')).toBeNull();
  });

  it('reads and hashes a file larger than one piece of its reading whole', async () => {
    // Three pieces of four MiB, the last of them short.
    const encoder = made('zh', 'encoder', 7);
    const large = bytesOf(7, 9 * 1024 * 1024 + 123);
    byUrl.set(encoder.part.url, large);
    const parts = READER_KINDS.map((each, index) =>
      each === 'encoder'
        ? { ...encoder.part, sizeBytes: large.length, sha256: sha(large) }
        : made('zh', each, 20 + index).part,
    );
    const readers = readersWith({ specs: [{ from: 'zh', parts }] });
    readers.download('zh');
    await until(readers, 'zh', kind('ready'));
    const files = await readers.files('zh');
    expect(same(files?.encoder, large)).toBe(true);
  });

  it('answers nothing for a reader that is not ready, and looks into none of its files', async () => {
    const detector = at(JAPANESE, 0);
    mkdirSync(folder, { recursive: true });
    writeFileSync(fileOf(detector.part), detector.bytes);
    const readers = readersWith();
    await vi.waitFor(
      () => expect(readPicturesDocument(record.read()).checked.has(detector.part.id)).toBe(true),
      { timeout: 5000, interval: 10 },
    );
    await pause();
    // The detector is ready and would be hashed again before its next use; the other three are not there.
    utimesSync(fileOf(detector.part), new Date(2001, 1, 1), new Date(2001, 1, 1));
    let told = 0;
    readers.subscribe(() => (told += 1));
    expect(await readers.files('ja')).toBeNull();
    await pause();
    expect(told).toBe(0);
    expect(filesOf(readers, 'ja')).toEqual({ kind: 'absent' });
  });

  it.runIf(process.platform !== 'win32')(
    'never reads a file through a link put in its place after it was looked at',
    async () => {
      const readers = await downloaded();
      const detector = at(JAPANESE, 0);
      const elsewhere = path.join(path.dirname(folder), 'elsewhere.onnx');
      between = () => {
        renameSync(fileOf(detector.part), elsewhere);
        symlinkSync(elsewhere, fileOf(detector.part));
      };
      expect(await readers.files('ja')).toBeNull();
      expect(between).toBeNull();
      // What the link led to is left as it was.
      expect(statSync(elsewhere).size).toBe(detector.bytes.length);
    },
  );

  it('never reads a file that has grown since it was looked at', async () => {
    const readers = await downloaded();
    const detector = at(JAPANESE, 0);
    between = () => appendFileSync(fileOf(detector.part), new Uint8Array([1, 2, 3]));
    expect(await readers.files('ja')).toBeNull();
    expect(between).toBeNull();
  });

  it('hashes a file again that was touched, and gives it when it is still the pinned one', async () => {
    const readers = await downloaded();
    const vocab = at(JAPANESE, 3);
    utimesSync(fileOf(vocab.part), new Date(2001, 1, 1), new Date(2001, 1, 1));
    const files = await readers.files('ja');
    expect(same(files?.vocab, vocab.bytes)).toBe(true);
    expect(filesOf(readers, 'ja')).toEqual({ kind: 'ready' });
  });

  it('refuses a file that was changed on the disk, and deletes it, so it alone is fetched anew', async () => {
    const readers = await downloaded();
    const decoder = at(JAPANESE, 2);
    writeFileSync(fileOf(decoder.part), bytesOf(77, decoder.bytes.length));
    expect(await readers.files('ja')).toBeNull();
    expect(existsSync(fileOf(decoder.part))).toBe(false);
    expect(filesOf(readers, 'ja')).toEqual({ kind: 'absent' });
    asked = [];
    readers.download('ja');
    await until(readers, 'ja', kind('ready'));
    expect(asked).toEqual([decoder.part.url]);
    const files = await readers.files('ja');
    expect(same(files?.decoder, decoder.bytes)).toBe(true);
  });

  it('refuses bytes changed in place after the file was looked at, and deletes the file', async () => {
    const readers = await downloaded();
    const detector = at(JAPANESE, 0);
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // The same file, at the same size, with other bytes: its look said it was the file that hashed.
    between = () => overwrite(fileOf(detector.part), bytesOf(55, 64));
    expect(await readers.files('ja')).toBeNull();
    expect(between).toBeNull();
    expect(errors).toHaveBeenCalledWith("Oriel: a picture reader's file is not as it was pinned.");
    expect(filesOf(readers, 'ja')).toEqual({ kind: 'absent' });
    await vi.waitFor(() => expect(existsSync(fileOf(detector.part))).toBe(false), {
      timeout: 5000,
      interval: 10,
    });
    expect(readPicturesDocument(record.read()).checked.has(detector.part.id)).toBe(false);
  });
});

describe('remove', () => {
  it('deletes all four files and their records, and no other reader’s', async () => {
    const readers = await downloaded();
    readers.download('ko');
    await until(readers, 'ko', kind('ready'));
    readers.remove('ja');
    expect(filesOf(readers, 'ja')).toEqual({ kind: 'absent' });
    await vi.waitFor(
      () => expect(readdirSync(folder).filter((name) => name.startsWith('ja.'))).toEqual([]),
      { timeout: 5000, interval: 10 },
    );
    expect([...readPicturesDocument(record.read()).checked.keys()].sort()).toEqual(
      KOREAN.map((each) => each.part.id).sort(),
    );
    expect(await readers.files('ja')).toBeNull();
    expect(filesOf(readers, 'ko')).toEqual({ kind: 'ready' });
  });

  it('stops a download that runs', async () => {
    const detector = at(JAPANESE, 0);
    serve = (url) => (url === detector.part.url ? { holdAt: 512 } : {});
    const readers = readersWith();
    readers.download('ja');
    await until(
      readers,
      'ja',
      (files) => files.kind === 'downloading' && files.receivedBytes >= 512,
    );
    readers.remove('ja');
    await vi.waitFor(() => expect(existsSync(`${fileOf(detector.part)}.part`)).toBe(false), {
      timeout: 5000,
      interval: 10,
    });
    expect(filesOf(readers, 'ja')).toEqual({ kind: 'absent' });
    await vi.waitFor(() => expect(reading).toBe(0), { timeout: 5000, interval: 10 });
    await pause();
    expect(asked.every((url) => url === detector.part.url)).toBe(true);
  });
});

describe('where nothing is kept on disk', () => {
  it('fetches nothing, removes nothing and gives no files', async () => {
    const readers = readersWith({ folder: null });
    expect(readers.writable).toBe(false);
    expect(readers.get().map((reader) => reader.files)).toEqual([
      { kind: 'absent' },
      { kind: 'absent' },
    ]);
    readers.download('ja');
    readers.remove('ja');
    readers.cancel('ja');
    await pause();
    expect(asked).toEqual([]);
    expect(filesOf(readers, 'ja')).toEqual({ kind: 'absent' });
    expect(await readers.files('ja')).toBeNull();
    expect(readers.has('ja')).toBe(true);
    expect(existsSync(folder)).toBe(false);
  });
});

describe('close', () => {
  it('stops what runs, keeps what came, and does nothing more', async () => {
    const detector = at(JAPANESE, 0);
    serve = (url) => (url === detector.part.url ? { holdAt: 512 } : {});
    const readers = readersWith();
    readers.download('ja');
    await until(
      readers,
      'ja',
      (files) => files.kind === 'downloading' && files.receivedBytes >= 512,
    );
    readers.close();
    readers.download('ko');
    readers.remove('ja');
    await vi.waitFor(() => expect(reading).toBe(0), { timeout: 5000, interval: 10 });
    await pause();
    expect(asked.every((url) => url === detector.part.url)).toBe(true);
    expect(existsSync(`${fileOf(detector.part)}.part`)).toBe(true);
    expect(await readers.files('ja')).toBeNull();
  });

  it('gives no files after it, also of a reader that was ready', async () => {
    const readers = await downloaded();
    readers.close();
    expect(await readers.files('ja')).toBeNull();
    expect(JAPANESE.every((each) => existsSync(fileOf(each.part)))).toBe(true);
  });

  it('gives no files when it comes while the last of them is read', async () => {
    const readers = await downloaded();
    // The vocabulary's look is the fourth: the other three have been read by then.
    passing = 3;
    between = () => readers.close();
    expect(await readers.files('ja')).toBeNull();
    expect(between).toBeNull();
    expect(JAPANESE.every((each) => existsSync(fileOf(each.part)))).toBe(true);
  });
});
