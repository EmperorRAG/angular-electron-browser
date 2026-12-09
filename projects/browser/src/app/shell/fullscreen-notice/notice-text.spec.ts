import { screenHolder } from './notice-text';

describe('screenHolder', () => {
  it('names a website by its host, exactly as it stands', () => {
    expect(screenHolder('https://example.com')).toBe('example.com');
    expect(screenHolder('https://www.example.com')).toBe('www.example.com');
    expect(screenHolder('http://video.example.co.uk')).toBe('video.example.co.uk');
  });

  it('keeps a port that says something, and drops the one the scheme implies', () => {
    expect(screenHolder('http://127.0.0.1:4310')).toBe('127.0.0.1:4310');
    expect(screenHolder('https://example.com:8443')).toBe('example.com:8443');
    expect(screenHolder('https://example.com:443')).toBe('example.com');
  });

  it('keeps an internationalised name in the form that cannot be taken for another', () => {
    expect(screenHolder('https://xn--exmple-cua.com')).toBe('xn--exmple-cua.com');
    expect(screenHolder('https://exämple.com')).toBe('xn--exmple-cua.com');
  });

  it('calls a page opened from a file "This file"', () => {
    expect(screenHolder('file://')).toBe('This file');
  });

  it('calls a page that belongs to no site "This page"', () => {
    for (const origin of [
      null,
      '',
      'null',
      'about:blank',
      'not an address',
      'oriel://settings',
      'data:text/html,hello',
      'javascript:alert(1)',
    ]) {
      expect(screenHolder(origin), String(origin)).toBe('This page');
    }
  });

  it('takes only the host from more than an origin', () => {
    expect(screenHolder('https://user:secret@example.com/path?query#part')).toBe('example.com');
  });
});
