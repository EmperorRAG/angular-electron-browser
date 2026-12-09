// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { PAGE_LIMITS } from './page-shapes';
import { gather, type Taken } from './units';

const taken = (raw: string): Taken => ({
  node: document.createTextNode(raw),
  raw,
  chain: [],
  declares: null,
});

describe('gather', () => {
  it('holds a bounded number of blank texts after the last text', () => {
    const gathering = gather();
    expect(gathering.add(taken('Eins'))).toBe(true);
    for (let count = 0; count < 100; count += 1) {
      gathering.add(taken(' '));
    }
    expect(gathering.add(taken('Zwei'))).toBe(false);
    expect(gathering.texts.length).toBeLessThanOrEqual(PAGE_LIMITS.textsAUnit + 3);
  });
});
