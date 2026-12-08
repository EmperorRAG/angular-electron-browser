import { inject, LOCALE_ID, Pipe, PipeTransform } from '@angular/core';

const UNITS = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte'] as const;

/**
 * `{{ 1536 | oriBytes }}` → `1.5 kB`, localised with `Intl.NumberFormat` and the app's `LOCALE_ID`. Whole bytes
 * are spelt out (`0 bytes`, `1 byte`, `999 bytes`): the short form of that unit has no plural in English.
 */
@Pipe({ name: 'oriBytes' })
export class OriBytes implements PipeTransform {
  private readonly locale = inject(LOCALE_ID);

  transform(bytes: number | null | undefined): string {
    if (bytes == null || !Number.isFinite(bytes) || bytes < 0) {
      return '';
    }
    let value = bytes;
    let unit = 0;
    while (value >= 1000 && unit < UNITS.length - 1) {
      value /= 1000;
      unit++;
    }
    return new Intl.NumberFormat(this.locale, {
      style: 'unit',
      unit: UNITS[unit],
      unitDisplay: unit === 0 ? 'long' : 'short',
      maximumFractionDigits: unit === 0 ? 0 : 1,
    }).format(value);
  }
}
