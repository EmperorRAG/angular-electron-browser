import { LOCALE_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { OriBytes } from './bytes';

function pipe(locale = 'en-US'): OriBytes {
  TestBed.configureTestingModule({ providers: [OriBytes, { provide: LOCALE_ID, useValue: locale }] });
  return TestBed.inject(OriBytes);
}

describe('OriBytes', () => {
  it('spells out whole bytes, in the singular or the plural, without a fraction', () => {
    const bytes = pipe();
    expect(bytes.transform(0)).toBe('0 bytes');
    expect(bytes.transform(1)).toBe('1 byte');
    expect(bytes.transform(999)).toBe('999 bytes');
  });

  it('steps up a unit at each power of 1000 and keeps one decimal place', () => {
    const bytes = pipe();
    expect(bytes.transform(1536)).toBe('1.5 kB');
    expect(bytes.transform(2_000_000)).toBe('2 MB');
    expect(bytes.transform(3_250_000_000)).toBe('3.3 GB');
    expect(bytes.transform(5e15)).toBe('5,000 TB');
  });

  it('returns an empty string for a size it cannot show', () => {
    const bytes = pipe();
    expect(bytes.transform(null)).toBe('');
    expect(bytes.transform(undefined)).toBe('');
    expect(bytes.transform(-1)).toBe('');
    expect(bytes.transform(Number.NaN)).toBe('');
  });

  it('follows the app locale', () => {
    expect(pipe('de-DE').transform(1536)).toBe('1,5 kB');
  });
});
