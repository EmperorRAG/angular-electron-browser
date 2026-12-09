import { describe, expect, it } from 'vitest';
import { collapse, cut, isBlank, leadOf, primaryOf, trailOf } from './text';

describe('text', () => {
  it('makes each run of HTML white space one space, and leaves a no-break space alone', () => {
    expect(collapse(' a \t\n\f\r b  c ')).toBe(' a b  c ');
    expect(isBlank(' \n\t')).toBe(true);
    expect(isBlank(' ')).toBe(false);
    expect(isBlank('')).toBe(true);
  });

  it('keeps the white space at both ends as it stands', () => {
    expect(leadOf('\n  Haus \t')).toBe('\n  ');
    expect(trailOf('\n  Haus \t')).toBe(' \t');
    expect(leadOf('Haus')).toBe('');
    expect(trailOf('Haus')).toBe('');
  });

  it('cuts without leaving half of a surrogate pair', () => {
    expect(cut('abc', 5)).toBe('abc');
    expect(cut('abcdef', 3)).toBe('abc');
    expect(cut('ab\u{1F600}', 3)).toBe('ab');
    expect(cut('ab\u{1F600}', 4)).toBe('ab\u{1F600}');
  });

  it('reads the primary subtag of a lang value', () => {
    expect(primaryOf(' de-AT ')).toBe('de');
    expect(primaryOf('JA')).toBe('ja');
    expect(primaryOf('zh_Hant')).toBe('zh');
    expect(primaryOf('')).toBe('');
  });
});
