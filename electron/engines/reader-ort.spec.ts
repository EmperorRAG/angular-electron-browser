import { describe, expect, it, vi } from 'vitest';
import type { ReaderFilesIn, ReaderImage } from './reader-backend';
import { createOrtBackend, MODEL_NAMES } from './reader-ort';
import { END_TOKEN, MAX_REPEATS } from './reader-pipeline';
import { MAX_READ_LINE_LENGTH } from './reader-protocol';
import { SELF_TEST_MODEL } from './reader-selftest';

type Ort = Parameters<typeof createOrtBackend>[0];

interface FakeTensor {
  readonly type: string;
  readonly data: unknown;
  readonly dims: readonly number[];
}
type Feeds = Readonly<Record<string, FakeTensor>>;

const LONG_A = '猫'.repeat(10);
const LONG_B = '犬'.repeat(10);
const VOCAB = [
  '[PAD]',
  '[UNK]',
  '[CLS]',
  '[SEP]',
  '[MASK]',
  '猫',
  'が',
  '好',
  '##き',
  '?',
  LONG_A,
  LONG_B,
];
const files = (vocab: string = `${VOCAB.join('\n')}\n`): ReaderFilesIn => ({
  detector: Uint8Array.of(1),
  encoder: Uint8Array.of(2),
  decoder: Uint8Array.of(3),
  vocab: new TextEncoder().encode(vocab),
});

const white = (width: number, height: number): ReaderImage => ({
  width,
  height,
  data: new Uint8ClampedArray(width * height * 4).fill(255),
});

type Detection = readonly [
  label: number,
  score: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
];

interface FakeOptions {
  /** What the detector finds. */
  found?: readonly Detection[];
  /** The tokens the decoder answers for the n-th region read, one a step; the end token after them. */
  scripts?: readonly (readonly number[])[];
  /** Names a model's session has instead of its own. */
  misnamed?: 'detector' | 'encoder' | 'decoder';
  /** The n-th `create` (from 1) throws. */
  createFails?: number;
  /** An output given with another type or size. */
  odd?: 'labels' | 'logits' | 'hidden';
  encoderFails?: boolean;
}

function fakeOrt(options: FakeOptions = {}) {
  const sessions: { kind: string; release: ReturnType<typeof vi.fn> }[] = [];
  let encoded = 0;
  let creates = 0;
  const tensor = (type: string, data: unknown, dims: readonly number[]): FakeTensor => ({
    type,
    data,
    dims,
  });

  const detector = (): Record<string, FakeTensor> => {
    const labels = new BigInt64Array(300);
    const boxes = new Float32Array(1200);
    const scores = new Float32Array(300);
    (options.found ?? []).forEach(([label, score, ...corners], i) => {
      labels[i] = BigInt(label);
      scores[i] = score;
      boxes.set(corners, i * 4);
    });
    return {
      labels:
        options.odd === 'labels'
          ? tensor('float32', new Float32Array(300), [1, 300])
          : tensor('int64', labels, [1, 300]),
      boxes: tensor('float32', boxes, [1, 300, 4]),
      scores: tensor('float32', scores, [1, 300]),
    };
  };
  const encoder = (): Record<string, FakeTensor> => {
    if (options.encoderFails) {
      throw new Error('encoder');
    }
    const hidden = new Float32Array(197 * 768);
    hidden[0] = encoded;
    encoded += 1;
    return {
      last_hidden_state: tensor(
        'float32',
        hidden,
        options.odd === 'hidden' ? [1, 196, 768] : [1, 197, 768],
      ),
    };
  };
  const decoder = (feeds: Feeds): Record<string, FakeTensor> => {
    const ids = feeds['input_ids']?.data as BigInt64Array;
    const marker = (feeds['encoder_hidden_states']?.data as Float32Array)[0] ?? 0;
    const script = options.scripts?.[marker] ?? [];
    const next = script[ids.length - 1] ?? END_TOKEN;
    const size = options.odd === 'logits' ? VOCAB.length + 1 : VOCAB.length;
    const logits = new Float32Array(ids.length * size);
    logits[(ids.length - 1) * size + next] = 1;
    return { logits: tensor('float32', logits, [1, ids.length, size]) };
  };
  const selfTest = (feeds: Feeds): Record<string, FakeTensor> => ({
    y: tensor(
      'float32',
      (feeds['x']?.data as Float32Array).map((v) => v * 2),
      [4],
    ),
  });

  const kinds = { 1: 'detector', 2: 'encoder', 3: 'decoder' } as const;
  const answers = { detector, encoder, decoder, selfTest };
  const ort = {
    InferenceSession: {
      create: vi.fn(async (bytes: Uint8Array) => {
        creates += 1;
        if (options.createFails === creates) {
          throw new Error('create');
        }
        const kind = bytes === SELF_TEST_MODEL ? 'selfTest' : kinds[bytes[0] as 1 | 2 | 3];
        const names =
          kind === 'selfTest'
            ? { inputs: ['x'], outputs: ['y'] }
            : options.misnamed === kind
              ? { inputs: ['input'], outputs: ['output'] }
              : MODEL_NAMES[kind];
        const session = {
          kind,
          inputNames: names.inputs,
          outputNames: names.outputs,
          run: vi.fn(async (feeds: Feeds, _fetches?: readonly string[]) => answers[kind](feeds)),
          release: vi.fn(async () => undefined),
        };
        sessions.push(session);
        return session;
      }),
    },
    Tensor: vi.fn(function (type: string, data: unknown, dims: readonly number[]) {
      return tensor(type, data, dims);
    }),
  };
  const session = (kind: string) =>
    sessions.find((made) => made.kind === kind) as unknown as {
      run: ReturnType<typeof vi.fn>;
      release: ReturnType<typeof vi.fn>;
    };
  return { ort: ort as unknown as Ort, fake: ort, sessions, session };
}

const RIGHT: Detection = [1, 0.9, 600, 50, 700, 300];
const LEFT: Detection = [2, 0.95, 100, 60, 200, 280];
const BUBBLE: Detection = [0, 0.99, 580, 30, 720, 320];

describe('the reader that runs ONNX Runtime', () => {
  it("starts by running the self-test on ONNX Runtime's binary", async () => {
    const { ort, fake } = fakeOrt();
    await expect(createOrtBackend(ort).start()).resolves.toBe(true);
    expect(fake.InferenceSession.create).toHaveBeenCalledWith(SELF_TEST_MODEL, expect.anything());
  });

  it('reads each region of text in reading order, as the detector found it', async () => {
    const { ort, session } = fakeOrt({
      found: [BUBBLE, LEFT, RIGHT],
      scripts: [
        [5, 6, 9],
        [7, 8],
      ],
    });
    const backend = createOrtBackend(ort);
    await expect(backend.load('ja', files())).resolves.toBe(true);
    await expect(backend.read('ja', white(800, 400))).resolves.toEqual([
      { x: 600, y: 50, w: 100, h: 250, text: '猫が？' },
      { x: 100, y: 60, w: 100, h: 220, text: '好き' },
    ]);

    const [detectorFeeds] = session('detector').run.mock.calls[0] as [Feeds];
    expect(detectorFeeds['images']).toMatchObject({ type: 'float32', dims: [1, 3, 640, 640] });
    expect(detectorFeeds['orig_target_sizes']).toEqual({
      type: 'int64',
      data: BigInt64Array.of(800n, 400n),
      dims: [1, 2],
    });
    expect(session('encoder').run.mock.calls[0]?.[0]['pixel_values']).toMatchObject({
      type: 'float32',
      dims: [1, 3, 224, 224],
    });
    // The decoder is given the tokens so far from the start token, the encoder's answer as it came, and is
    // asked for the logits alone.
    const decoderCalls = session('decoder').run.mock.calls as [Feeds, readonly string[]][];
    expect(decoderCalls).toHaveLength(4 + 3);
    const [feeds, fetches] = decoderCalls[2] ?? [{}, []];
    expect(fetches).toEqual(['logits']);
    expect(feeds['input_ids']).toEqual({
      type: 'int64',
      data: BigInt64Array.of(2n, 5n, 6n),
      dims: [1, 3],
    });
    const encoderAnswer = (await session('encoder').run.mock.results[0]?.value) as Record<
      string,
      unknown
    >;
    expect(feeds['encoder_hidden_states']).toBe(encoderAnswer['last_hidden_state']);
  });

  it('leaves out a region whose text is empty, and stops a line that repeats itself', async () => {
    const { ort, session } = fakeOrt({
      found: [RIGHT, LEFT],
      scripts: [[], Array.from({ length: 50 }, () => 5)],
    });
    const backend = createOrtBackend(ort);
    await backend.load('ja', files());
    await expect(backend.read('ja', white(800, 400))).resolves.toEqual([
      { x: 100, y: 60, w: 100, h: 220, text: '猫'.repeat(MAX_REPEATS) },
    ]);
    expect(session('decoder').run).toHaveBeenCalledTimes(1 + MAX_REPEATS);
  });

  it(`cuts a line to ${MAX_READ_LINE_LENGTH} characters`, async () => {
    const { ort } = fakeOrt({
      found: [RIGHT],
      scripts: [Array.from({ length: 30 }, (_, i) => (i % 2 ? 10 : 11))],
    });
    const backend = createOrtBackend(ort);
    await backend.load('ja', files());
    const lines = await backend.read('ja', white(800, 400));
    expect(lines?.[0]?.text).toHaveLength(MAX_READ_LINE_LENGTH);
  });

  it('answers nothing for a picture with no text', async () => {
    const { ort } = fakeOrt({ found: [BUBBLE] });
    const backend = createOrtBackend(ort);
    await backend.load('ja', files());
    await expect(backend.read('ja', white(800, 400))).resolves.toEqual([]);
  });

  it('fails a read, without rejecting, before a load, for another language or an image that is not whole', async () => {
    const { ort } = fakeOrt({ found: [RIGHT], scripts: [[5]] });
    const backend = createOrtBackend(ort);
    await expect(backend.read('ja', white(800, 400))).resolves.toBeNull();
    await backend.load('ja', files());
    await expect(backend.read('ko', white(800, 400))).resolves.toBeNull();
    await expect(
      backend.read('ja', { width: 800, height: 400, data: new Uint8ClampedArray(12) }),
    ).resolves.toBeNull();
    await expect(backend.read('ja', white(800, 400))).resolves.toHaveLength(1);
  });

  it('fails a read when a model answers with another type or size, or throws', async () => {
    for (const options of [
      { odd: 'labels' },
      { odd: 'logits' },
      { odd: 'hidden' },
      { encoderFails: true },
    ] as const) {
      const { ort } = fakeOrt({ found: [RIGHT], scripts: [[5]], ...options });
      const backend = createOrtBackend(ort);
      await backend.load('ja', files());
      await expect(
        backend.read('ja', white(800, 400)),
        JSON.stringify(options),
      ).resolves.toBeNull();
    }
  });

  it('refuses files that are no reader, and lets go of every session it made for them', async () => {
    const vocabless = fakeOrt();
    await expect(createOrtBackend(vocabless.ort).load('ja', files('[PAD]\n'))).resolves.toBe(false);
    expect(vocabless.fake.InferenceSession.create).not.toHaveBeenCalled();

    for (const misnamed of ['detector', 'encoder', 'decoder'] as const) {
      const { ort, sessions } = fakeOrt({ misnamed });
      await expect(createOrtBackend(ort).load('ja', files())).resolves.toBe(false);
      expect(sessions).toHaveLength(3);
      for (const made of sessions) {
        expect(made.release, misnamed).toHaveBeenCalledOnce();
      }
    }

    const failing = fakeOrt({ createFails: 3 });
    await expect(createOrtBackend(failing.ort).load('ja', files())).resolves.toBe(false);
    expect(failing.sessions).toHaveLength(2);
    for (const made of failing.sessions) {
      expect(made.release).toHaveBeenCalledOnce();
    }
  });

  it('lets go of a language’s sessions when it is dropped, or loaded again', async () => {
    const { ort, sessions } = fakeOrt({ found: [RIGHT], scripts: [[5]] });
    const backend = createOrtBackend(ort);
    await backend.load('ja', files());
    const first = [...sessions];
    await backend.load('ja', files());
    for (const made of first) {
      expect(made.release).toHaveBeenCalledOnce();
    }
    await expect(backend.read('ja', white(800, 400))).resolves.toHaveLength(1);
    await backend.drop('ja');
    for (const made of sessions.slice(3)) {
      expect(made.release).toHaveBeenCalledOnce();
    }
    await expect(backend.read('ja', white(800, 400))).resolves.toBeNull();
    await expect(backend.drop('ja')).resolves.toBeUndefined();
  });
});
