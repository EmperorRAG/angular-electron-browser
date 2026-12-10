import { describe, expect, it, vi } from 'vitest';
import {
  MAX_PICTURE_BYTES,
  MAX_PICTURE_PIXELS,
  MAX_PICTURE_SIDE,
  MAX_READ_LINE_LENGTH,
  MAX_READ_LINES,
  MAX_READER_BINARY_BYTES,
  MAX_READER_FILE_BYTES,
  READER_IDLE_MS,
  READER_LOAD_MS,
  READER_READ_MS,
  READER_SIDE,
  READER_START_MS,
  readingSize,
  type ReadLine,
  type ToReader,
} from '../../../engines/reader-protocol';
import { createReaderClient, MAX_VIEWS_PER_READ } from './reader-client';
import type { PictureBytes, ReadAnswer, ReaderClientDeps, ReaderFiles, ReaderLink } from './types';

const WASM = new Uint8Array([0, 97, 115, 109]);
const JA: ReaderFiles = {
  detector: new Uint8Array([1]),
  encoder: new Uint8Array([2]),
  decoder: new Uint8Array([3]),
  vocab: new Uint8Array([4]),
};
const KO: ReaderFiles = {
  detector: new Uint8Array([5]),
  encoder: new Uint8Array([6]),
  decoder: new Uint8Array([7]),
  vocab: new Uint8Array([8]),
};
/** The first bytes of a PNG of `width` by `height`, as its header is read: its signature and its `IHDR`. */
function pngOf(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  const view = new DataView(bytes.buffer);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  view.setUint32(8, 13);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

/** The first bytes of a JPEG of `width` by `height`: its start of image, then its frame's header. */
function jpegOf(width: number, height: number): Uint8Array {
  return new Uint8Array([
    0xff,
    0xd8,
    0xff,
    0xc0,
    0x00,
    0x0b,
    0x08,
    height >> 8,
    height & 0xff,
    width >> 8,
    width & 0xff,
    0x01,
    0x01,
    0x11,
    0x00,
  ]);
}

/** Pictures of 100 by 50, which a reader answers in those sides. */
const PNG: PictureBytes = { mime: 'image/png', bytes: pngOf(100, 50) };
const JPEG: PictureBytes = { mime: 'image/jpeg', bytes: jpegOf(100, 50) };

/**
 * A `Uint8Array` that says it has `length` bytes without holding them, so that a limit of hundreds of megabytes
 * is tried without allocating it. Its buffer says the same, so that `exactBytes` takes it as it is; the guards
 * read only `byteLength`. What it holds is `PNG`'s header, so that a picture of it is answered as `PNG` is.
 */
const sized = (length: number): Uint8Array => {
  const buffer = pngOf(100, 50).buffer;
  Object.defineProperty(buffer, 'byteLength', { value: length });
  const view = new Uint8Array(buffer);
  Object.defineProperty(view, 'byteLength', { value: length });
  return view;
};

const line = (x: number, y: number, w: number, h: number, text: string): ReadLine => ({
  x,
  y,
  w,
  h,
  text,
});

/** Lets every promise and every reply of a fake link run. */
const settle = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

/** Timers on a clock that moves only when told to. */
function fakeClock() {
  let now = 0;
  let handles = 0;
  const waiting = new Map<number, { readonly at: number; readonly run: () => void }>();
  return {
    timers: {
      now: () => now,
      setTimeout: (run: () => void, ms: number): unknown => {
        handles += 1;
        waiting.set(handles, { at: now + ms, run });
        return handles;
      },
      clearTimeout: (handle: unknown): void => {
        waiting.delete(handle as number);
      },
    },
    /** Moves the clock on by `ms`, running each timer whose time comes. */
    advance(ms: number): void {
      const until = now + ms;
      for (;;) {
        const next = [...waiting]
          .filter(([, timer]) => timer.at <= until)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (next === undefined) {
          break;
        }
        waiting.delete(next[0]);
        now = next[1].at;
        next[1].run();
      }
      now = until;
    },
    waiting: () => waiting.size,
  };
}

/** No reply to a message. */
const SILENT = Symbol('silent');
type Responder = (message: ToReader) => unknown;

/** What a reader that works says: one line for each picture, `猫` for a PNG and `犬` for anything else. */
const working: Responder = (message) => {
  switch (message.type) {
    case 'start':
      return { type: 'ready' };
    case 'load':
      return { type: 'loaded', from: message.from };
    case 'read':
      return {
        type: 'read',
        id: message.id,
        width: 100,
        height: 50,
        lines: [line(1, 2, 30, 20, message.mime === 'image/png' ? '猫' : '犬')],
      };
    case 'drop':
      return SILENT;
  }
};

const CAT: ReadAnswer = { ok: true, width: 100, height: 50, lines: [line(1, 2, 30, 20, '猫')] };
const DOG: ReadAnswer = { ok: true, width: 100, height: 50, lines: [line(1, 2, 30, 20, '犬')] };

interface FakeLink {
  readonly link: ReaderLink;
  readonly posted: ToReader[];
  /** Sends `data` to main as the view would. */
  say(data: unknown): void;
  /** Ends the view's process. */
  die(): void;
  readonly ended: () => boolean;
}

function fakeLink(responder: () => Responder): FakeLink {
  const posted: ToReader[] = [];
  let heard: ((data: unknown) => void) | null = null;
  let ended = false;
  let die = (): void => undefined;
  const gone = new Promise<void>((resolve) => {
    die = resolve;
  });
  const say = (data: unknown): void => {
    heard?.(data);
  };
  return {
    link: {
      post(message) {
        posted.push(message);
        const reply = responder()(message);
        if (reply !== SILENT) {
          queueMicrotask(() => {
            say(reply);
          });
        }
      },
      listen(listener) {
        heard = listener;
      },
      gone,
      end() {
        ended = true;
        // As a real link's does: closing its port and its contents ends the view, and `gone` follows.
        die();
      },
    },
    posted,
    say,
    die: () => {
      die();
    },
    ended: () => ended,
  };
}

function setup() {
  const clock = fakeClock();
  const links: FakeLink[] = [];
  const files = new Map<string, ReaderFiles | null>([
    ['ja', JA],
    ['ko', KO],
  ]);
  let responder: Responder = working;
  const deps = {
    open: vi.fn(async (): Promise<ReaderLink> => {
      const link = fakeLink(() => responder);
      links.push(link);
      return link.link;
    }),
    wasm: vi.fn(async (): Promise<Uint8Array | null> => WASM),
    files: vi.fn(async (from: string): Promise<ReaderFiles | null> => files.get(from) ?? null),
    timers: clock.timers,
  } satisfies ReaderClientDeps;
  const client = createReaderClient(deps);
  return {
    client,
    deps,
    links,
    clock,
    files,
    /** How the readers made from now on answer. */
    respond(next: Responder): void {
      responder = next;
    },
    /** The last link opened. */
    link(): FakeLink {
      const last = links.at(-1);
      if (last === undefined) {
        throw new Error('No link was opened.');
      }
      return last;
    },
  };
}

const never = (): AbortSignal => new AbortController().signal;

/** Follows a promise without waiting for it: `value()` is what it answered, or `undefined` while it waits. */
function follow(promise: Promise<ReadAnswer>) {
  let value: ReadAnswer | undefined;
  let rejected = false;
  promise.then(
    (answer) => {
      value = answer;
    },
    () => {
      rejected = true;
    },
  );
  return { value: () => value, rejected: () => rejected };
}

const types = (posted: readonly ToReader[]): string[] => posted.map((message) => message.type);

/** A reader that starts and loads, and says nothing to a picture. */
const silentOnPictures: Responder = (message) =>
  message.type === 'read' ? SILENT : working(message);

describe('createReaderClient', () => {
  it('opens no link before the first picture', () => {
    const { deps } = setup();
    expect(deps.open).not.toHaveBeenCalled();
    expect(deps.wasm).not.toHaveBeenCalled();
    expect(deps.files).not.toHaveBeenCalled();
  });

  it("opens a link at the first picture: start with the binary, ready, the language's files loaded, the picture", async () => {
    const { client, deps, link } = setup();
    expect(await client.read('ja', PNG, never())).toEqual(CAT);
    expect(deps.open).toHaveBeenCalledTimes(1);
    expect(deps.files).toHaveBeenCalledWith('ja');
    expect(link().posted).toEqual([
      { type: 'start', wasm: WASM },
      { type: 'load', from: 'ja', ...JA },
      { type: 'read', id: 1, from: 'ja', mime: 'image/png', bytes: PNG.bytes },
    ]);
  });

  it('starts the reader that answers by rule when the binary is null', async () => {
    const { client, deps, link } = setup();
    deps.wasm.mockResolvedValue(null);
    await client.read('ja', PNG, never());
    expect(link().posted[0]).toEqual({ type: 'start', wasm: null });
  });

  it('keeps the link and a loaded language for the next picture, and ids only grow', async () => {
    const { client, deps, link } = setup();
    expect(await client.read('ja', PNG, never())).toEqual(CAT);
    expect(await client.read('ja', JPEG, never())).toEqual(DOG);
    expect(deps.open).toHaveBeenCalledTimes(1);
    expect(deps.files).toHaveBeenCalledTimes(1);
    expect(types(link().posted)).toEqual(['start', 'load', 'read', 'read']);
    expect(link().posted[3]).toEqual({
      type: 'read',
      id: 2,
      from: 'ja',
      mime: 'image/jpeg',
      bytes: JPEG.bytes,
    });
  });

  it('loads a second language at its first use, on the same link', async () => {
    const { client, deps, link } = setup();
    await client.read('ja', PNG, never());
    expect(await client.read('ko', PNG, never())).toEqual(CAT);
    expect(deps.open).toHaveBeenCalledTimes(1);
    expect(types(link().posted)).toEqual(['start', 'load', 'read', 'load', 'read']);
    expect(link().posted[3]).toMatchObject({ type: 'load', from: 'ko', detector: KO.detector });
  });

  it("answers files when a language's files are not there, and opens no view for it", async () => {
    const { client, deps, files } = setup();
    files.set('ja', null);
    expect(await client.read('ja', PNG, never())).toEqual({ ok: false, why: 'files' });
    expect(deps.open).not.toHaveBeenCalled();
    files.set('ja', JA);
    expect(await client.read('ja', PNG, never())).toEqual(CAT);
  });

  it('answers files for what is no language, before anything is read or sent', async () => {
    const { client, deps } = setup();
    for (const from of ['', 'JA', 'ja-en', 'japanese', 'j']) {
      expect(await client.read(from, PNG, never()), from).toEqual({ ok: false, why: 'files' });
    }
    expect(deps.files).not.toHaveBeenCalled();
    expect(deps.open).not.toHaveBeenCalled();
  });

  it('answers files for files past their limit, and sends nothing of them', async () => {
    const { client, deps, files } = setup();
    files.set('ja', { ...JA, encoder: sized(MAX_READER_FILE_BYTES + 1) });
    expect(await client.read('ja', PNG, never())).toEqual({ ok: false, why: 'files' });
    expect(deps.open).not.toHaveBeenCalled();
  });

  it('answers picture for a picture past its limits before anything is sent', async () => {
    const { client, deps } = setup();
    const refused: PictureBytes[] = [
      { mime: 'image/png', bytes: sized(MAX_PICTURE_BYTES + 1) },
      { mime: 'image/svg+xml' as PictureBytes['mime'], bytes: PNG.bytes },
      { mime: 'image/png', bytes: [1, 2, 3] as unknown as Uint8Array },
    ];
    for (const picture of refused) {
      expect(await client.read('ja', picture, never())).toEqual({ ok: false, why: 'picture' });
    }
    expect(deps.open).not.toHaveBeenCalled();
    expect(deps.files).not.toHaveBeenCalled();
    expect(
      await client.read('ja', { mime: 'image/png', bytes: sized(MAX_PICTURE_BYTES) }, never()),
    ).toEqual(CAT);
  });

  it('sends one picture at a time, first in first out', async () => {
    const t = setup();
    t.respond(silentOnPictures);
    const first = follow(t.client.read('ja', PNG, never()));
    const second = follow(t.client.read('ja', JPEG, never()));
    await settle();
    expect(types(t.link().posted)).toEqual(['start', 'load', 'read']);
    expect(t.link().posted[2]).toMatchObject({ id: 1, mime: 'image/png' });
    t.link().say({ type: 'read', id: 1, width: 100, height: 50, lines: [] });
    await settle();
    expect(first.value()).toEqual({ ok: true, width: 100, height: 50, lines: [] });
    expect(second.value()).toBeUndefined();
    expect(t.link().posted[3]).toMatchObject({ type: 'read', id: 2, mime: 'image/jpeg' });
    t.link().say({ type: 'unreadable', id: 2 });
    await settle();
    expect(second.value()).toEqual({ ok: false, why: 'picture' });
  });

  describe('the time limits', () => {
    it('gives up on a view that does not open within the start limit, and ends it when it comes', async () => {
      const t = setup();
      let opened = (): void => undefined;
      t.deps.open.mockImplementationOnce(
        () =>
          new Promise<ReaderLink>((resolve) => {
            opened = () => {
              const link = fakeLink(() => working);
              t.links.push(link);
              resolve(link.link);
            };
          }),
      );
      const call = follow(t.client.read('ja', PNG, never()));
      await settle();
      t.clock.advance(READER_START_MS - 1);
      await settle();
      expect(call.value()).toBeUndefined();
      t.clock.advance(1);
      await settle();
      expect(call.value()).toEqual({ ok: false, why: 'reader' });
      opened();
      await settle();
      expect(t.link().ended()).toBe(true);
      expect(t.link().posted).toEqual([]);
    });

    const limits: [string, Responder, number][] = [
      ['not ready within the start limit', () => SILENT, READER_START_MS],
      [
        'not loaded within the load limit',
        (message) => (message.type === 'load' ? SILENT : working(message)),
        READER_LOAD_MS,
      ],
      ['not answering a picture within the read limit', silentOnPictures, READER_READ_MS],
    ];
    for (const [name, responder, ms] of limits) {
      it(`ends a link ${name}, and the call answers reader`, async () => {
        const t = setup();
        t.respond(responder);
        const call = follow(t.client.read('ja', PNG, never()));
        await settle();
        t.clock.advance(ms - 1);
        await settle();
        expect(call.value()).toBeUndefined();
        expect(t.link().ended()).toBe(false);
        t.clock.advance(1);
        await settle();
        expect(call.value()).toEqual({ ok: false, why: 'reader' });
        expect(t.link().ended()).toBe(true);
      });
    }

    it('counts a view that overran against the calls that wait: three calls are all answered after two start limits', async () => {
      const t = setup();
      t.respond(() => SILENT);
      const calls = [PNG, JPEG, PNG].map((picture) =>
        follow(t.client.read('ja', picture, never())),
      );
      await settle();
      t.clock.advance(READER_START_MS);
      await settle();
      expect(calls.map((call) => call.value())).toEqual([
        { ok: false, why: 'reader' },
        undefined,
        undefined,
      ]);
      t.clock.advance(READER_START_MS);
      await settle();
      for (const call of calls) {
        expect(call.value()).toEqual({ ok: false, why: 'reader' });
      }
      expect(t.deps.open).toHaveBeenCalledTimes(2);
    });

    it('the next picture after a link that overran opens a new one', async () => {
      const t = setup();
      t.respond(silentOnPictures);
      const call = follow(t.client.read('ja', PNG, never()));
      await settle();
      t.clock.advance(READER_READ_MS);
      await settle();
      expect(call.value()).toEqual({ ok: false, why: 'reader' });
      t.respond(working);
      expect(await t.client.read('ja', JPEG, never())).toEqual(DOG);
      expect(t.deps.open).toHaveBeenCalledTimes(2);
      expect(types(t.link().posted)).toEqual(['start', 'load', 'read']);
      expect(t.link().posted[2]).toMatchObject({ id: 2 });
    });

    it('the limits are the ones the plan names', () => {
      expect([READER_START_MS, READER_LOAD_MS, READER_READ_MS, READER_IDLE_MS]).toEqual([
        60_000, 180_000, 240_000, 300_000,
      ]);
    });
  });

  describe('what the view says', () => {
    /** Starts a picture, `PNG` unless another is given, and answers it with `reply`. */
    async function answered(reply: (id: number) => unknown, picture = PNG) {
      const t = setup();
      t.respond(silentOnPictures);
      const call = follow(t.client.read('ja', picture, never()));
      await settle();
      const sent = t.link().posted.at(-1);
      t.link().say(reply(sent?.type === 'read' ? sent.id : -1));
      await settle();
      return { t, call };
    }

    it('takes an answer at its limits, boxes inside its sides', async () => {
      const lines = Array.from({ length: MAX_READ_LINES }, (_, i) =>
        line(i, 0, READER_SIDE - i, READER_SIDE, 'あ'.repeat(MAX_READ_LINE_LENGTH)),
      );
      const { t, call } = await answered(
        (id) => ({
          type: 'read',
          id,
          width: READER_SIDE,
          height: READER_SIDE,
          lines,
        }),
        { mime: 'image/png', bytes: pngOf(4_000, 4_000) },
      );
      expect(call.value()).toEqual({ ok: true, width: READER_SIDE, height: READER_SIDE, lines });
      expect(t.link().ended()).toBe(false);
    });

    it('cuts each text of white space at its ends, and drops an empty one', async () => {
      const { call } = await answered((id) => ({
        type: 'read',
        id,
        width: 100,
        height: 50,
        lines: [
          line(0, 0, 10, 10, '  猫 \n'),
          line(0, 10, 10, 10, ' \t\n '),
          line(0, 20, 10, 10, ''),
          line(0, 30, 10, 10, '　犬　'),
          line(0, 40, 10, 10, 'a b'),
        ],
      }));
      expect(call.value()).toEqual({
        ok: true,
        width: 100,
        height: 50,
        lines: [line(0, 0, 10, 10, '猫'), line(0, 30, 10, 10, '犬'), line(0, 40, 10, 10, 'a b')],
      });
    });

    it('answers picture to unreadable, and keeps the link for the next', async () => {
      const { t, call } = await answered((id) => ({ type: 'unreadable', id }));
      expect(call.value()).toEqual({ ok: false, why: 'picture' });
      expect(t.link().ended()).toBe(false);
      t.respond(working);
      expect(await t.client.read('ja', PNG, never())).toEqual(CAT);
      expect(t.deps.open).toHaveBeenCalledTimes(1);
    });

    const hostile: [string, (id: number) => unknown][] = [
      [
        'a box outside its sides',
        (id) => ({ type: 'read', id, width: 100, height: 50, lines: [line(95, 5, 6, 1, '猫')] }),
      ],
      [
        'a side past READER_SIDE',
        (id) => ({ type: 'read', id, width: READER_SIDE + 1, height: 10, lines: [] }),
      ],
      [
        'too many lines',
        (id) => ({
          type: 'read',
          id,
          width: 100,
          height: 50,
          lines: Array.from({ length: MAX_READ_LINES + 1 }, () => line(0, 0, 1, 1, '猫')),
        }),
      ],
      [
        'a text past its limit',
        (id) => ({
          type: 'read',
          id,
          width: 100,
          height: 50,
          lines: [line(0, 0, 1, 1, 'x'.repeat(MAX_READ_LINE_LENGTH + 1))],
        }),
      ],
      ['an unknown id', (id) => ({ type: 'read', id: id + 1, width: 100, height: 50, lines: [] })],
      ['an old id', () => ({ type: 'read', id: 0, width: 100, height: 50, lines: [] })],
      ['unreadable for another id', (id) => ({ type: 'unreadable', id: id + 1 })],
      ['a key more', (id) => ({ type: 'read', id, width: 100, height: 50, lines: [], extra: 1 })],
      [
        'sides other than its picture’s',
        (id) => ({ type: 'read', id, width: 2_048, height: 1, lines: [line(0, 0, 2_048, 1, 'x')] }),
      ],
      [
        'its picture’s sides the other way round',
        (id) => ({ type: 'read', id, width: 50, height: 100, lines: [] }),
      ],
      ['no message at all', () => 'read'],
      ['a failure', (id) => ({ type: 'failed', what: 'read', id, from: 'ja' })],
      ['a ready it was not asked for', () => ({ type: 'ready' })],
      ['a loaded it was not asked for', () => ({ type: 'loaded', from: 'ja' })],
    ];
    for (const [name, reply] of hostile) {
      it(`ends the link on ${name}, and the call answers reader`, async () => {
        const { t, call } = await answered(reply);
        expect(call.value()).toEqual({ ok: false, why: 'reader' });
        expect(t.link().ended()).toBe(true);
      });
    }

    it('takes a larger picture’s answer only in the sides the reader reads it at', async () => {
      const large: PictureBytes = { mime: 'image/jpeg', bytes: jpegOf(3_000, 2_001) };
      const right = await answered(
        (id) => ({ type: 'read', id, width: READER_SIDE, height: 1_366, lines: [] }),
        large,
      );
      expect(right.call.value()).toEqual({
        ok: true,
        width: READER_SIDE,
        height: 1_366,
        lines: [],
      });
      expect(right.t.link().ended()).toBe(false);
      const wrong = await answered(
        (id) => ({ type: 'read', id, width: READER_SIDE, height: 1_365, lines: [] }),
        large,
      );
      expect(wrong.call.value()).toEqual({ ok: false, why: 'reader' });
      expect(wrong.t.link().ended()).toBe(true);
    });

    const unreadable: [
      string,
      PictureBytes,
      { readonly width: number; readonly height: number },
    ][] = [
      [
        'no header main reads',
        { mime: 'image/png', bytes: new Uint8Array([1, 2, 3, 4]) },
        { width: 1, height: 1 },
      ],
      [
        'a header of another kind',
        { mime: 'image/jpeg', bytes: pngOf(100, 50) },
        { width: 100, height: 50 },
      ],
      [
        'a width past the limit',
        { mime: 'image/png', bytes: pngOf(MAX_PICTURE_SIDE + 1, 10) },
        readingSize(MAX_PICTURE_SIDE + 1, 10),
      ],
      [
        'a height past the limit',
        { mime: 'image/png', bytes: pngOf(10, MAX_PICTURE_SIDE + 1) },
        readingSize(10, MAX_PICTURE_SIDE + 1),
      ],
      [
        'pixels past the limit',
        { mime: 'image/png', bytes: pngOf(4_001, MAX_PICTURE_PIXELS / 4_000) },
        readingSize(4_001, MAX_PICTURE_PIXELS / 4_000),
      ],
    ];
    for (const [name, picture, sides] of unreadable) {
      it(`takes only unreadable for a picture with ${name}`, async () => {
        const kept = await answered((id) => ({ type: 'unreadable', id }), picture);
        expect(kept.call.value()).toEqual({ ok: false, why: 'picture' });
        expect(kept.t.link().ended()).toBe(false);
        const ended = await answered((id) => ({ type: 'read', id, ...sides, lines: [] }), picture);
        expect(ended.call.value()).toEqual({ ok: false, why: 'reader' });
        expect(ended.t.link().ended()).toBe(true);
      });
    }

    it('ends the link on a failed start or load', async () => {
      for (const failing of ['start', 'load'] as const) {
        const t = setup();
        t.respond((message) =>
          message.type === failing
            ? { type: 'failed', what: failing, id: null, from: null }
            : working(message),
        );
        expect(await t.client.read('ja', PNG, never())).toEqual({ ok: false, why: 'reader' });
        expect(t.link().ended()).toBe(true);
      }
    });

    it('ends the link when a start is answered loaded, which is not ready', async () => {
      const t = setup();
      t.respond((message) =>
        message.type === 'start' ? { type: 'loaded', from: 'ja' } : working(message),
      );
      expect(await t.client.read('ja', PNG, never())).toEqual({ ok: false, why: 'reader' });
      expect(t.link().ended()).toBe(true);
      expect(types(t.link().posted)).toEqual(['start']);
    });

    it('ends the link on a loaded of another language than the one it loads', async () => {
      const t = setup();
      t.respond((message) =>
        message.type === 'load' ? { type: 'loaded', from: 'ko' } : working(message),
      );
      expect(await t.client.read('ja', PNG, never())).toEqual({ ok: false, why: 'reader' });
      expect(t.link().ended()).toBe(true);
    });

    it('ends the link on a message while nothing is asked, and the next picture opens a new one', async () => {
      const t = setup();
      await t.client.read('ja', PNG, never());
      t.link().say({ type: 'ready' });
      expect(t.link().ended()).toBe(true);
      expect(await t.client.read('ja', PNG, never())).toEqual(CAT);
      expect(t.deps.open).toHaveBeenCalledTimes(2);
    });

    it('ends the link when its process is gone, and the picture out answers reader', async () => {
      const t = setup();
      t.respond(silentOnPictures);
      const call = follow(t.client.read('ja', PNG, never()));
      await settle();
      t.link().die();
      await settle();
      expect(call.value()).toEqual({ ok: false, why: 'reader' });
      expect(t.link().ended()).toBe(true);
    });
  });

  describe('a view that fails under several calls', () => {
    it('answers reader only to the call whose picture was out; the calls that waited go to the next view', async () => {
      const t = setup();
      t.respond(silentOnPictures);
      const first = follow(t.client.read('ja', PNG, never()));
      const second = follow(t.client.read('ja', JPEG, never()));
      await settle();
      t.respond(working);
      t.link().die();
      await settle();
      expect(first.value()).toEqual({ ok: false, why: 'reader' });
      expect(second.value()).toEqual(DOG);
      expect(t.links[0]?.ended()).toBe(true);
      expect(t.deps.open).toHaveBeenCalledTimes(2);
      expect(types(t.link().posted)).toEqual(['start', 'load', 'read']);
      expect(t.link().posted[2]).toMatchObject({ id: 2, mime: 'image/jpeg' });
    });

    it('counts a view that broke the rules once against the calls that wait, though its end is heard again when it is gone', async () => {
      const t = setup();
      t.respond(silentOnPictures);
      const first = follow(t.client.read('ja', PNG, never()));
      const second = follow(t.client.read('ja', JPEG, never()));
      await settle();
      t.respond(working);
      t.link().say('nonsense');
      await settle();
      expect(first.value()).toEqual({ ok: false, why: 'reader' });
      expect(second.value()).toEqual(DOG);
      expect(t.deps.open).toHaveBeenCalledTimes(2);
    });

    it('fails only the picture that breaks the reader, round after round (two tabs, two sites)', async () => {
      const t = setup();
      // The tests' reader fails a picture of one colour; here, a JPEG.
      t.respond((message) =>
        message.type === 'read' && message.mime === 'image/jpeg'
          ? { type: 'failed', what: 'read', id: message.id, from: message.from }
          : working(message),
      );
      for (const round of [1, 2]) {
        const crashing = follow(t.client.read('ja', JPEG, never()));
        const innocent = follow(t.client.read('ja', PNG, never()));
        await settle();
        expect(crashing.value(), `round ${round}`).toEqual({ ok: false, why: 'reader' });
        expect(innocent.value(), `round ${round}`).toEqual(CAT);
      }
      expect(t.deps.open).toHaveBeenCalledTimes(3);
    });

    it('answers reader to the call a start failed for; the others wait for the next view', async () => {
      const t = setup();
      let starts = 0;
      t.respond((message) => {
        if (message.type !== 'start') {
          return working(message);
        }
        starts += 1;
        return starts === 1 ? { type: 'failed', what: 'start', id: null, from: null } : SILENT;
      });
      const first = follow(t.client.read('ja', PNG, never()));
      const second = follow(t.client.read('ja', JPEG, never()));
      await settle();
      expect(first.value()).toEqual({ ok: false, why: 'reader' });
      expect(second.value()).toBeUndefined();
      expect(t.links).toHaveLength(2);
      t.link().say({ type: 'ready' });
      await settle();
      expect(second.value()).toEqual(DOG);
    });

    it('answers reader to the call a load failed for; the others wait for the next view', async () => {
      const t = setup();
      let loads = 0;
      t.respond((message) => {
        if (message.type !== 'load') {
          return working(message);
        }
        loads += 1;
        return loads === 1 ? { type: 'failed', what: 'load', id: null, from: 'ja' } : SILENT;
      });
      const first = follow(t.client.read('ja', PNG, never()));
      const second = follow(t.client.read('ja', JPEG, never()));
      await settle();
      expect(first.value()).toEqual({ ok: false, why: 'reader' });
      expect(second.value()).toBeUndefined();
      expect(t.deps.open).toHaveBeenCalledTimes(2);
      t.link().say({ type: 'loaded', from: 'ja' });
      await settle();
      expect(second.value()).toEqual(DOG);
    });

    it('sends a call that was between steps when the view failed to the next view', async () => {
      const t = setup();
      await t.client.read('ja', PNG, never());
      let filesCame = (): void => undefined;
      t.deps.files.mockImplementationOnce(
        () =>
          new Promise<ReaderFiles | null>((resolve) => {
            filesCame = () => {
              resolve(KO);
            };
          }),
      );
      const call = follow(t.client.read('ko', JPEG, never()));
      await settle();
      t.links[0]?.die();
      await settle();
      filesCame();
      await settle();
      expect(call.value()).toEqual(DOG);
      expect(t.deps.open).toHaveBeenCalledTimes(2);
    });

    it(`gives a call to ${MAX_VIEWS_PER_READ} views at most, then answers reader: a view that never starts holds nobody`, async () => {
      const t = setup();
      t.respond(() => ({ type: 'failed', what: 'start', id: null, from: null }));
      const calls = [PNG, JPEG, PNG].map((picture) =>
        follow(t.client.read('ja', picture, never())),
      );
      await settle();
      for (const call of calls) {
        expect(call.value()).toEqual({ ok: false, why: 'reader' });
      }
      expect(MAX_VIEWS_PER_READ).toBe(2);
      expect(t.deps.wasm).toHaveBeenCalledTimes(2);
      expect(t.deps.open).toHaveBeenCalledTimes(2);
    });
  });

  describe('a signal', () => {
    it('that is aborted already answers stopped and opens nothing', async () => {
      const { client, deps } = setup();
      expect(await client.read('ja', PNG, AbortSignal.abort())).toEqual({
        ok: false,
        why: 'stopped',
      });
      expect(deps.open).not.toHaveBeenCalled();
    });

    it('aborted while the call waits its turn answers stopped at once, and the picture is never sent', async () => {
      const t = setup();
      t.respond(silentOnPictures);
      const first = follow(t.client.read('ja', PNG, never()));
      const controller = new AbortController();
      const second = follow(t.client.read('ja', JPEG, controller.signal));
      await settle();
      controller.abort();
      await settle();
      expect(second.value()).toEqual({ ok: false, why: 'stopped' });
      t.link().say({ type: 'read', id: 1, width: 100, height: 50, lines: [] });
      await settle();
      expect(first.value()).toEqual({ ok: true, width: 100, height: 50, lines: [] });
      expect(types(t.link().posted)).toEqual(['start', 'load', 'read']);
    });

    it('aborted while the call waits its turn, it reads no files', async () => {
      const t = setup();
      t.respond(silentOnPictures);
      const first = follow(t.client.read('ja', PNG, never()));
      const controller = new AbortController();
      const second = follow(t.client.read('ko', JPEG, controller.signal));
      await settle();
      controller.abort();
      await settle();
      expect(second.value()).toEqual({ ok: false, why: 'stopped' });
      t.link().say({ type: 'read', id: 1, width: 100, height: 50, lines: [] });
      await settle();
      expect(first.value()).toEqual({ ok: true, width: 100, height: 50, lines: [] });
      expect(t.deps.files.mock.calls).toEqual([['ja']]);
      expect(types(t.link().posted)).toEqual(['start', 'load', 'read']);
    });

    it('aborted while its picture is out answers stopped at once; the late answer is dropped, and the next picture waits for it', async () => {
      const t = setup();
      t.respond(silentOnPictures);
      const controller = new AbortController();
      const first = follow(t.client.read('ja', PNG, controller.signal));
      await settle();
      controller.abort();
      await settle();
      expect(first.value()).toEqual({ ok: false, why: 'stopped' });

      const second = follow(t.client.read('ja', JPEG, never()));
      await settle();
      expect(types(t.link().posted)).toEqual(['start', 'load', 'read']);
      t.link().say({ type: 'read', id: 1, width: 100, height: 50, lines: [] });
      await settle();
      expect(first.value()).toEqual({ ok: false, why: 'stopped' });
      expect(t.link().ended()).toBe(false);
      expect(t.link().posted[3]).toMatchObject({ type: 'read', id: 2, mime: 'image/jpeg' });
      t.link().say({ type: 'unreadable', id: 2 });
      await settle();
      expect(second.value()).toEqual({ ok: false, why: 'picture' });
    });

    it('aborted while the reader starts answers stopped at once', async () => {
      const t = setup();
      t.respond(() => SILENT);
      const controller = new AbortController();
      const call = follow(t.client.read('ja', PNG, controller.signal));
      await settle();
      controller.abort();
      await settle();
      expect(call.value()).toEqual({ ok: false, why: 'stopped' });
    });
  });

  describe('idleness', () => {
    it('ends a link after the idle time without work, and the next picture opens a new one', async () => {
      const t = setup();
      await t.client.read('ja', PNG, never());
      await settle();
      t.clock.advance(READER_IDLE_MS - 1);
      expect(t.link().ended()).toBe(false);
      t.clock.advance(1);
      expect(t.link().ended()).toBe(true);
      expect(await t.client.read('ja', PNG, never())).toEqual(CAT);
      expect(t.deps.open).toHaveBeenCalledTimes(2);
      expect(t.deps.files).toHaveBeenCalledTimes(2);
    });

    it('counts the idle time from the end of the last work', async () => {
      const t = setup();
      await t.client.read('ja', PNG, never());
      await settle();
      t.clock.advance(READER_IDLE_MS - 10);
      await t.client.read('ja', JPEG, never());
      await settle();
      t.clock.advance(READER_IDLE_MS - 1);
      expect(t.link().ended()).toBe(false);
      expect(t.deps.open).toHaveBeenCalledTimes(1);
      t.clock.advance(1);
      expect(t.link().ended()).toBe(true);
    });

    it('does not end a link while a picture is out', async () => {
      const t = setup();
      t.respond(silentOnPictures);
      const call = follow(t.client.read('ja', PNG, never()));
      await settle();
      // The read's own limit alone: no idle timer runs while a picture is out.
      expect(t.clock.waiting()).toBe(1);
      t.link().say({ type: 'unreadable', id: 1 });
      await settle();
      expect(call.value()).toEqual({ ok: false, why: 'picture' });
      expect(t.clock.waiting()).toBe(1);
    });
  });

  describe('close', () => {
    it('ends the link, answers every waiting call stopped, and every later call', async () => {
      const t = setup();
      t.respond(silentOnPictures);
      const first = follow(t.client.read('ja', PNG, never()));
      const second = follow(t.client.read('ja', JPEG, never()));
      await settle();
      t.client.close();
      await settle();
      expect(first.value()).toEqual({ ok: false, why: 'stopped' });
      expect(second.value()).toEqual({ ok: false, why: 'stopped' });
      expect(t.link().ended()).toBe(true);
      expect(await t.client.read('ja', PNG, never())).toEqual({ ok: false, why: 'stopped' });
      expect(t.deps.open).toHaveBeenCalledTimes(1);
      expect(t.clock.waiting()).toBe(0);
    });

    it('ends a link that opens after it', async () => {
      const t = setup();
      let opened = (): void => undefined;
      t.deps.open.mockImplementationOnce(
        () =>
          new Promise<ReaderLink>((resolve) => {
            opened = () => {
              const link = fakeLink(() => working);
              t.links.push(link);
              resolve(link.link);
            };
          }),
      );
      const call = follow(t.client.read('ja', PNG, never()));
      await settle();
      t.client.close();
      opened();
      await settle();
      expect(call.value()).toEqual({ ok: false, why: 'stopped' });
      expect(t.link().ended()).toBe(true);
      expect(t.link().posted).toEqual([]);
    });
  });

  describe('never rejects', () => {
    it('when the view cannot be opened', async () => {
      const t = setup();
      t.deps.open.mockRejectedValueOnce(new Error('no view'));
      await expect(t.client.read('ja', PNG, never())).resolves.toEqual({
        ok: false,
        why: 'reader',
      });
      await expect(t.client.read('ja', PNG, never())).resolves.toEqual(CAT);
    });

    it('when the binary fails its check, or is past its limit, and no view is opened', async () => {
      const t = setup();
      t.deps.wasm.mockRejectedValueOnce(new Error('pin'));
      await expect(t.client.read('ja', PNG, never())).resolves.toEqual({
        ok: false,
        why: 'reader',
      });
      t.deps.wasm.mockResolvedValueOnce(sized(MAX_READER_BINARY_BYTES + 1));
      await expect(t.client.read('ja', PNG, never())).resolves.toEqual({
        ok: false,
        why: 'reader',
      });
      expect(t.deps.open).not.toHaveBeenCalled();
    });

    it('a binary that fails its check is a failed start: its call answers reader, the next waits for a view', async () => {
      const t = setup();
      t.deps.wasm.mockRejectedValueOnce(new Error('pin'));
      const first = follow(t.client.read('ja', PNG, never()));
      const second = follow(t.client.read('ja', JPEG, never()));
      await settle();
      expect(first.value()).toEqual({ ok: false, why: 'reader' });
      expect(second.value()).toEqual(DOG);
      expect(t.deps.wasm).toHaveBeenCalledTimes(2);
      expect(t.deps.open).toHaveBeenCalledTimes(1);
    });

    it("when a language's files cannot be read", async () => {
      const t = setup();
      t.deps.files.mockRejectedValueOnce(new Error('disk'));
      await expect(t.client.read('ja', PNG, never())).resolves.toEqual({
        ok: false,
        why: 'files',
      });
    });

    it('when posting to the view throws', async () => {
      const t = setup();
      t.respond(() => {
        throw new Error('port closed');
      });
      await expect(t.client.read('ja', PNG, never())).resolves.toEqual({
        ok: false,
        why: 'reader',
      });
      expect(t.link().ended()).toBe(true);
    });
  });
});

describe('the bytes that cross the port', () => {
  it('are the binary, the files and the picture alone, never the rest of a buffer they look into', async () => {
    const t = setup();
    const pool = new Uint8Array(128).fill(9);
    const window = (offset: number): Uint8Array => new Uint8Array(pool.buffer, offset, 4);
    t.deps.wasm.mockResolvedValueOnce(window(0));
    t.files.set('ja', {
      detector: window(8),
      encoder: window(16),
      decoder: window(32),
      vocab: window(48),
    });
    await t.client.read('ja', { mime: 'image/png', bytes: window(64) }, never());
    const [start, load, read] = t.link().posted;
    const sent =
      start?.type === 'start' && load?.type === 'load' && read?.type === 'read'
        ? [start.wasm, load.detector, load.encoder, load.decoder, load.vocab, read.bytes]
        : [];
    expect(sent).toHaveLength(6);
    for (const bytes of sent) {
      expect(bytes?.byteLength).toBe(4);
      expect(bytes?.buffer.byteLength).toBe(4);
    }
  });

  it('every message sent passes isToReader', async () => {
    const { isToReader } = await import('../../../engines/reader-protocol');
    const t = setup();
    await t.client.read('ja', PNG, never());
    await t.client.read('ko', JPEG, never());
    expect(t.link().posted.length).toBe(5);
    for (const message of t.link().posted) {
      expect(isToReader(message), message.type).toBe(true);
    }
  });
});
