import { describe, expect, it } from 'vitest';
import { QUARANTINE_ATTRIBUTE, quarantineValue } from './quarantine';

const ID = '8DB7C59A-AB3B-41BE-8741-6A916964DD34';

describe('quarantineValue', () => {
  it('names the attribute macOS reads', () => {
    expect(QUARANTINE_ATTRIBUTE).toBe('com.apple.quarantine');
  });

  it('says a browser downloaded the file, when, who did and which download it was', () => {
    // 1 700 000 000 seconds after the epoch is 6553f100 in hexadecimal.
    expect(quarantineValue(1_700_000_000_000, 'Oriel', ID)).toBe(`0081;6553f100;Oriel;${ID}`);
  });

  it('counts whole seconds, and gives the time eight digits', () => {
    expect(quarantineValue(1_700_000_000_999, 'Oriel', ID)).toBe(`0081;6553f100;Oriel;${ID}`);
    expect(quarantineValue(255_000, 'Oriel', ID)).toBe(`0081;000000ff;Oriel;${ID}`);
  });

  it('gives a time that is no time as the epoch', () => {
    for (const at of [Number.NaN, Number.POSITIVE_INFINITY, -1, 0]) {
      expect(quarantineValue(at, 'Oriel', ID)).toBe(`0081;00000000;Oriel;${ID}`);
    }
  });

  it('keeps four fields whatever the name holds', () => {
    const value = quarantineValue(1_700_000_000_000, 'Ori;el\n  Nightly\0', `${ID};extra`);
    expect(value).toBe(`0081;6553f100;Oriel Nightly;${ID}extra`);
    expect(value.split(';')).toHaveLength(4);
  });

  it('cuts a field that is too long', () => {
    const [, , who, which] = quarantineValue(0, 'n'.repeat(200), 'i'.repeat(200)).split(';');
    expect(who).toBe('n'.repeat(64));
    expect(which).toBe('i'.repeat(64));
  });
});
