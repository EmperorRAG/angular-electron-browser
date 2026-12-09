import { describe, expect, it, vi } from 'vitest';
import { release, SELF_TEST_MODEL, selfTest, SESSION_OPTIONS } from './reader-selftest';

type Ort = Parameters<typeof selfTest>[0];

// A few lines of protobuf writing: a varint, a field of bytes, a field of a number, a field of text.
const varint = (n: number): number[] => (n < 0x80 ? [n] : [(n & 0x7f) | 0x80, ...varint(n >>> 7)]);
const bytes = (field: number, value: readonly number[]): number[] => [
  ...varint((field << 3) | 2),
  ...varint(value.length),
  ...value,
];
const number = (field: number, value: number): number[] => [
  ...varint(field << 3),
  ...varint(value),
];
const text = (field: number, value: string): number[] =>
  bytes(field, [...new TextEncoder().encode(value)]);

/** ONNX's `ValueInfoProto` for a tensor of four floats. */
const fourFloats = (name: string): number[] => [
  ...text(1, name),
  ...bytes(2, bytes(1, [...number(1, 1), ...bytes(2, bytes(1, number(1, 4)))])),
];

/** The model of the plan's A4, written from its fields. */
function writtenModel(): Uint8Array {
  const node = [...text(1, 'x'), ...text(1, 'x'), ...text(2, 'y'), ...text(4, 'Add')];
  const graph = [
    ...bytes(1, node),
    ...text(2, 'g'),
    ...bytes(11, fourFloats('x')),
    ...bytes(12, fourFloats('y')),
  ];
  return Uint8Array.from([
    ...number(1, 8),
    ...bytes(7, graph),
    ...bytes(8, [...text(1, ''), ...number(2, 17)]),
  ]);
}

/** ONNX Runtime as far as the self-test uses it, answering `y` as `answer` makes it from `x`. */
function fakeOrt(options: {
  answer?: (x: Float32Array) => unknown;
  createFails?: boolean;
  runFails?: boolean;
  releaseFails?: boolean;
}) {
  const session = {
    run: vi.fn(async (feeds: Record<string, { data: Float32Array }>) => {
      if (options.runFails) {
        throw new Error('run');
      }
      const x = feeds['x']?.data ?? new Float32Array();
      return { y: { data: (options.answer ?? ((input) => input.map((v) => v * 2)))(x) } };
    }),
    release: vi.fn(async () => {
      if (options.releaseFails) {
        throw new Error('release');
      }
    }),
  };
  const ort = {
    InferenceSession: {
      create: vi.fn(async () => {
        if (options.createFails) {
          throw new Error('create');
        }
        return session;
      }),
    },
    Tensor: vi.fn(function (type: string, data: Float32Array, dims: readonly number[]) {
      return { type, data, dims };
    }),
  };
  return { ort: ort as unknown as Ort, fake: ort, session };
}

describe("ONNX Runtime's self-test", () => {
  it('is the model of A4, byte for byte: 63 bytes', () => {
    expect(SELF_TEST_MODEL).toHaveLength(63);
    expect([...SELF_TEST_MODEL]).toEqual([...writtenModel()]);
  });

  it('runs the model with four floats and passes when each comes back doubled', async () => {
    const { ort, fake, session } = fakeOrt({});
    await expect(selfTest(ort)).resolves.toBe(true);
    expect(fake.InferenceSession.create).toHaveBeenCalledWith(SELF_TEST_MODEL, SESSION_OPTIONS);
    expect(fake.Tensor).toHaveBeenCalledWith('float32', Float32Array.of(1, 2, 3, 4.5), [4]);
    expect(session.release).toHaveBeenCalledOnce();
  });

  it('fails on a wrong answer, an answer of another type or length, and lets the session go', async () => {
    for (const answer of [
      (x: Float32Array) => x,
      (x: Float32Array) => Float64Array.from(x, (v) => v * 2),
      (x: Float32Array) => x.map((v) => v * 2).subarray(0, 3),
      () => undefined,
    ]) {
      const { ort, session } = fakeOrt({ answer });
      await expect(selfTest(ort)).resolves.toBe(false);
      expect(session.release).toHaveBeenCalledOnce();
    }
  });

  it('fails, and never rejects, when the session cannot be made or run', async () => {
    await expect(selfTest(fakeOrt({ createFails: true }).ort)).resolves.toBe(false);
    const running = fakeOrt({ runFails: true });
    await expect(selfTest(running.ort)).resolves.toBe(false);
    expect(running.session.release).toHaveBeenCalledOnce();
    await expect(selfTest(fakeOrt({ releaseFails: true }).ort)).resolves.toBe(true);
  });

  it('makes every session with the WebAssembly build alone and no log', async () => {
    expect(SESSION_OPTIONS).toEqual({
      executionProviders: ['wasm'],
      graphOptimizationLevel: 'all',
      logSeverityLevel: 4,
    });
    await expect(release(null)).resolves.toBeUndefined();
  });
});
