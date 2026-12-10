import { describe, expect, it } from 'vitest';
import { browserUserAgent } from '../sessions/user-agent';
import { BROWSER_HOP, inMemory, languageHop } from './hop-identity';

const ELECTRON =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) oriel/0.0.0 Chrome/156.0.0.0 Electron/45.6.1 Safari/537.36';
const OTHERS = /Mozilla|AppleWebKit|Chrome|Safari|Gecko|Firefox|Electron|\(/;

describe('the download identities', () => {
  it('fetch models and readers as Chrome names itself, as the tabs do', () => {
    expect(BROWSER_HOP.partition).toBe('oriel-ai-download');
    expect(BROWSER_HOP.userAgent(ELECTRON)).toBe(browserUserAgent(ELECTRON));
    expect(BROWSER_HOP.userAgent(ELECTRON)).not.toMatch(/Oriel|Electron/i);
  });

  it('fetch language files under Oriel’s own name and version, and no other browser’s token', () => {
    const hop = languageHop('0.0.0');
    expect(hop.partition).toBe('oriel-language-download');
    expect(hop.userAgent(ELECTRON)).toBe('Oriel/0.0.0');
    expect(hop.userAgent('')).toBe('Oriel/0.0.0');
    expect(languageHop('1.4.2').userAgent(ELECTRON)).toBe('Oriel/1.4.2');
    for (const version of ['0.0.0', '2.0.0-beta.3', 'not a version', '1.0.0 Chrome/156']) {
      const name = languageHop(version).userAgent(ELECTRON);
      expect(name, version).toMatch(/^Oriel\/\S+$/);
      expect(name, version).not.toMatch(OTHERS);
    }
  });

  it('are two sessions apart: neither partition is the other’s, nor the tabs’', () => {
    const language = languageHop('0.0.0');
    expect(language.partition).not.toBe(BROWSER_HOP.partition);
    for (const hop of [BROWSER_HOP, language]) {
      expect(hop.partition).not.toBe('');
      expect(hop.partition).not.toMatch(/^persist:/);
      expect(['oriel-engines', 'oriel-reader', 'oriel-ui', 'persist:oriel-browsing']).not.toContain(
        hop.partition,
      );
    }
  });

  it('are kept in memory alone: neither is a partition Electron keeps on the disk', () => {
    expect(inMemory(BROWSER_HOP.partition)).toBe(true);
    expect(inMemory(languageHop('0.0.0').partition)).toBe(true);
    expect(inMemory('persist:oriel-language-download')).toBe(false);
    expect(inMemory('')).toBe(false);
  });
});
