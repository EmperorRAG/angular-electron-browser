import { describe, expect, it } from 'vitest';
import { navigationVerdict } from './url-policy';

const browser = (url: string) => navigationVerdict({ url, initiator: 'browser', mainFrame: true });
const page = (url: string, mainFrame = true) =>
  navigationVerdict({ url, initiator: 'page', mainFrame });

describe('navigationVerdict', () => {
  it('lets the web load from anywhere', () => {
    for (const url of [
      'https://example.com/',
      'http://example.com/a?b#c',
      'HTTPS://EXAMPLE.COM/',
    ]) {
      expect(browser(url), url).toBe('allow');
      expect(page(url), url).toBe('allow');
      expect(page(url, false), url).toBe('allow');
    }
  });

  it('lets only the browser open files and Oriel pages, and only in the tab itself', () => {
    expect(browser('file:///tmp/a.html')).toBe('allow');
    expect(browser('oriel://settings/')).toBe('allow');
    expect(page('file:///etc/passwd')).toBe('block');
    expect(page('file:///etc/passwd', false)).toBe('block');
    expect(page('oriel://settings/')).toBe('block');
    expect(page('oriel://settings/', false)).toBe('block');
    expect(
      navigationVerdict({ url: 'oriel://settings/', initiator: 'browser', mainFrame: false }),
    ).toBe('block');
  });

  it('never loads the window UI or an unknown Oriel address in a tab', () => {
    expect(browser('oriel://chrome/')).toBe('block');
    expect(browser('oriel://chrome/index.html')).toBe('block');
    expect(browser('oriel://nothing/')).toBe('block');
    expect(page('oriel://chrome/')).toBe('block');
  });

  it('allows blank documents, and data and blob documents where pages may use them', () => {
    expect(page('about:blank')).toBe('allow');
    expect(page('about:srcdoc', false)).toBe('allow');
    expect(browser('about:blank')).toBe('allow');
    expect(page('data:text/html,<p>x', false)).toBe('allow');
    expect(page('data:text/html,<p>x')).toBe('block');
    expect(browser('data:text/html,<p>x')).toBe('block');
    expect(page('blob:https://example.com/1234')).toBe('allow');
    expect(browser('blob:https://example.com/1234')).toBe('block');
  });

  it('hands addresses of other apps to the person to decide, at the top level only', () => {
    for (const url of [
      'mailto:a@example.com',
      'tel:+15550100',
      'ftp://example.com/',
      'zoommtg://example.com/join?confno=1',
      'MAILTO:a@example.com',
    ]) {
      expect(browser(url), url).toBe('external');
      expect(page(url), url).toBe('external');
      expect(page(url, false), url).toBe('block');
    }
  });

  it('blocks everything else', () => {
    for (const url of [
      'javascript:alert(1)',
      'vbscript:msgbox(1)',
      'about:config',
      'chrome://gpu',
      'devtools://devtools/',
      'view-source:https://example.com/',
      'ms-msdt:/id PCWDiagnostic',
      'search-ms:query=x',
      'ws://example.com/',
      'not a url',
      '',
    ]) {
      expect(browser(url), url).toBe('block');
      expect(page(url), url).toBe('block');
    }
  });

  it('blocks an address longer than Chromium accepts', () => {
    expect(browser(`https://example.com/${'a'.repeat(2 * 1024 * 1024)}`)).toBe('block');
  });
});
