import { describe, expect, it, vi } from 'vitest';
import type { ReaderBackend, ReaderImage } from './reader-backend';
import {
  createReaderCore,
  fitLines,
  type ReaderCoreDeps,
  type ReaderState,
  readingSize,
  refusalOf,
} from './reader-core';
import {
  type FromReader,
  isFromReader,
  MAX_PICTURE_BYTES,
  MAX_READ_LINE_LENGTH,
  MAX_READ_LINES,
  type PictureMime,
  type ReadLine,
  READER_SIDE,
  type ToReader,
} from './reader-protocol';

/** The first bytes of a PNG of `width` by `height`: its signature and its `IHDR`. */
function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  const view = new DataView(bytes.buffer);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  view.setUint32(8, 13);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  bytes.set([8, 6, 0, 0, 0], 24);
  return bytes;
}

const FILES = {
  detector: new Uint8Array(8).fill(1),
  encoder: new Uint8Array(4).fill(2),
  decoder: new Uint8Array(2).fill(3),
  vocab: new Uint8Array(1).fill(4),
};
const LOAD: ToReader = { type: 'load', from: 'ja', ...FILES };
const read = (
  id: number,
  bytes: Uint8Array = png(40, 30),
  mime: PictureMime = 'image/png',
  from = 'ja',
): ToReader => ({ type: 'read', id, from, mime, bytes });

const LINE: ReadLine = { x: 1, y: 2, w: 3, h: 4, text: '猫' };

function fakeBackend(overrides: Partial<ReaderBackend> = {}): ReaderBackend {
  return {
    start: vi.fn(() => Promise.resolve(true)),
    load: vi.fn(() => Promise.resolve(true)),
    read: vi.fn(() => Promise.resolve([LINE])),
    drop: vi.fn(() => Promise.resolve()),
    ...overrides,
  };
}

/** Decodes any picture to a white one of the size asked for. */
const whiteOf = (width: number, height: number): ReaderImage => ({
  width,
  height,
  data: new Uint8ClampedArray(width * height * 4).fill(255),
});

function setUp(
  options: {
    backend?: ReaderBackend;
    ort?: ReaderCoreDeps['ort'];
    decode?: ReaderCoreDeps['decode'];
  } = {},
) {
  const backend = options.backend ?? fakeBackend();
  const scriptedBackend = fakeBackend();
  const posts: FromReader[] = [];
  const marks: ReaderState[] = [];
  const ort = vi.fn(options.ort ?? (() => Promise.resolve(backend)));
  const scripted = vi.fn(() => scriptedBackend);
  const decode = vi.fn(
    options.decode ??
      ((_bytes: Uint8Array, _mime: PictureMime, width: number, height: number) =>
        Promise.resolve(whiteOf(width, height))),
  );
  const core = createReaderCore({
    ort,
    scripted,
    decode,
    post: (message) => posts.push(message),
    mark: (state) => marks.push(state),
  });
  /** Waits until `count` messages have been posted. */
  const posted = async (count: number): Promise<readonly FromReader[]> => {
    await vi.waitFor(() => expect(posts.length).toBeGreaterThanOrEqual(count));
    return posts;
  };
  return { core, backend, scriptedBackend, posts, marks, ort, scripted, decode, posted };
}

/** Lets every queued piece of work run. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

/** A core whose scripted reader has started and holds Japanese: two posts so far. */
async function loaded(options: Parameters<typeof setUp>[0] = {}) {
  const set = setUp(options);
  set.core.heard({ type: 'start', wasm: null });
  set.core.heard(LOAD);
  await set.posted(2);
  set.posts.length = 0;
  return set;
}

describe('the reader page’s core', () => {
  it('answers nothing to a message that claims to be nothing it answers', async () => {
    const { core, posts, marks, scripted, ort } = setUp();
    for (const data of [
      null,
      undefined,
      'start',
      42,
      ['start'],
      { type: 'drop' },
      { type: 'drop', from: 'ja', extra: 1 },
      { type: 'ready' },
      { type: 'loaded', from: 'ja' },
      { type: 'unreadable', id: 1 },
      { kind: 'start', wasm: null },
    ]) {
      core.heard(data);
    }
    await settle();
    expect(posts).toEqual([]);
    expect(marks).toEqual([]);
    expect(scripted).not.toHaveBeenCalled();
    expect(ort).not.toHaveBeenCalled();
  });

  it('answers a refused message with a failure for what it claims to be, and keeps only a good id and language', async () => {
    const { core, posted } = setUp();
    core.heard({ type: 'read', id: 7, from: 'ja', mime: 'image/svg+xml', bytes: png(4, 4) });
    core.heard({ type: 'read', id: -1, from: 'JA', mime: 'image/png', bytes: [1, 2] });
    core.heard({ type: 'load', from: 'ja', detector: 'no' });
    core.heard({ type: 'read', id: 1, from: 'ja', mime: 'image/png', bytes: png(4, 4), x: 1 });
    expect(await posted(4)).toEqual([
      { type: 'failed', what: 'read', id: 7, from: 'ja' },
      { type: 'failed', what: 'read', id: null, from: null },
      { type: 'failed', what: 'load', id: null, from: 'ja' },
      { type: 'failed', what: 'read', id: 1, from: 'ja' },
    ]);
  });

  it('refuses a picture past the limit of bytes without reading it', async () => {
    const { core, posted, decode } = await loaded();
    const huge = new Uint8Array(MAX_PICTURE_BYTES + 1);
    huge.set(png(10, 10));
    core.heard(read(3, huge));
    expect(await posted(1)).toEqual([{ type: 'failed', what: 'read', id: 3, from: 'ja' }]);
    expect(decode).not.toHaveBeenCalled();
  });

  it('fails for good when asked to start in a way it cannot', async () => {
    const { core, posted, marks, ort, scripted } = setUp();
    core.heard({ type: 'start', wasm: 'binary' });
    core.heard({ type: 'start', wasm: null });
    expect(await posted(2)).toEqual([
      { type: 'failed', what: 'start', id: null, from: null },
      { type: 'failed', what: 'start', id: null, from: null },
    ]);
    expect(marks).toEqual(['failed']);
    expect(ort).not.toHaveBeenCalled();
    expect(scripted).not.toHaveBeenCalled();
  });

  it('starts the reader that answers by rule for a start without a binary', async () => {
    const { core, posted, marks, scripted, scriptedBackend, ort } = setUp();
    core.heard({ type: 'start', wasm: null });
    expect(await posted(1)).toEqual([{ type: 'ready' }]);
    expect(marks).toEqual(['starting', 'ready']);
    expect(scripted).toHaveBeenCalledOnce();
    expect(scriptedBackend.start).toHaveBeenCalledOnce();
    expect(ort).not.toHaveBeenCalled();
  });

  it('starts ONNX Runtime on the binary, and says ready only after the backend has started', async () => {
    let started: (value: boolean) => void = () => undefined;
    const backend = fakeBackend({
      start: vi.fn(
        () =>
          new Promise<boolean>((resolve) => {
            started = resolve;
          }),
      ),
    });
    const { core, posts, posted, marks, ort } = setUp({ backend });
    const wasm = new Uint8Array([0, 97, 115, 109]);
    core.heard({ type: 'start', wasm });
    await settle();
    expect(ort).toHaveBeenCalledExactlyOnceWith(wasm);
    expect(posts).toEqual([]);
    expect(marks).toEqual(['starting']);
    started(true);
    expect(await posted(1)).toEqual([{ type: 'ready' }]);
    expect(marks).toEqual(['starting', 'ready']);
  });

  it('fails the start when ONNX Runtime does not start, or its backend says no', async () => {
    for (const options of [
      { ort: () => Promise.reject(new Error('no')) },
      { backend: fakeBackend({ start: () => Promise.resolve(false) }) },
      { backend: fakeBackend({ start: () => Promise.reject(new Error('no')) }) },
    ]) {
      const { core, posted, marks } = setUp(options);
      core.heard({ type: 'start', wasm: new Uint8Array(4) });
      core.heard(LOAD);
      expect(await posted(2)).toEqual([
        { type: 'failed', what: 'start', id: null, from: null },
        { type: 'failed', what: 'load', id: null, from: 'ja' },
      ]);
      expect(marks).toEqual(['starting', 'failed']);
    }
  });

  it('starts once: a second start fails, and the first reader goes on', async () => {
    const { core, posted, scripted } = setUp();
    core.heard({ type: 'start', wasm: null });
    core.heard({ type: 'start', wasm: null });
    core.heard(LOAD);
    expect(await posted(3)).toEqual([
      { type: 'ready' },
      { type: 'failed', what: 'start', id: null, from: null },
      { type: 'loaded', from: 'ja' },
    ]);
    expect(scripted).toHaveBeenCalledOnce();
  });

  it('loads a reader with the files as main sent them, and makes it again on a second load', async () => {
    const { core, posted, scriptedBackend } = setUp();
    core.heard(LOAD);
    core.heard({ type: 'start', wasm: null });
    core.heard(LOAD);
    core.heard(LOAD);
    expect(await posted(4)).toEqual([
      { type: 'failed', what: 'load', id: null, from: 'ja' },
      { type: 'ready' },
      { type: 'loaded', from: 'ja' },
      { type: 'loaded', from: 'ja' },
    ]);
    expect(scriptedBackend.load).toHaveBeenCalledTimes(2);
    expect(scriptedBackend.load).toHaveBeenCalledWith('ja', FILES);
    expect(scriptedBackend.drop).toHaveBeenCalledExactlyOnceWith('ja');
  });

  it('fails a load the backend refuses, and reads nothing for that language', async () => {
    for (const load of [() => Promise.resolve(false), () => Promise.reject(new Error('no'))]) {
      const backend = fakeBackend({ load: vi.fn(load) });
      const { core, posted } = setUp({ backend });
      core.heard({ type: 'start', wasm: new Uint8Array(4) });
      core.heard(LOAD);
      core.heard(read(1));
      expect(await posted(3)).toEqual([
        { type: 'ready' },
        { type: 'failed', what: 'load', id: null, from: 'ja' },
        { type: 'failed', what: 'read', id: 1, from: 'ja' },
      ]);
      expect(backend.read).not.toHaveBeenCalled();
    }
  });

  it('reads a picture: its header first, decoded at its size, the lines in order', async () => {
    const { core, posted, decode, scriptedBackend } = await loaded();
    const bytes = png(40, 30);
    core.heard(read(5, bytes));
    expect(await posted(1)).toEqual([
      { type: 'read', id: 5, width: 40, height: 30, lines: [LINE] },
    ]);
    expect(decode).toHaveBeenCalledExactlyOnceWith(bytes, 'image/png', 40, 30);
    expect(scriptedBackend.read).toHaveBeenCalledExactlyOnceWith('ja', whiteOf(40, 30));
  });

  it('decodes a large picture straight to a size inside the reader’s side', async () => {
    const { core, posted, decode } = await loaded();
    core.heard(read(1, png(8_000, 2_000)));
    core.heard(read(2, png(1_000, 4_096)));
    const answers = await posted(2);
    expect(decode.mock.calls.map((call) => [call[2], call[3]])).toEqual([
      [READER_SIDE, 512],
      [500, READER_SIDE],
    ]);
    expect(
      answers.map((answer) => answer.type === 'read' && [answer.width, answer.height]),
    ).toEqual([
      [READER_SIDE, 512],
      [500, READER_SIDE],
    ]);
  });

  it('answers unreadable, and goes on, for what its header says it may not read', async () => {
    const { core, posted, decode, scriptedBackend } = await loaded();
    const text = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
    core.heard(read(1, text));
    core.heard(read(2, png(40, 30), 'image/jpeg'));
    core.heard(read(3, png(8_193, 10)));
    core.heard(read(4, png(10, 8_193)));
    core.heard(read(5, png(8_192, 1_954)));
    core.heard(read(6, png(8_192, 1_953)));
    expect(await posted(6)).toEqual([
      { type: 'unreadable', id: 1 },
      { type: 'unreadable', id: 2 },
      { type: 'unreadable', id: 3 },
      { type: 'unreadable', id: 4 },
      { type: 'unreadable', id: 5 },
      { type: 'read', id: 6, width: READER_SIDE, height: 488, lines: [LINE] },
    ]);
    expect(decode).toHaveBeenCalledOnce();
    expect(scriptedBackend.read).toHaveBeenCalledOnce();
  });

  it('answers unreadable for a picture that does not decode, or decodes to another size', async () => {
    const decodes: ReaderCoreDeps['decode'][] = [
      () => Promise.resolve(null),
      () => Promise.reject(new Error('broken')),
      () => Promise.resolve(whiteOf(41, 30)),
      () => Promise.resolve({ width: 40, height: 30, data: new Uint8ClampedArray(4) }),
    ];
    for (const decode of decodes) {
      const { core, posted, scriptedBackend } = await loaded({ decode });
      core.heard(read(9));
      core.heard(read(10));
      expect(await posted(2)).toEqual([
        { type: 'unreadable', id: 9 },
        { type: 'unreadable', id: 10 },
      ]);
      expect(scriptedBackend.read).not.toHaveBeenCalled();
    }
  });

  it('fails a read for a language it does not hold, or one the backend fails', async () => {
    const { core, posted, decode } = await loaded();
    core.heard(read(1, png(10, 10), 'image/png', 'zh'));
    expect(await posted(1)).toEqual([{ type: 'failed', what: 'read', id: 1, from: 'zh' }]);
    expect(decode).not.toHaveBeenCalled();

    for (const failing of [() => Promise.resolve(null), () => Promise.reject(new Error('x'))]) {
      const backend = fakeBackend({ read: vi.fn(failing) });
      const set = setUp({ backend });
      set.core.heard({ type: 'start', wasm: new Uint8Array(1) });
      set.core.heard(LOAD);
      set.core.heard(read(4));
      set.core.heard(read(5));
      expect(await set.posted(4)).toEqual([
        { type: 'ready' },
        { type: 'loaded', from: 'ja' },
        { type: 'failed', what: 'read', id: 4, from: 'ja' },
        { type: 'failed', what: 'read', id: 5, from: 'ja' },
      ]);
    }
  });

  it('works one message at a time, in the order they came', async () => {
    let release: () => void = () => undefined;
    const backend = fakeBackend({
      read: vi.fn(
        (_from: string, image: ReaderImage) =>
          new Promise<readonly ReadLine[]>((resolve) => {
            if (image.width === 40) {
              release = () => resolve([LINE]);
            } else {
              resolve([]);
            }
          }),
      ),
    });
    const { core, posts, posted } = setUp({ backend });
    core.heard({ type: 'start', wasm: new Uint8Array(1) });
    core.heard(LOAD);
    core.heard(read(1));
    core.heard(read(2, png(20, 20)));
    await posted(2);
    await settle();
    expect(posts.map((post) => post.type)).toEqual(['ready', 'loaded']);
    expect(backend.read).toHaveBeenCalledOnce();
    release();
    expect(await posted(4)).toEqual([
      { type: 'ready' },
      { type: 'loaded', from: 'ja' },
      { type: 'read', id: 1, width: 40, height: 30, lines: [LINE] },
      { type: 'read', id: 2, width: 20, height: 20, lines: [] },
    ]);
  });

  it('answers a drop with nothing, and reads that language no more', async () => {
    const { core, posts, posted, scriptedBackend } = await loaded();
    core.heard({ type: 'drop', from: 'ja' });
    core.heard({ type: 'drop', from: 'ja' });
    core.heard({ type: 'drop', from: 'zh' });
    await settle();
    expect(posts).toEqual([]);
    expect(scriptedBackend.drop).toHaveBeenCalledExactlyOnceWith('ja');
    core.heard(read(2));
    expect(await posted(1)).toEqual([{ type: 'failed', what: 'read', id: 2, from: 'ja' }]);
  });

  /** What the core posts for a 40 by 30 picture whose backend answers `lines`; it must pass the guard. */
  async function answerFor(lines: readonly ReadLine[]): Promise<readonly ReadLine[]> {
    const backend = fakeBackend({ read: vi.fn(() => Promise.resolve(lines)) });
    const { core, posted } = setUp({ backend });
    core.heard({ type: 'start', wasm: new Uint8Array(1) });
    core.heard(LOAD);
    core.heard(read(1));
    const answer = (await posted(3))[2];
    expect(isFromReader(answer)).toBe(true);
    return answer?.type === 'read' ? answer.lines : [];
  }

  describe('holds the backend’s lines to the port’s limits', () => {
    it('makes a box four whole numbers, outward', async () => {
      expect(await answerFor([{ x: 2.6, y: 2.4, w: 10.2, h: 3.1, text: '一' }])).toEqual([
        { x: 2, y: 2, w: 11, h: 4, text: '一' },
      ]);
    });

    it('clips a box into the picture', async () => {
      expect(
        await answerFor([
          { x: -5, y: -3, w: 10, h: 8, text: '左' },
          { x: 38, y: 28, w: 100, h: 100, text: '端' },
        ]),
      ).toEqual([
        { x: 0, y: 0, w: 5, h: 5, text: '左' },
        { x: 38, y: 28, w: 2, h: 2, text: '端' },
      ]);
    });

    it('gives a thin box a side of 1', async () => {
      expect(
        await answerFor([
          { x: 3, y: 3, w: 0.2, h: 0, text: '細' },
          { x: 5, y: 6, w: 0, h: 0.3, text: '線' },
        ]),
      ).toEqual([
        { x: 3, y: 3, w: 1, h: 1, text: '細' },
        { x: 5, y: 6, w: 1, h: 1, text: '線' },
      ]);
    });

    it('drops a box that is nothing after clipping, or no box, with its text', async () => {
      expect(
        await answerFor([
          { x: 40, y: 0, w: 5, h: 5, text: '外' },
          { x: 0, y: 30, w: 5, h: 5, text: '下' },
          { x: -9, y: 0, w: 4, h: 5, text: '前' },
          { x: 3, y: 3, w: Number.NaN, h: 2, text: '数' },
          { x: 3, y: 3, w: 2, h: Number.POSITIVE_INFINITY, text: '無' },
          { x: 3, y: 3, w: -2, h: 2, text: '負' },
          { x: 1, y: 1, w: 2, h: 2, text: '残' },
        ]),
      ).toEqual([{ x: 1, y: 1, w: 2, h: 2, text: '残' }]);
    });

    it('trims a text', async () => {
      expect(await answerFor([{ x: 0, y: 0, w: 1, h: 1, text: ' \n 一\t ' }])).toEqual([
        { x: 0, y: 0, w: 1, h: 1, text: '一' },
      ]);
    });

    it('cuts a text to the longest a line may be', async () => {
      const [line] = await answerFor([
        { x: 0, y: 0, w: 1, h: 1, text: 'い'.repeat(MAX_READ_LINE_LENGTH + 5) },
      ]);
      expect(line?.text).toBe('い'.repeat(MAX_READ_LINE_LENGTH));
    });

    it('drops an empty text with its box', async () => {
      expect(
        await answerFor([
          { x: 0, y: 0, w: 1, h: 1, text: '' },
          { x: 1, y: 1, w: 2, h: 2, text: ' \n ' },
          { x: 2, y: 2, w: 2, h: 2, text: '残' },
        ]),
      ).toEqual([{ x: 2, y: 2, w: 2, h: 2, text: '残' }]);
    });

    it('sends the first lines up to the most one answer holds', async () => {
      const lines = await answerFor(
        Array.from({ length: MAX_READ_LINES + 3 }, (_v, i) => ({
          x: 0,
          y: 0,
          w: 1,
          h: 1,
          text: `${i}`,
        })),
      );
      expect(lines.map((line) => line.text)).toEqual(
        Array.from({ length: MAX_READ_LINES }, (_v, i) => `${i}`),
      );
    });

    it('counts only the lines it keeps toward that most', async () => {
      const lines = await answerFor([
        { x: 50, y: 0, w: 1, h: 1, text: '外' },
        ...Array.from({ length: MAX_READ_LINES }, (_v, i) => ({
          x: 0,
          y: 0,
          w: 1,
          h: 1,
          text: `${i}`,
        })),
      ]);
      expect(lines).toHaveLength(MAX_READ_LINES);
    });
  });

  it('sends nothing that main’s guard would refuse', async () => {
    const { core, posts, posted } = await loaded();
    core.heard(read(1));
    core.heard(read(2, png(3, 3), 'image/gif'));
    core.heard({ type: 'start', wasm: null });
    core.heard(read(3, png(10, 10), 'image/png', 'zh'));
    core.heard({ type: 'load', from: 'xx-yy' });
    await posted(5);
    expect(posts.every((post) => isFromReader(post))).toBe(true);
  });
});

describe('the reader’s helpers', () => {
  it('reads a picture at its own size, or smaller so that its longer side is the reader’s', () => {
    expect(readingSize(100, 50)).toEqual({ width: 100, height: 50 });
    expect(readingSize(READER_SIDE, READER_SIDE)).toEqual({
      width: READER_SIDE,
      height: READER_SIDE,
    });
    expect(readingSize(4_096, 4_096)).toEqual({ width: READER_SIDE, height: READER_SIDE });
    expect(readingSize(8_192, 3)).toEqual({ width: READER_SIDE, height: 1 });
    expect(readingSize(3_000, 2_001)).toEqual({ width: READER_SIDE, height: 1_366 });
  });

  it('cuts a long text at the limit, never inside one character', () => {
    const long = `${'あ'.repeat(MAX_READ_LINE_LENGTH - 1)}😀😀`;
    const [line] = fitLines([{ x: 0, y: 0, w: 1, h: 1, text: long }], 10, 10);
    expect(line?.text).toBe('あ'.repeat(MAX_READ_LINE_LENGTH - 1));
    const [whole] = fitLines(
      [{ x: 0, y: 0, w: 1, h: 1, text: 'い'.repeat(MAX_READ_LINE_LENGTH + 5) }],
      10,
      10,
    );
    expect(whole?.text).toHaveLength(MAX_READ_LINE_LENGTH);
  });

  it('tells a refusal’s kind only for what is answered', () => {
    expect(refusalOf({ type: 'drop', from: 'ja' })).toBeNull();
    expect(refusalOf([{ type: 'start' }])).toBeNull();
    expect(refusalOf({ type: 'start', id: 4, from: 'ja' })).toEqual({
      type: 'failed',
      what: 'start',
      id: null,
      from: null,
    });
    expect(refusalOf({ type: 'load', id: 4, from: 'ja' })).toEqual({
      type: 'failed',
      what: 'load',
      id: null,
      from: 'ja',
    });
    expect(refusalOf({ type: 'read', id: 1.5, from: 'ja' })).toEqual({
      type: 'failed',
      what: 'read',
      id: null,
      from: 'ja',
    });
    const inherited = Object.create({ type: 'read', id: 3, from: 'ja' }) as object;
    expect(refusalOf(inherited)).toBeNull();
  });
});
