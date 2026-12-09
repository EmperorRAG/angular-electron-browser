/**
 * ONNX Runtime's self-test, run when the reader starts: a model of 63 bytes made by hand, one node that adds a
 * tensor to itself (`Add(x, x)` to `y`, four 32-bit floats), so that a real kernel of the binary main sent runs
 * before the reader says it is ready. The model's bytes are written out below field by field, by protobuf
 * number; the spec makes them again from a few lines of protobuf writing.
 */
import type { InferenceSession } from './ort.js';

type Ort = typeof import('./ort.js');

/**
 * The ONNX model, field by field: `ir_version` 8, opset 17, one graph `g` of one node. Each field is its key
 * (its protobuf number and wire type) and then its value, or its length and its bytes.
 */
const FIELDS: readonly string[] = [
  // ModelProto.ir_version (1) = 8
  '08 08',
  // ModelProto.graph (7), 53 bytes
  '3a 35',
  // GraphProto.node (1), 14 bytes: input (1) "x" twice, output (2) "y", op_type (4) "Add"
  '0a 0e  0a 01 78  0a 01 78  12 01 79  22 03 41 64 64',
  // GraphProto.name (2) "g"
  '12 01 67',
  // GraphProto.input (11), 15 bytes: name (1) "x", type (2) of tensor_type (1) with elem_type (1) = 1
  // (float) and shape (2) of one dim (1) with dim_value (1) = 4
  '5a 0f  0a 01 78  12 0a  0a 08  08 01  12 04  0a 02  08 04',
  // GraphProto.output (12), 15 bytes: the same for "y"
  '62 0f  0a 01 79  12 0a  0a 08  08 01  12 04  0a 02  08 04',
  // ModelProto.opset_import (8), 4 bytes: domain (1) empty, version (2) = 17
  '42 04  0a 00  10 11',
];

export const SELF_TEST_MODEL: Uint8Array = Uint8Array.from(FIELDS.join(' ').split(/ +/u), (byte) =>
  Number.parseInt(byte, 16),
);

/** What the test gives the model, and what it must answer: each value twice. */
const INPUT: readonly number[] = [1, 2, 3, 4.5];

/** How the reader makes every session: the WebAssembly build alone, every optimisation, and no log. */
export const SESSION_OPTIONS: InferenceSession.SessionOptions = {
  executionProviders: ['wasm'],
  graphOptimizationLevel: 'all',
  logSeverityLevel: 4,
};

/** Lets go of a session; one that cannot be let go of is gone with the page anyway. */
export async function release(session: InferenceSession | null): Promise<void> {
  try {
    await session?.release();
  } catch {
    // Nothing more to free.
  }
}

/** Whether ONNX Runtime runs the model and answers each value doubled. It never rejects. */
export async function selfTest(ort: Ort): Promise<boolean> {
  let session: InferenceSession | null = null;
  try {
    session = await ort.InferenceSession.create(SELF_TEST_MODEL, SESSION_OPTIONS);
    const answer = await session.run({
      x: new ort.Tensor('float32', Float32Array.from(INPUT), [INPUT.length]),
    });
    const data = answer['y']?.data;
    return (
      data instanceof Float32Array &&
      data.length === INPUT.length &&
      INPUT.every((value, i) => data[i] === value * 2)
    );
  } catch {
    return false;
  } finally {
    await release(session);
  }
}
