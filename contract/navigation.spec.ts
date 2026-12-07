import { describe, expect, it } from 'vitest';
import { resolveNavigation, searchUrl, securityOf } from './navigation';

const url = (text: string) => resolveNavigation(text, 'https://search.example/?q=%s');

describe('resolveNavigation', () => {
  it('returns nothing for nothing typed', () => {
    expect(url('')).toBeNull();
    expect(url('   ')).toBeNull();
  });

  it('loads full web addresses as written', () => {
    expect(url('https://example.com/a?b=1#c')).toEqual({
      kind: 'url',
      url: 'https://example.com/a?b=1#c',
    });
    expect(url('  http://example.com  ')).toEqual({ kind: 'url', url: 'http://example.com/' });
    expect(url('file:///tmp/notes.html')).toEqual({ kind: 'url', url: 'file:///tmp/notes.html' });
    expect(url('about:blank')).toEqual({ kind: 'url', url: 'about:blank' });
  });

  it('loads Oriel pages and searches for Oriel addresses that name no page', () => {
    expect(url('oriel://settings')).toEqual({ kind: 'url', url: 'oriel://settings/' });
    expect(url('oriel://settings/privacy')).toEqual({
      kind: 'url',
      url: 'oriel://settings/privacy',
    });
    expect(url('oriel://chrome/')?.kind).toBe('search');
    expect(url('oriel://nothing')?.kind).toBe('search');
  });

  it('adds https:// to a dotted host', () => {
    expect(url('example.com')).toEqual({ kind: 'url', url: 'https://example.com/' });
    expect(url('example.com/page?x=1')).toEqual({
      kind: 'url',
      url: 'https://example.com/page?x=1',
    });
    expect(url('sub.example.co.uk:8443/a')).toEqual({
      kind: 'url',
      url: 'https://sub.example.co.uk:8443/a',
    });
  });

  it('adds http:// to local hosts and IP addresses', () => {
    expect(url('localhost')).toEqual({ kind: 'url', url: 'http://localhost/' });
    expect(url('localhost:4200/app')).toEqual({ kind: 'url', url: 'http://localhost:4200/app' });
    expect(url('127.0.0.1:8080')).toEqual({ kind: 'url', url: 'http://127.0.0.1:8080/' });
    expect(url('[::1]:3000')).toEqual({ kind: 'url', url: 'http://[::1]:3000/' });
    expect(url('intranet/wiki')).toEqual({ kind: 'url', url: 'http://intranet/wiki' });
    expect(url('intranet:8080')).toEqual({ kind: 'url', url: 'http://intranet:8080/' });
  });

  it('searches for words, questions and numbers', () => {
    expect(url('tide times')).toEqual({
      kind: 'search',
      url: 'https://search.example/?q=tide%20times',
    });
    expect(url('angular')).toEqual({ kind: 'search', url: 'https://search.example/?q=angular' });
    expect(url('? example.com')).toEqual({
      kind: 'search',
      url: 'https://search.example/?q=example.com',
    });
    expect(url('3.14')?.kind).toBe('search');
    expect(url('what is 1.2.3')?.kind).toBe('search');
  });

  it('never navigates to a scheme that runs code or belongs to another program', () => {
    for (const text of [
      'javascript:alert(1)',
      'data:text/html,<p>hi',
      'mailto:someone@example.com',
      'view-source:https://example.com',
      'chrome://settings',
      'vbscript:x',
    ]) {
      expect(url(text)?.kind, text).toBe('search');
    }
  });

  it('searches for a web address that does not parse', () => {
    expect(url('https://')?.kind).toBe('search');
    expect(url('http:example')?.kind).toBe('search');
  });
});

describe('searchUrl', () => {
  it('encodes the words into the template', () => {
    expect(searchUrl('a&b c', 'https://s.example/?q=%s&x=1')).toBe(
      'https://s.example/?q=a%26b%20c&x=1',
    );
  });
});

describe('securityOf', () => {
  it('names the connection of an address', () => {
    expect(securityOf('https://example.com/')).toBe('secure');
    expect(securityOf('http://example.com/')).toBe('insecure');
    expect(securityOf('file:///tmp/a.html')).toBe('local');
    expect(securityOf('oriel://settings/')).toBe('internal');
    expect(securityOf('about:blank')).toBe('internal');
    expect(securityOf('')).toBe('internal');
  });
});
