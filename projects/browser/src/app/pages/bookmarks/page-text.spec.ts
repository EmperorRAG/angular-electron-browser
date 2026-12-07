import { counted, holdsEvery, searchTerms, shortTitle } from './page-text';

describe('page text', () => {
  it('reads a search as its words, in lower case', () => {
    expect(searchTerms('  Tide   TIMES ')).toEqual(['tide', 'times']);
    expect(searchTerms('   ')).toEqual([]);
  });

  it('matches text that holds every word, whatever its case', () => {
    const text = 'Tide times https://tides.example/za/hout-bay';
    expect(holdsEvery(text, ['tide', 'hout'])).toBe(true);
    expect(holdsEvery(text, ['tide', 'radio'])).toBe(false);
    expect(holdsEvery(text, [])).toBe(true);
  });

  it('counts with the noun that fits the number', () => {
    expect(counted(1, 'bookmark')).toBe('1 bookmark');
    expect(counted(3, 'bookmark')).toBe('3 bookmarks');
    expect(counted(0, 'match', 'matches')).toBe('0 matches');
  });

  it('cuts a long name down to fit a sentence and leaves a short one alone', () => {
    expect(shortTitle('Tide times')).toBe('Tide times');
    expect(shortTitle('abcdefghij', 5)).toBe('abcd…');
    // No space is left hanging before the ellipsis.
    expect(shortTitle('ab  cdefgh', 4)).toBe('ab…');
    // A character that takes two code units is never cut in half.
    expect(shortTitle('🌊🌊🌊🌊🌊🌊', 4)).toBe('🌊🌊🌊…');
  });

  it('gives a title fit to be quoted: one line, and no quotation mark of its own', () => {
    expect(shortTitle('Tide\ntimes \u201Cfor today\u201D')).toBe('Tide times for today');
    expect(shortTitle('safe\u202Eexe.txt')).toBe('safe exe.txt');
  });
});
