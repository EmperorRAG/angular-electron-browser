import { NO_PICTURES, NO_TRANSLATION, type TabState } from '@oriel/contract';
import { choicesOf, siteFacts, siteOrigin } from './site-facts';

function tab(patch: Partial<TabState> = {}): TabState {
  return {
    id: 'tab-1',
    title: 'Tide times',
    url: 'https://tides.example/za/hout-bay',
    content: { kind: 'web' },
    pendingUrl: null,
    canGoBack: false,
    canGoForward: false,
    security: 'secure',
    zoomPercent: 100,
    find: null,
    blockedPopups: 0,
    translation: NO_TRANSLATION,
    pictures: NO_PICTURES,
    ...patch,
  };
}

describe('siteOrigin', () => {
  it('is the scheme and host of a web page, with a port that is not the usual one', () => {
    expect(siteOrigin('https://tides.example/za/hout-bay?x=1#top')).toBe('https://tides.example');
    expect(siteOrigin('http://radio.example/live')).toBe('http://radio.example');
    expect(siteOrigin('https://tides.example:8443/')).toBe('https://tides.example:8443');
    expect(siteOrigin('https://tides.example:443/')).toBe('https://tides.example');
  });

  it('keeps "www.", which is another site', () => {
    expect(siteOrigin('https://www.tides.example/')).toBe('https://www.tides.example');
  });

  it('is "file://" for every local file', () => {
    expect(siteOrigin('file:///Users/sam/notes.html')).toBe('file://');
    expect(siteOrigin('file:///C:/notes.html')).toBe('file://');
  });

  it('is the origin of the page that made a "blob:" address', () => {
    expect(siteOrigin('blob:https://tides.example/2f1c')).toBe('https://tides.example');
  });

  it('is nothing for a page with no site of its own', () => {
    expect(siteOrigin('oriel://newtab')).toBeNull();
    expect(siteOrigin('about:blank')).toBeNull();
    expect(siteOrigin('data:text/html,hello')).toBeNull();
    expect(siteOrigin('not an address')).toBeNull();
    expect(siteOrigin('')).toBeNull();
  });
});

describe('siteFacts', () => {
  it('names a secure site by its host and says what a secure connection means', () => {
    const facts = siteFacts(tab());
    expect(facts.name).toBe('tides.example');
    expect(facts.subject).toBe('tides.example');
    expect(facts.origin).toBe('https://tides.example');
    expect(facts.connection).toEqual({
      icon: 'ori:lock',
      label: 'Connection is secure',
      meaning: 'What you send to this site is private.',
      warning: false,
    });
    expect(facts.noPermissions).toBe('This site has no saved permissions');
  });

  it('names a site as a permission prompt does: the host as stored, with a port that is not the usual one', () => {
    const www = siteFacts(tab({ url: 'https://www.tides.example/za/hout-bay' }));
    expect(www.name).toBe('www.tides.example');
    expect(www.origin).toBe('https://www.tides.example');
    expect(siteFacts(tab({ url: 'https://tides.example:8443/' })).name).toBe('tides.example:8443');
    expect(siteFacts(tab({ url: 'https://bücher.example/' })).name).toBe('xn--bcher-kva.example');
  });

  it('warns in words on a connection that is not secure', () => {
    const facts = siteFacts(tab({ url: 'http://radio.example/live', security: 'insecure' }));
    expect(facts.name).toBe('radio.example');
    expect(facts.origin).toBe('http://radio.example');
    expect(facts.connection.label).toBe('Connection is not secure');
    expect(facts.connection.meaning).toContain('Do not enter passwords or card numbers here.');
    expect(facts.connection.icon).toBe('ori:warning');
    expect(facts.connection.warning).toBe(true);
  });

  it('calls a local file "This file", and says that it is asked each time, and why', () => {
    const facts = siteFacts(tab({ url: 'file:///Users/sam/notes.html', security: 'local' }));
    expect(facts.name).toBe('This file');
    expect(facts.origin).toBe('file://');
    expect(facts.subject).toBe('local files');
    expect(facts.connection.label).toBe('Local file');
    expect(facts.connection.meaning).toBe(
      'Oriel opened this file from your computer, not from a website.',
    );
    expect(facts.connection.warning).toBe(false);
    expect(facts.noPermissions).toBe(
      'Oriel asks each time a file wants a permission. It keeps no answer for files: the answer would count for every file on this computer.',
    );
    expect(facts.clearing).toBe('This deletes what local files have saved on this computer.');
  });

  it('calls an Oriel page "Oriel", with no site of its own', () => {
    const facts = siteFacts(
      tab({
        url: 'oriel://newtab/',
        content: { kind: 'internal', page: 'newtab', path: '/' },
        security: 'internal',
      }),
    );
    expect(facts.name).toBe('Oriel');
    expect(facts.origin).toBeNull();
    expect(facts.connection.label).toBe('Oriel page');
    expect(facts.connection.meaning).toBe(
      'This page is part of Oriel. It was not loaded from the web.',
    );
  });

  it('says there is no connection when the page did not load, whatever its address starts with', () => {
    const facts = siteFacts(
      tab({
        content: {
          kind: 'error',
          code: -105,
          description: 'ERR_NAME_NOT_RESOLVED',
          failedUrl: 'https://tides.example/za/hout-bay',
        },
      }),
    );
    expect(facts.name).toBe('tides.example');
    expect(facts.origin).toBeNull();
    expect(facts.connection.label).toBe('Not connected');
    expect(facts.connection.warning).toBe(false);
  });

  it('warns when the site could not prove who it is', () => {
    const facts = siteFacts(
      tab({
        url: 'https://expired.example/',
        content: {
          kind: 'certificate',
          error: 'ERR_CERT_DATE_INVALID',
          host: 'expired.example',
          failedUrl: 'https://expired.example/',
          passable: true,
        },
      }),
    );
    expect(facts.name).toBe('expired.example');
    expect(facts.origin).toBeNull();
    expect(facts.connection.label).toBe('Connection is not secure');
    expect(facts.connection.meaning).toBe(
      'Oriel could not confirm that this is really expired.example, so it did not load the page.',
    );
    expect(facts.connection.warning).toBe(true);
  });

  it('follows the address for a page that crashed: the site is still the site', () => {
    const facts = siteFacts(tab({ content: { kind: 'crashed', reason: 'crashed' } }));
    expect(facts.name).toBe('tides.example');
    expect(facts.origin).toBe('https://tides.example');
  });

  it('is an Oriel page when there is no tab', () => {
    const facts = siteFacts(undefined);
    expect(facts.name).toBe('Oriel');
    expect(facts.origin).toBeNull();
  });

  it('says what clearing does for a site by its name', () => {
    expect(siteFacts(tab()).clearing).toBe(
      'This signs you out of tides.example and deletes what it has saved on this computer.',
    );
  });

  describe('key', () => {
    const key = (patch: Partial<TabState> = {}): string => siteFacts(tab(patch)).key;

    it('stays the same for another page of the same site', () => {
      expect(key({ url: 'https://tides.example/za/kommetjie', title: 'Kommetjie' })).toBe(key());
    });

    it('changes with the tab, the site, the connection and what the page area shows', () => {
      const keys = [
        key(),
        key({ id: 'tab-2' }),
        key({ url: 'https://weather.example/' }),
        key({ url: 'http://tides.example/', security: 'insecure' }),
        key({ url: 'https://tides.example:8443/' }),
        key({ content: { kind: 'crashed', reason: 'crashed' } }),
        key({
          content: {
            kind: 'error',
            code: -105,
            description: '',
            failedUrl: 'https://tides.example/',
          },
        }),
      ];
      expect(new Set(keys).size).toBe(keys.length);
    });
  });
});

describe('choicesOf', () => {
  it('is the remembered answer of each permission, and "ask" where there is none', () => {
    expect(
      choicesOf({ location: 'allow', notifications: 'block', 'language-model': 'allow' }),
    ).toEqual({
      camera: 'ask',
      microphone: 'ask',
      location: 'allow',
      notifications: 'block',
      clipboard: 'ask',
      'language-model': 'allow',
    });
    expect(choicesOf({})).toEqual({
      camera: 'ask',
      microphone: 'ask',
      location: 'ask',
      notifications: 'ask',
      clipboard: 'ask',
      'language-model': 'ask',
    });
  });
});
