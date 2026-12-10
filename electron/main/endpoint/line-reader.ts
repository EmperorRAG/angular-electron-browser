/**
 * Bytes in, whole lines out, with a byte limit: how the endpoint reads a client's socket. Pure.
 *
 * - A line ends with `\n`; a `\r` right before it is dropped. The limit counts a line's bytes before its `\n`
 *   (a `\r` there counts), before they are decoded, and is asked again for each line, so that it can grow once
 *   the hello is read.
 * - What is not yet a whole line is held to the limit too: a client that never sends `\n` is cut off as soon as
 *   its unread bytes pass it, never after.
 * - A line is decoded as UTF-8 that must be well formed. One that is not is reported as malformed, never read as
 *   text with replacement characters. A character split between two chunks comes out whole, since a line is
 *   decoded only once all of it has come.
 */

export interface LineReader {
  /** The next bytes of the stream. Nothing is read once the reader stopped. */
  push(chunk: Uint8Array): void;
  /** Reads nothing more, and lets go of what it held. */
  stop(): void;
}

const NEWLINE = 0x0a;
const RETURN = 0x0d;

function copyOf(bytes: Uint8Array, start: number, end: number): Uint8Array {
  const copy = new Uint8Array(end - start);
  copy.set(bytes.subarray(start, end));
  return copy;
}

/**
 * @param limit the most bytes a line may have now; read again before each line is judged.
 * @param onLine a whole line, decoded, without its end.
 * @param onTooLong called once, when a line passes the limit before its end came; the reader then stops.
 * @param onMalformed a whole line that is not UTF-8; the reader goes on unless it is stopped.
 */
export function createLineReader(
  limit: () => number,
  onLine: (line: string) => void,
  onTooLong: () => void,
  onMalformed: () => void,
): LineReader {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let held: Uint8Array[] = [];
  let heldBytes = 0;
  let stopped = false;

  const stop = (): void => {
    stopped = true;
    held = [];
    heldBytes = 0;
  };

  const tooLong = (): void => {
    stop();
    onTooLong();
  };

  /** The line made of what was held and `tail`, decoded. */
  const finish = (tail: Uint8Array): void => {
    const parts = [...held, tail];
    const total = heldBytes + tail.length;
    held = [];
    heldBytes = 0;
    const bytes = new Uint8Array(total);
    let at = 0;
    for (const part of parts) {
      bytes.set(part, at);
      at += part.length;
    }
    const end = total > 0 && bytes[total - 1] === RETURN ? total - 1 : total;
    let line: string;
    try {
      line = decoder.decode(bytes.subarray(0, end));
    } catch {
      onMalformed();
      return;
    }
    onLine(line);
  };

  const push = (chunk: Uint8Array): void => {
    let start = 0;
    while (!stopped && start < chunk.length) {
      const newline = chunk.indexOf(NEWLINE, start);
      const end = newline < 0 ? chunk.length : newline;
      if (heldBytes + (end - start) > limit()) {
        tooLong();
        return;
      }
      if (newline < 0) {
        held.push(copyOf(chunk, start, end));
        heldBytes += end - start;
        return;
      }
      finish(copyOf(chunk, start, end));
      start = newline + 1;
    }
  };

  return { push, stop };
}
