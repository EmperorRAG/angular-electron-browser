import { describe, expect, it } from 'vitest';
import { siteQuestion } from '../extensions/questions';
import {
  readSiteAnswer,
  shownSite,
  siteOf,
  siteQuestionFor,
  siteStateOf,
  siteVerdict,
} from './site-grants';

describe('the site of an address', () => {
  it('is the origin of an http: or https: address', () => {
    expect(siteOf('https://example.com/a?b#c')).toBe('https://example.com');
    expect(siteOf('http://example.com/')).toBe('http://example.com');
    expect(siteOf('https://example.com:8443/x')).toBe('https://example.com:8443');
    expect(siteOf('https://example.com:443/x')).toBe('https://example.com');
    expect(siteOf('https://www.example.com/')).toBe('https://www.example.com');
    expect(siteOf('https://user:pass@example.com/')).toBe('https://example.com');
    expect(siteOf('HTTPS://EXAMPLE.COM/')).toBe('https://example.com');
  });

  it.each([
    'file:///etc/passwd',
    'oriel://settings/',
    'javascript:alert(1)',
    'data:text/html,hi',
    'blob:https://example.com/0f2c',
    'view-source:https://example.com/',
    'devtools://devtools/bundled/inspector.html',
    'about:blank',
    'ftp://example.com/',
    'not an address',
    '',
  ])('is none for %s', (url) => {
    expect(siteOf(url)).toBeNull();
  });

  it('is none for a tab that shows anything but a web page', () => {
    expect(shownSite('web', 'https://example.com/')).toBe('https://example.com');
    expect(shownSite('internal', 'https://example.com/')).toBeNull();
    expect(shownSite('error', 'https://example.com/')).toBeNull();
    expect(shownSite('certificate', 'https://example.com/')).toBeNull();
    expect(shownSite('crashed', 'https://example.com/')).toBeNull();
    expect(shownSite('web', 'file:///tmp/a.html')).toBeNull();
  });
});

describe('the verdict on a site', () => {
  it.each([
    ['kept allow', 'allow', undefined, false, 'allow'],
    ['kept allow over a run block', 'allow', 'block', false, 'allow'],
    ['kept block', 'block', undefined, false, 'site-refused'],
    ['kept block over a run allow', 'block', 'allow', true, 'site-refused'],
    ['run allow', 'ask', 'allow', false, 'allow'],
    ['run block', 'ask', 'block', false, 'site-refused'],
    ['asking', 'ask', undefined, true, 'site-asked'],
    ['nothing yet', 'ask', undefined, false, 'ask'],
  ] as const)('%s', (_name, kept, run, asking, verdict) => {
    expect(siteVerdict(kept, run, asking)).toBe(verdict);
  });

  it('is what targets says of a site', () => {
    expect(siteStateOf('allow')).toBe('allow');
    expect(siteStateOf('site-refused')).toBe('block');
    expect(siteStateOf('site-asked')).toBe('ask');
    expect(siteStateOf('ask')).toBe('ask');
  });
});

describe('the question', () => {
  it("is P1's, in Appendix C's words, for the extension and the site", () => {
    expect(siteQuestionFor('Claude', 'https://example.com')).toEqual(
      siteQuestion('Claude', 'https://example.com'),
    );
  });

  it('keeps an answer with the box, holds one without it for the run, and does nothing when dismissed', () => {
    expect(readSiteAnswer({ yes: true, checked: true })).toEqual({ keep: 'allow' });
    expect(readSiteAnswer({ yes: false, checked: true })).toEqual({ keep: 'block' });
    expect(readSiteAnswer({ yes: true, checked: false })).toEqual({ run: 'allow' });
    expect(readSiteAnswer({ yes: false, checked: false })).toEqual({ run: 'block' });
    expect(readSiteAnswer(null)).toBeNull();
  });
});
