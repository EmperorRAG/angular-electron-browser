import { describe, expect, it } from 'vitest';
import { orielUserAgent } from './user-agent';

/** What a name of Oriel's alone looks like: one product token, and nothing after it. */
const OWN_NAME = /^Oriel\/\S+$/;
/** Tokens of other browsers and engines, and of what Oriel is built with. */
const OTHERS =
  /Mozilla|AppleWebKit|Chrome|Chromium|Safari|Gecko|Firefox|Electron|Edg|OPR|Node|\(|\)/i;

describe('orielUserAgent', () => {
  it('is Oriel’s name and version, and nothing else', () => {
    expect(orielUserAgent('0.0.0')).toBe('Oriel/0.0.0');
    expect(orielUserAgent('1.2.3')).toBe('Oriel/1.2.3');
    expect(orielUserAgent('10.20.30-beta.1')).toBe('Oriel/10.20.30-beta.1');
    expect(orielUserAgent('1.0.0-alpha')).toBe('Oriel/1.0.0-alpha');
    expect(orielUserAgent('1.0.0-rc.2')).toBe('Oriel/1.0.0-rc.2');
    expect(orielUserAgent('1.0.0-3.1')).toBe('Oriel/1.0.0-3.1');
    expect(orielUserAgent(' 4.5.6 ')).toBe('Oriel/4.5.6');
  });

  it('says nothing of who built it or where: build metadata is dropped', () => {
    expect(orielUserAgent('1.2.3+mjb.laptop')).toBe('Oriel/1.2.3');
    expect(orielUserAgent('1.2.3-rc.1+sha.0123abcd')).toBe('Oriel/1.2.3-rc.1');
  });

  it('drops a pre-release of other words, which could say who built it, where, or name another browser', () => {
    for (const [text, name] of [
      ['1.2.3-mjb.laptop', 'Oriel/1.2.3'],
      ['1.2.3-Chrome', 'Oriel/1.2.3'],
      ['1.2.3-beta.mjb', 'Oriel/1.2.3'],
      ['1.2.3-Beta.1', 'Oriel/1.2.3'],
      ['1.2.3-alpha-1', 'Oriel/1.2.3'],
      ['1.2.3-01', 'Oriel/1.2.3'],
      ['1.2.3-rc.01', 'Oriel/1.2.3'],
      ['1.2.3-x.7.z.92', 'Oriel/1.2.3'],
      ['1.2.3-Electron+build', 'Oriel/1.2.3'],
    ]) {
      expect(orielUserAgent(text), text).toBe(name);
    }
  });

  it('is Oriel/0.0.0 for a text that is no version, or is too long', () => {
    for (const text of [
      '',
      ' ',
      '1',
      '1.2',
      '1.2.3.4',
      'v1.2.3',
      '01.2.3',
      '1.2.3-',
      '1.2.3-a..b',
      '1.2.3 Chrome/156.0.0.0',
      '1.2.3\r\nX-Header: 1',
      '1.2.3-beta (Macintosh)',
      '1.2.3/Electron',
      '1234567890.0.0',
      `1.2.3-${'a'.repeat(40)}`,
      'Mozilla/5.0',
    ]) {
      expect(orielUserAgent(text), JSON.stringify(text)).toBe('Oriel/0.0.0');
    }
  });

  it('never names another browser, an engine or what Oriel is built with, whatever it is given', () => {
    for (const text of [
      '0.0.0',
      '1.2.3',
      '1.2.3-Chrome',
      '1.2.3-Safari.1',
      '1.2.3-Firefox',
      '1.2.3-Electron',
      '1.2.3-gecko',
      'Chrome/156',
      'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/156.0.0.0 Electron/45.6.1 Safari/537.36',
      '1.0.0 Firefox/140.0',
    ]) {
      const name = orielUserAgent(text);
      expect(name, text).toMatch(OWN_NAME);
      expect(name.slice('Oriel/'.length), text).not.toMatch(OTHERS);
    }
  });
});
