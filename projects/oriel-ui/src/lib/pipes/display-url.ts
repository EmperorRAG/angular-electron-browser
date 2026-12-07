import { Pipe, PipeTransform } from '@angular/core';

export type OriDisplayUrlMode = 'full' | 'host';

/** Strips what people don't need to read: scheme, `www.`, a lone trailing slash. Invalid input is returned as is. */
export function toDisplayUrl(value: string | null | undefined, mode: OriDisplayUrlMode = 'full'): string {
  if (!value) {
    return '';
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return value;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return value;
  }
  const host = url.hostname.replace(/^www\./, '') + (url.port ? `:${url.port}` : '');
  if (mode === 'host') {
    return host;
  }
  const path = url.pathname === '/' ? '' : url.pathname;
  return `${host}${path}${url.search}${url.hash}`;
}

/**
 * `{{ tab.url | oriDisplayUrl }}` → `angular.dev/guide/signals`; `{{ url | oriDisplayUrl: 'host' }}` → `angular.dev`.
 * Display only — always navigate with the real URL.
 */
@Pipe({ name: 'oriDisplayUrl' })
export class OriDisplayUrl implements PipeTransform {
  transform(value: string | null | undefined, mode: OriDisplayUrlMode = 'full'): string {
    return toDisplayUrl(value, mode);
  }
}
