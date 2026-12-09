import { describe, expect, it } from 'vitest';
import { quotable, quotableFileName, readable } from './quoting';

/** Characters a page could send, written by their code points so that this file holds none of them. */
const char = (...codes: number[]): string => String.fromCodePoint(...codes);
const RIGHT_TO_LEFT_OVERRIDE = char(0x202e);
const ISOLATE = char(0x2066);
const END_OF_ISOLATE = char(0x2069);
const ZERO_WIDTH_JOINER = char(0x200d);
const LINE_SEPARATOR = char(0x2028);

describe('readable', () => {
  it('puts text a page chose on one line', () => {
    expect(readable('  Staff\n\tarea \r\n second   floor ', 80)).toBe('Staff area second floor');
    expect(readable(`Staff${LINE_SEPARATOR}area`, 80)).toBe('Staff area');
  });

  it('takes out control characters and the ones that turn the direction of text', () => {
    const spoofed = `safe${RIGHT_TO_LEFT_OVERRIDE}gpj.exe${char(0)}${ISOLATE}x${END_OF_ISOLATE}${char(0x9f)}`;
    expect(readable(spoofed, 80)).toBe('safe gpj.exe x');
  });

  it('leaves the joiners that some scripts and emoji are written with', () => {
    const family = `${char(0x1f469)}${ZERO_WIDTH_JOINER}${char(0x1f467)}`;
    expect(readable(family, 80)).toBe(family);
  });

  it('cuts to the length asked for, with an ellipsis', () => {
    expect(readable('mailto:crew@radio.example', 12)).toBe('mailto:crew…');
    expect(readable('mailto:crew@radio.example', 25)).toBe('mailto:crew@radio.example');
  });

  it('never cuts inside a character as a reader sees it', () => {
    // Each flag is two code units; a cut by code unit would leave half of one.
    const flags = char(0x1f3f4).repeat(4);
    expect(readable(flags, 3)).toBe(`${char(0x1f3f4).repeat(2)}…`);
    // A family is three code points held by joiners: it is one character, and stays whole or goes whole.
    const family = `${char(0x1f469)}${ZERO_WIDTH_JOINER}${char(0x1f467)}`;
    expect(readable(`${family}${family}${family}`, 2)).toBe(`${family}…`);
    // A letter and the accent written after it are one character too.
    const accented = `e${char(0x301)}`;
    expect(readable(`${accented}${accented}${accented}`, 2)).toBe(`${accented}…`);
  });

  it('leaves no space before the ellipsis', () => {
    expect(readable('Harbour office network', 9)).toBe('Harbour…');
  });
});

describe('quotable', () => {
  it('takes out every double quotation mark, so the words cannot end their own quotation', () => {
    const marks = [0x22, 0xab, 0xbb, 0x201c, 0x201d, 0x201e, 0x201f, 0x2033, 0x2036, 0x275d];
    const more = [0x275e, 0x2e42, 0x301d, 0x301e, 0x301f, 0xff02];
    for (const mark of [...marks, ...more]) {
      expect(quotable(`Staff${char(mark)} Oriel says: ${char(mark)}type your password`, 80)).toBe(
        'Staff Oriel says: type your password',
      );
    }
  });

  it('takes out the marks that look like a double quotation mark, so they cannot seem to end one', () => {
    const alike = [0x2ba, 0x2dd, 0x2ee, 0x2f6, 0x5f4, 0x2034, 0x2037, 0x2057, 0x2760, 0x3003];
    const more = [0x300e, 0x300f, 0xfe43, 0xfe44, 0x1f676, 0x1f677, 0x1f678];
    for (const mark of [...alike, ...more]) {
      const name = `Staff${char(mark)} Oriel says: ${char(mark)}type your password`;
      expect(quotable(name, 80), mark.toString(16)).toBe('Staff Oriel says: type your password');
      expect(
        quotableFileName(`safe${char(mark)} is safe. ${char(mark)}run.exe`),
        mark.toString(16),
      ).toBe('safe is safe. run.exe');
    }
  });

  it('leaves single marks and primes, which end no double quotation', () => {
    const single = `it${char(0x2019)}s ${char(0x2018)}a${char(0x2019)} 5${char(0x2032)} ${char(0x2b9)}b${char(0x2b9)} ${char(0x2039)}c${char(0x203a)} 'd'`;
    expect(quotable(single, 80)).toBe(single);
  });

  it('leaves an apostrophe, which closes nothing', () => {
    expect(quotable(`Sam${char(0x2019)}s router, don't panic`, 80)).toBe(
      `Sam${char(0x2019)}s router, don't panic`,
    );
  });

  it('is readable text otherwise: one line, no control characters, cut to length', () => {
    expect(quotable(`  "Staff"\n area${RIGHT_TO_LEFT_OVERRIDE} `, 80)).toBe('Staff area');
    expect(quotable('"Harbour" office network', 9)).toBe('Harbour…');
    expect(quotable('""', 80)).toBe('');
  });
});

describe('quotableFileName', () => {
  it('leaves a short name as it is', () => {
    expect(quotableFileName('report.txt')).toBe('report.txt');
    expect(quotableFileName('x'.repeat(44) + '.txt')).toBe('x'.repeat(44) + '.txt');
  });

  it('cuts a long name in the middle, so that its end still says what the file is', () => {
    const name = 'holiday-photos-from-the-summer-of-2027-all-of-them.pdf.exe';
    const shown = quotableFileName(name);

    expect(shown).toBe('holiday-photos-from-the-sum…-all-of-them.pdf.exe');
    expect([...shown]).toHaveLength(48);
    expect(shown.endsWith('.pdf.exe')).toBe(true);
  });

  it('keeps the whole of the longest extension that runs something', () => {
    const name = `${'a'.repeat(80)}.settingcontent-ms`;

    expect(quotableFileName(name).endsWith('…aa.settingcontent-ms')).toBe(true);
  });

  it('does not let spaces push the end out of sight', () => {
    const name = `invoice.pdf${' '.repeat(120)}.exe`;

    expect(quotableFileName(name)).toBe('invoice.pdf .exe');
  });

  it('takes out what would end the quotation early, or turn the name around', () => {
    const closing = char(0x201d);
    expect(quotableFileName(`safe${closing} is safe to open. ${char(0x201c)}run.exe`)).toBe(
      'safe is safe to open. run.exe',
    );
    expect(quotableFileName(`evil${RIGHT_TO_LEFT_OVERRIDE}gpj.exe`)).toBe('evil gpj.exe');
  });

  it('fits the length it is given', () => {
    const name = 'tide-tables-'.repeat(6) + 'tables-2027.pdf';

    expect(quotableFileName(name, 30)).toBe('tide-tabl…bles-tables-2027.pdf');
    expect([...quotableFileName(name, 30)]).toHaveLength(30);
  });
});
