import { describe, expect, it } from 'vitest';
import { createLineReader } from './line-reader';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

function reader(limit: () => number = () => 100) {
  const lines: string[] = [];
  const events: string[] = [];
  const read = createLineReader(
    limit,
    (line) => {
      lines.push(line);
      events.push(`line:${line}`);
    },
    () => events.push('too-long'),
    () => events.push('malformed'),
  );
  return { read, lines, events };
}

describe('the line reader', () => {
  it('puts one line together from many chunks', () => {
    const { read, lines } = reader();
    for (const part of ['{"t"', ':"b', 'ye"', '}', '\n']) {
      read.push(bytes(part));
    }
    expect(lines).toEqual(['{"t":"bye"}']);
  });

  it('reads many lines from one chunk', () => {
    const { read, lines } = reader();
    read.push(bytes('one\ntwo\nthree\nfour'));
    expect(lines).toEqual(['one', 'two', 'three']);
    read.push(bytes('\n'));
    expect(lines).toEqual(['one', 'two', 'three', 'four']);
  });

  it('brings a character split across chunks out whole', () => {
    const { read, lines } = reader();
    const all = bytes('\u00e9\u20ac\ud83d\ude00\n');
    for (const byte of all) {
      read.push(Uint8Array.of(byte));
    }
    expect(lines).toEqual(['\u00e9\u20ac\ud83d\ude00']);
  });

  it('drops a \\r before the \\n, and only there', () => {
    const { read, lines } = reader();
    read.push(bytes('a\r\nb\rc\n\r\n'));
    expect(lines).toEqual(['a', 'b\rc', '']);
  });

  it('takes a line exactly at the limit, and stops one byte over it', () => {
    const exact = reader(() => 8);
    exact.read.push(bytes('12345678\n'));
    expect(exact.events).toEqual(['line:12345678']);

    const over = reader(() => 8);
    over.read.push(bytes('123456789\n'));
    expect(over.events).toEqual(['too-long']);
    over.read.push(bytes('ok\n'));
    expect(over.events).toEqual(['too-long']);
  });

  it('counts bytes, not characters', () => {
    const exact = reader(() => 4);
    exact.read.push(bytes('\u00e9\u00e9\n'));
    expect(exact.events).toEqual(['line:\u00e9\u00e9']);
    const over = reader(() => 4);
    over.read.push(bytes('\u00e9\u00e9\u00e9\n'));
    expect(over.events).toEqual(['too-long']);
  });

  it('holds what is not yet a line to the limit, and says so once', () => {
    const { read, events } = reader(() => 8);
    read.push(bytes('1234'));
    read.push(bytes('5678'));
    expect(events).toEqual([]);
    read.push(bytes('9'));
    expect(events).toEqual(['too-long']);
    read.push(bytes('more and more'));
    read.push(bytes('\n'));
    expect(events).toEqual(['too-long']);
  });

  it('reads the limit again for each line', () => {
    let limit = 4;
    const lines: string[] = [];
    const events: string[] = [];
    const read = createLineReader(
      () => limit,
      (line) => {
        lines.push(line);
        // The first line opens the way to longer ones.
        limit = 16;
      },
      () => events.push('too-long'),
      () => events.push('malformed'),
    );
    read.push(bytes('abcd\n0123456789abcdef\n'));
    expect(lines).toEqual(['abcd', '0123456789abcdef']);
    expect(events).toEqual([]);
    limit = 2;
    read.push(bytes('abc'));
    expect(events).toEqual(['too-long']);
  });

  it('reports a line that is not UTF-8 as malformed, and reads on', () => {
    const { read, events } = reader();
    read.push(Uint8Array.of(0x61, 0xff, 0x62, 0x0a));
    read.push(Uint8Array.of(0xc3, 0x0a));
    read.push(Uint8Array.of(0xed, 0xa0, 0x80, 0x0a)); // a surrogate's code, which UTF-8 never holds
    read.push(Uint8Array.of(0xc0, 0xaf, 0x0a)); // an overlong "/"
    read.push(bytes('fine\n'));
    expect(events).toEqual(['malformed', 'malformed', 'malformed', 'malformed', 'line:fine']);
  });

  it('keeps a byte-order mark as it came', () => {
    const { read, lines } = reader();
    read.push(Uint8Array.of(0xef, 0xbb, 0xbf, 0x7b, 0x7d, 0x0a));
    expect(lines).toEqual(['\ufeff{}']);
  });

  it('reads nothing once stopped', () => {
    const { read, lines } = reader();
    read.push(bytes('one\ntw'));
    read.stop();
    read.push(bytes('o\nthree\n'));
    expect(lines).toEqual(['one']);
  });

  it('stops in the middle of a chunk when a line stops it', () => {
    const lines: string[] = [];
    const read = createLineReader(
      () => 100,
      (line) => {
        lines.push(line);
        read.stop();
      },
      () => undefined,
      () => undefined,
    );
    read.push(bytes('one\ntwo\n'));
    expect(lines).toEqual(['one']);
  });

  it('does not keep a chunk the caller may reuse', () => {
    const { read, lines } = reader();
    const chunk = bytes('abc');
    read.push(chunk);
    chunk.fill(0x78);
    read.push(bytes('\n'));
    expect(lines).toEqual(['abc']);
  });
});
