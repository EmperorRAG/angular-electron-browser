/**
 * The picture reader that answers by rule. Only tests use it: main asks for it with a `start` whose `wasm` is
 * `null`, which only an unpackaged Oriel sends. It runs in the same page, over the same port, as ONNX Runtime
 * does, and is given the same decoded pictures.
 *
 * It looks for pixels of six key colours, each channel above 250 or under 6. All the pixels of one colour make
 * one region, its box the smallest one round them, and each colour has its answer:
 *
 * | Colour | Answer |
 * | --- | --- |
 * | red | `こんにちは` |
 * | green | `世界` |
 * | blue | `猫` |
 * | yellow | `<b>猫</b>`: markup that must arrive as text |
 * | cyan | `猫`, and the whole answer takes 1.5 seconds |
 * | magenta | the picture's read fails |
 *
 * The regions come in the reading order the real reader gives them (`orderRegions`): bands from the top, and
 * right to left inside a band. It takes any files as a reader's.
 *
 * Pure: the wait is passed in.
 */
import type { ReaderBackend, ReaderImage } from './reader-backend';
import { orderRegions } from './reader-pipeline';
import type { ReadLine } from './reader-protocol';

/** How long an answer takes when the picture holds cyan. */
export const SLOW_MS = 1_500;

/** A key colour by its three channels, each on (above 250) or off (under 6): red is `100`. */
type Key = '100' | '010' | '001' | '110' | '011' | '101';

const TEXTS: ReadonlyMap<Key, string> = new Map<Key, string>([
  ['100', 'こんにちは'],
  ['010', '世界'],
  ['001', '猫'],
  ['110', '<b>猫</b>'],
  ['011', '猫'],
]);
const SLOW: Key = '011';
const FAIL: Key = '101';

/** One channel's part of a key: `1` above 250, `0` under 6, and nothing in between. */
function bit(value: number): '0' | '1' | null {
  if (value > 250) {
    return '1';
  }
  return value < 6 ? '0' : null;
}

function keyOf(r: number, g: number, b: number): Key | null {
  const red = bit(r);
  const green = bit(g);
  const blue = bit(b);
  if (red === null || green === null || blue === null) {
    return null;
  }
  const key = `${red}${green}${blue}`;
  return key === '000' || key === '111' ? null : (key as Key);
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type ScriptedRead =
  | { readonly ok: true; readonly lines: readonly ReadLine[]; readonly slow: boolean }
  | { readonly ok: false };

/** What the reader that answers by rule reads in `image`. */
export function scriptedRead(image: ReaderImage): ScriptedRead {
  const { width, height, data } = image;
  const boxes = new Map<Key, Box>();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      if ((data[at + 3] ?? 0) <= 250) {
        continue;
      }
      const key = keyOf(data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0);
      if (key === null) {
        continue;
      }
      const box = boxes.get(key);
      if (box === undefined) {
        boxes.set(key, { left: x, top: y, right: x, bottom: y });
      } else {
        box.left = Math.min(box.left, x);
        box.right = Math.max(box.right, x);
        box.bottom = y;
      }
    }
  }
  if (boxes.has(FAIL)) {
    return { ok: false };
  }
  const lines: ReadLine[] = [];
  for (const [key, box] of boxes) {
    const text = TEXTS.get(key);
    if (text !== undefined) {
      lines.push({
        x: box.left,
        y: box.top,
        w: box.right - box.left + 1,
        h: box.bottom - box.top + 1,
        text,
      });
    }
  }
  return { ok: true, lines: orderRegions(lines), slow: boxes.has(SLOW) };
}

/** The reader that answers by rule, as the page's core drives it. */
export function createScriptedReader(wait: (ms: number) => Promise<void>): ReaderBackend {
  const loaded = new Set<string>();
  return {
    start: () => Promise.resolve(true),
    load(from) {
      loaded.add(from);
      return Promise.resolve(true);
    },
    async read(from, image) {
      if (!loaded.has(from)) {
        return null;
      }
      const answer = scriptedRead(image);
      if (!answer.ok) {
        return null;
      }
      if (answer.slow) {
        await wait(SLOW_MS);
      }
      return answer.lines;
    },
    drop(from) {
      loaded.delete(from);
      return Promise.resolve();
    },
  };
}
