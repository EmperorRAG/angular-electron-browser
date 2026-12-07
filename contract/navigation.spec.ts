import { describe, expect, it } from 'vitest';
import { INVOKE_GUARDS, MAX_URL_LENGTH } from './guards';
import { isInternalUrl } from './internal-pages';
import {
  DEFAULT_SEARCH_TEMPLATE,
  isSearchTemplate,
  resolveNavigation,
  schemeOf,
  searchText,
  searchUrl,
  securityOf,
} from './navigation';

const TEMPLATE = 'https://search.example/?q=%s';
const SEARCH = 'https://search.example/?q=';

const url = (text: string) => resolveNavigation(text, TEMPLATE);
/** What a search for `words` resolves to. No case here has an apostrophe, the one character the parser escapes. */
const searchFor = (words: string) => ({ kind: 'search', url: SEARCH + encodeURIComponent(words) });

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

describe('resolveNavigation: addresses written in full', () => {
  it.each([
    // The scheme and the host are the same in any case; the path is not.
    ['HTTP://Example.com', 'http://example.com/'],
    ['HTTPS://EXAMPLE.COM/Path?Q=1#Top', 'https://example.com/Path?Q=1#Top'],
    ['hTtPs://example.com', 'https://example.com/'],
    ['FILE:///tmp/a', 'file:///tmp/a'],
    ['ABOUT:BLANK', 'about:blank'],
    // What the parser accepts loads as the parser reads it.
    ['https://example.com:443/', 'https://example.com/'],
    ['http://example.com:8080', 'http://example.com:8080/'],
    ['https://example.com./', 'https://example.com./'],
    ['https://bücher.example/straße', 'https://xn--bcher-kva.example/stra%C3%9Fe'],
    ['https://example.com/%zz', 'https://example.com/%zz'],
    ['http://[2001:DB8::1]:8080/x', 'http://[2001:db8::1]:8080/x'],
    ['http://0x7f000001/', 'http://127.0.0.1/'],
    // A sign-in written into a full address is kept: it is what the person typed.
    ['https://user:pass@example.com/path', 'https://user:pass@example.com/path'],
    ['Http://user@example.com', 'http://user@example.com/'],
  ])('%s loads %s', (typed, expected) => {
    expect(url(typed)).toEqual({ kind: 'url', url: expected });
  });

  it.each([
    ['https://'],
    ['http:///'],
    ['http://exa mple.com'],
    ['https://example.com/a b'],
    ['http://example.com:99999/'],
    ['http://[::1'],
    ['http://256.256.256.256/'],
    // A web address needs its two slashes: without them the text could be anything.
    ['http:example.com'],
    ['https:/example.com'],
    ['https:\\\\example.com\\path'],
    ['//example.com/path'],
    ['about:config'],
    ['about:blank#x'],
    ['about:srcdoc'],
  ])('%s is searched for', (typed) => {
    expect(url(typed)).toEqual(searchFor(typed));
  });
});

describe('resolveNavigation: file addresses', () => {
  it.each([
    ['file:///tmp/notes.html', 'file:///tmp/notes.html'],
    ['file:///Users/me/My%20Documents/a.html', 'file:///Users/me/My%20Documents/a.html'],
    ['file:///C:/Users/me/a.txt', 'file:///C:/Users/me/a.txt'],
    ['file:///C:\\Users\\me\\a.txt', 'file:///C:/Users/me/a.txt'],
    ['file://localhost/tmp/a', 'file:///tmp/a'],
    ['file://server/share/a.txt', 'file://server/share/a.txt'],
    // RFC 8089's short form, which Java prints.
    ['file:/tmp/a', 'file:///tmp/a'],
    ['file:///', 'file:///'],
  ])('%s loads %s', (typed, expected) => {
    expect(url(typed)).toEqual({ kind: 'url', url: expected });
  });

  it.each([
    ['file:tmp/a'],
    ['file:'],
    ['/tmp/notes.html'],
    ['~/notes.html'],
    ['C:\\Users\\me\\a.txt'],
    ['C:/Users/me/a.txt'],
    ['\\\\server\\share'],
    ['file:///Users/me/My Documents/a.html'],
  ])('%s is searched for', (typed) => {
    expect(url(typed)).toEqual(searchFor(typed));
  });
});

describe('resolveNavigation: Oriel addresses', () => {
  it.each([
    ['oriel://newtab', 'oriel://newtab/'],
    ['oriel://history/', 'oriel://history/'],
    ['ORIEL://Settings/Privacy', 'oriel://settings/Privacy'],
    // A page takes a path and nothing else.
    ['oriel://settings/privacy?x=1#y', 'oriel://settings/privacy'],
    ['oriel://settings/../chrome/', 'oriel://settings/chrome/'],
  ])('%s loads %s', (typed, expected) => {
    expect(url(typed)).toEqual({ kind: 'url', url: expected });
    expect(isInternalUrl(expected)).toBe(true);
  });

  it.each([
    ['oriel://chrome/'],
    ['oriel://chrome'],
    ['ORIEL://CHROME/'],
    ['oriel://chrome/index.html'],
    ['oriel://nothing'],
    ['oriel://settingsx/'],
    ['oriel://'],
    ['oriel:///settings'],
    ['oriel:settings'],
    ['oriel:/settings'],
    // The host must be a page's name and nothing more.
    ['oriel://user@settings/'],
    ['oriel://chrome@settings/'],
    ['oriel://settings:80/'],
    ['oriel://%73ettings/'],
  ])('%s is searched for', (typed) => {
    expect(url(typed)).toEqual(searchFor(typed));
  });
});

describe('resolveNavigation: hosts typed without a scheme', () => {
  it.each([
    // Dotted hosts load over https.
    ['www.example.com', 'https://www.example.com/'],
    ['Example.COM/Path', 'https://example.com/Path'],
    ['example.com?q=1', 'https://example.com/?q=1'],
    ['example.com#top', 'https://example.com/#top'],
    ['example.com/@user', 'https://example.com/@user'],
    ['_dmarc.example.com', 'https://_dmarc.example.com/'],
    ['example.co', 'https://example.co/'],
    ['1.2.3.4.com', 'https://1.2.3.4.com/'],
    // A trailing dot is the DNS root: the same host, fully qualified.
    ['example.com.', 'https://example.com./'],
    ['example.com./path', 'https://example.com./path'],
    ['localhost.', 'http://localhost./'],
    ['127.0.0.1.', 'http://127.0.0.1/'],
    // Internationalised hosts, in the form the address really takes.
    ['bücher.example', 'https://xn--bcher-kva.example/'],
    ['BÜCHER.example/Bücher', 'https://xn--bcher-kva.example/B%C3%BCcher'],
    ['例え.jp', 'https://xn--r8jz45g.jp/'],
    ['пример.рф', 'https://xn--e1afmkfd.xn--p1ai/'],
    ['example.テスト', 'https://example.xn--zckzah/'],
    ['xn--bcher-kva.example', 'https://xn--bcher-kva.example/'],
    ['ｅｘａｍｐｌｅ．ｃｏｍ', 'https://example.com/'],
    ['example.com\u200b', 'https://example.com/'],
    // Ports.
    ['example.com:8443', 'https://example.com:8443/'],
    ['example.com:443/x', 'https://example.com/x'],
    ['localhost:3000/path', 'http://localhost:3000/path'],
    ['LocalHost:3000', 'http://localhost:3000/'],
    ['app.localhost:4200', 'http://app.localhost:4200/'],
    ['[::1]:8080', 'http://[::1]:8080/'],
    ['[::1]', 'http://[::1]/'],
    ['[2001:db8::1]:443/x', 'http://[2001:db8::1]:443/x'],
    ['1.2.3.4:80/x', 'http://1.2.3.4/x'],
    ['192.168.1.1:8080', 'http://192.168.1.1:8080/'],
    ['intranet:65535', 'http://intranet:65535/'],
    // One word is a host only with a port or a path.
    ['intranet/', 'http://intranet/'],
    ['printer/status', 'http://printer/status'],
    ['my-pc/share?x=1', 'http://my-pc/share?x=1'],
    ['wiki:8080?x=1', 'http://wiki:8080/?x=1'],
    ['intranet./', 'http://intranet./'],
    // Numbers that are addresses.
    ['192.168.1.1', 'http://192.168.1.1/'],
    ['192.168.1.1/admin', 'http://192.168.1.1/admin'],
    ['0.0.0.0', 'http://0.0.0.0/'],
    ['255.255.255.255', 'http://255.255.255.255/'],
    ['１９２.１６８.１.１', 'http://192.168.1.1/'],
  ])('%s loads %s', (typed, expected) => {
    expect(url(typed)).toEqual({ kind: 'url', url: expected });
  });

  it.each([
    // One word with nothing after it, or with only a question mark or a hash.
    ['intranet'],
    ['example.'],
    ['why?'],
    ['c#'],
    ['intranet?x=1'],
    ['intranet#top'],
    // Not shaped like a host.
    ['.example'],
    ['example..com'],
    ['-example.com'],
    ['example-.com'],
    ['example.c'],
    ['example.123'],
    ['e.g.'],
    ['xn--a.com'],
    [`${'a'.repeat(64)}.com`],
    ['exa$mple.com'],
    ['ex%41mple.com'],
    ['example.com%2Fpath'],
    ['example.com\\path'],
    ['1+1/2'],
    ['a=b/c'],
    ['(a)/b'],
    ['C++'],
    ['50%'],
    ['#top'],
    ['/'],
    ['.'],
    ['..'],
    [':80'],
    // Ports the web does not have.
    ['example.com:99999'],
    ['localhost:65536'],
    ['example.com:'],
    ['example.com:port'],
    ['[::1]:'],
    // Addresses that are not written as one.
    ['::1'],
    ['fe80::1'],
    ['[::1'],
    ['[::g]'],
    ['[1.2.3.4]'],
  ])('%s is searched for', (typed) => {
    expect(url(typed)).toEqual(searchFor(typed));
  });

  it.each([
    ['3.14'],
    ['1.2.3'],
    ['10'],
    ['0'],
    ['10/2'],
    ['3.14/2'],
    ['2024/12/07'],
    ['127.1'],
    ['2130706433'],
    ['0x7f.1'],
    ['256.1.1.1'],
    ['1.2.3.4.5'],
    ['1.2.3.4a'],
    ['1e3'],
    ['-1.5'],
    // The parser reads a leading zero as octal: "010" is 8. Text that would load another address is searched for.
    ['192.168.010.010'],
    ['192.168.001.001'],
    ['0300.0250.01.01'],
  ])('the number %s is searched for', (typed) => {
    expect(url(typed)).toEqual(searchFor(typed));
  });

  it('goes to the host that was typed, whatever follows it', () => {
    for (const [typed, host] of [
      ['example.com/@evil.example', 'example.com'],
      ['example.com/\\evil.example', 'example.com'],
      ['example.com?@evil.example', 'example.com'],
      ['example.com#@evil.example', 'example.com'],
      ['example.com//evil.example', 'example.com'],
      ['example.com/http://evil.example/', 'example.com'],
      ['example.com:8443/@evil.example:80/', 'example.com'],
      ['localhost/https://evil.example', 'localhost'],
    ] as const) {
      const result = url(typed);
      expect(result?.kind, typed).toBe('url');
      expect(new URL(result?.url ?? '').hostname, typed).toBe(host);
      expect(new URL(result?.url ?? '').username, typed).toBe('');
    }
  });
});

describe('resolveNavigation: sign-in forms without a scheme', () => {
  // "name@host" is an e-mail address far more often than a sign-in, and a sign-in is never guessed.
  it.each([
    ['user:pass@example.com'],
    ['user:pass@example.com/path'],
    ['user:pass@localhost:8080'],
    ['user@example.com'],
    ['someone@example.com'],
    ['example.com:80@evil.example'],
    ['example.com@evil.example'],
    ['example.com\\@evil.example'],
    ['git@github.com:user/repo.git'],
    ['@example.com'],
    ['a@'],
  ])('%s is searched for', (typed) => {
    expect(url(typed)).toEqual(searchFor(typed));
  });
});

describe('resolveNavigation: text that must never become a navigation', () => {
  it.each([
    ['javascript:alert(1)'],
    ['JavaScript:alert(1)'],
    ['JAVASCRIPT:alert(document.cookie)'],
    ['javascript://example.com/%0aalert(1)'],
    ['javascript:void(0)'],
    // The shape of a host and a port.
    ['javascript:1'],
    ['javascript:0/alert(1)'],
    ['JavaScript:8080'],
    ['data:1'],
    ['vbscript:1'],
    ['view-source:80'],
    ['about:1'],
    ['chrome:80/settings'],
    ['blob:1'],
    ['tel:12345'],
    ['sms:12345'],
    ['mailto:1'],
    ['file:8080'],
    ['oriel:80'],
    ['http:80'],
    ['https:443'],
    ['data:text/html,<script>alert(1)</script>'],
    ['data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg=='],
    ['DATA:text/html,hi'],
    ['vbscript:msgbox(1)'],
    ['VBScript:'],
    ['chrome://settings'],
    ['chrome://settings/'],
    ['chrome-extension://abcdefghijklmnop/page.html'],
    ['devtools://devtools/bundled/inspector.html'],
    ['view-source:https://example.com'],
    ['view-source:example.com'],
    ['blob:https://example.com/5b0a4a0e'],
    ['filesystem:https://example.com/temporary/x'],
    ['ftp://example.com/'],
    ['ws://example.com/'],
    ['wss://example.com/'],
    ['mailto:someone@example.com'],
    ['tel:+123'],
    ['intent://scan/#Intent;scheme=zxing;end'],
    ['ms-settings:privacy'],
    ['oriel://chrome/'],
    ['oriel://chrome/index.html'],
  ])('%s is searched for as text', (typed) => {
    const result = url(typed);
    expect(result).toEqual(searchFor(typed));
    expect(schemeOf(result?.url ?? '')).toBe('https');
  });

  it('searches for text a parser would repair into one of them', () => {
    // A URL parser drops tabs and line breaks, and the spaces and control characters at the ends.
    for (const typed of ['java\tscript:alert(1)', 'java\nscript:alert(1)', '\u0001javascript:x']) {
      expect(url(typed)?.kind, JSON.stringify(typed)).toBe('search');
    }
    expect(url(' javascript:alert(1) ')).toEqual(searchFor('javascript:alert(1)'));
  });
});

describe('resolveNavigation: searches', () => {
  it.each([
    ['?', '?'],
    ['??', '?'],
    ['? ', '?'],
    ['?example.com', 'example.com'],
    ['? example.com', 'example.com'],
    ['  ?  tide times  ', 'tide times'],
    ['?https://example.com/', 'https://example.com/'],
    ['?localhost:3000', 'localhost:3000'],
    ['?oriel://settings', 'oriel://settings'],
    ['?about:blank', 'about:blank'],
  ])('a leading ? always searches: %s', (typed, words) => {
    expect(url(typed)).toEqual(searchFor(words));
  });

  it.each([
    ['hello world'],
    ['example.com and more'],
    ['foo bar.com'],
    ['example.com /path'],
    ['example.com\tpath'],
    ['example.com\u00a0path'],
    ['example.com\u3000path'],
    ['https://example.com is down'],
    ['localhost 3000'],
    ['what is 192.168.1.1'],
  ])('text with spaces is searched for: %s', (typed) => {
    expect(url(typed)).toEqual(searchFor(typed));
  });

  it.each([
    ['  example.com  ', 'https://example.com/'],
    ['\texample.com\n', 'https://example.com/'],
    ['\u00a0example.com\u00a0', 'https://example.com/'],
    ['\ufeffhttps://example.com/', 'https://example.com/'],
    ['\r\n localhost:3000 \r\n', 'http://localhost:3000/'],
    ['\u3000oriel://settings\u3000', 'oriel://settings/'],
  ])('ignores the space around an address', (typed, expected) => {
    expect(url(typed)).toEqual({ kind: 'url', url: expected });
  });

  it('ignores the space around a search', () => {
    expect(url('  tide times \n')).toEqual(searchFor('tide times'));
    expect(url('\u00a0angular\u00a0')).toEqual(searchFor('angular'));
  });

  it('uses the default engine when no template is given', () => {
    expect(resolveNavigation('tide times')).toEqual({
      kind: 'search',
      url: 'https://duckduckgo.com/?q=tide%20times',
    });
  });
});

describe('resolveNavigation: very long input', () => {
  const tail = (length: number) => 'a'.repeat(length);

  it('loads an address of exactly the longest length', () => {
    const typed = `https://example.com/${tail(MAX_URL_LENGTH - 20)}`;
    expect(typed.length).toBe(MAX_URL_LENGTH);
    expect(url(typed)).toEqual({ kind: 'url', url: typed });
  });

  it.each([
    ['a full address', `https://example.com/${tail(MAX_URL_LENGTH)}`],
    ['a host and a path', `example.com/${tail(MAX_URL_LENGTH)}`],
    ['a file address', `file:///${tail(MAX_URL_LENGTH)}`],
    ['an Oriel address', `oriel://settings/${tail(MAX_URL_LENGTH)}`],
    ['one word', tail(MAX_URL_LENGTH + 1)],
    ['words', `${'tide times '.repeat(MAX_URL_LENGTH / 8)}`],
    // Short enough as typed, too long once the parser has escaped it.
    ['text that grows when escaped', `https://example.com/${'é'.repeat(MAX_URL_LENGTH / 4)}`],
    ['a host that grows when escaped', `example.com/${'é'.repeat(MAX_URL_LENGTH / 4)}`],
  ])('never makes an address of %s that is too long', (_name, typed) => {
    const result = url(typed);
    expect(result?.kind).toBe('search');
    expect(result?.url.startsWith(SEARCH)).toBe(true);
    expect(result?.url.length).toBeLessThanOrEqual(MAX_URL_LENGTH);
    expect(INVOKE_GUARDS['nav:go']({ id: 'tab-1', url: result?.url })).toBe(true);
  });

  it('cuts a search that is too long between characters, never inside an escape', () => {
    for (const words of ['a', 'é', '語', '😀', "'", '%', 'a é 😀 ']) {
      const result = searchUrl(words.repeat(MAX_URL_LENGTH), TEMPLATE);
      expect(result.length).toBeLessThanOrEqual(MAX_URL_LENGTH);
      const sent = decodeURIComponent(result.slice(SEARCH.length));
      expect(sent.length).toBeGreaterThan(0);
      expect(words.repeat(MAX_URL_LENGTH).startsWith(sent.replace(/\ufffd$/, ''))).toBe(true);
    }
  });
});

describe('resolveNavigation: every result', () => {
  const TYPED = [
    'example.com',
    'Example.COM/Path?x=1#y',
    'https://user:pass@example.com/path',
    'https://example.com/a%20b?c=d e',
    'пример.рф/путь',
    'example.com.',
    'localhost:3000/path',
    '[::1]:8080',
    '192.168.1.1',
    'printer/status',
    'file:/tmp/a',
    'file:///C:\\Users\\me\\a.txt',
    'ORIEL://Settings/Privacy',
    'about:blank',
    'tide times',
    '?example.com',
    'javascript:alert(1)',
    'user:pass@example.com',
    '3.14',
    "it's a 100% match & more",
    'naïve café 日本語 😀',
    'half a pair \ud83d',
    '\udc00',
    'nul \u0000 and bell \u0007',
    '\u202egnp.exe',
    '%',
    '%s',
    '%zz',
    '$& $1 $$ $`',
    '<script>alert(1)</script>',
    '"quoted" \\back\\slashes',
  ];

  it.each(TYPED)('can be sent to the main process: %j', (typed) => {
    const result = url(typed);
    expect(result).not.toBeNull();
    expect(INVOKE_GUARDS['nav:go']({ id: 'tab-1', url: result?.url })).toBe(true);
    expect(URL.canParse(result?.url ?? '')).toBe(true);
  });

  it.each(TYPED)('has a scheme a tab may load: %j', (typed) => {
    const result = url(typed);
    const scheme = schemeOf(result?.url ?? '');
    if (result?.kind === 'search') {
      expect(result.url.startsWith(SEARCH)).toBe(true);
    } else {
      expect(['http', 'https', 'file', 'oriel', 'about']).toContain(scheme);
      expect(scheme !== 'oriel' || isInternalUrl(result?.url ?? '')).toBe(true);
    }
  });

  it.each(TYPED)('resolves to itself when it is typed again: %j', (typed) => {
    // The omnibox sends a chosen suggestion's address back through here.
    const result = url(typed);
    expect(url(result?.url ?? '')).toEqual({ kind: 'url', url: result?.url });
  });
});

describe('searchText', () => {
  it.each([
    ['tide times', 'tide times'],
    ['  tide times  ', 'tide times'],
    ['?tide', 'tide'],
    [' ?  tide times ', 'tide times'],
    ['?', '?'],
    ['??', '?'],
    ['what?', 'what?'],
    ['', ''],
  ])('%j asks for %j', (typed, words) => {
    expect(searchText(typed)).toBe(words);
  });
});

describe('searchUrl', () => {
  it('encodes the words into the template', () => {
    expect(searchUrl('a&b c', 'https://s.example/?q=%s&x=1')).toBe(
      'https://s.example/?q=a%26b%20c&x=1',
    );
  });

  it.each([
    ['100% sure', '100%25%20sure'],
    ['%s', '%25s'],
    ['%41', '%2541'],
    ['a&b=c', 'a%26b%3Dc'],
    ['a+b', 'a%2Bb'],
    ['a#b', 'a%23b'],
    ['a/b?c', 'a%2Fb%3Fc'],
    ['naïve café', 'na%C3%AFve%20caf%C3%A9'],
    ['日本語', '%E6%97%A5%E6%9C%AC%E8%AA%9E'],
    ['😀', '%F0%9F%98%80'],
    ["it's", 'it%27s'],
    ['<b>"x"</b>', '%3Cb%3E%22x%22%3C%2Fb%3E'],
    ['a\nb\tc', 'a%0Ab%09c'],
    ['-_.!~*()', '-_.!~*()'],
    ['', ''],
  ])('encodes %j as %s', (words, encoded) => {
    expect(searchUrl(words, TEMPLATE)).toBe(SEARCH + encoded);
  });

  it('puts the words in as text, not as a replacement pattern', () => {
    expect(searchUrl('$& $1 $$ $`', TEMPLATE)).toBe(`${SEARCH}%24%26%20%241%20%24%24%20%24%60`);
  });

  it('replaces half a surrogate pair instead of failing', () => {
    expect(searchUrl('a\ud83d', TEMPLATE)).toBe(`${SEARCH}a%EF%BF%BD`);
    expect(searchUrl('\udc00b', TEMPLATE)).toBe(`${SEARCH}%EF%BF%BDb`);
    expect(searchUrl('\ud83d\ude00', TEMPLATE)).toBe(`${SEARCH}%F0%9F%98%80`);
  });

  it('fills every %s, wherever the template has one', () => {
    expect(searchUrl('a b', 'https://s.example/%s?q=%s#%s')).toBe(
      'https://s.example/a%20b?q=a%20b#a%20b',
    );
    expect(searchUrl('a/b', 'https://s.example/search/%s')).toBe('https://s.example/search/a%2Fb');
  });

  it('gives the address in the form the parser gives it', () => {
    expect(searchUrl('x', 'HTTPS://S.Example?q=%s')).toBe('https://s.example/?q=x');
    expect(searchUrl('x', 'https://s.example/a b?q=%s')).toBe('https://s.example/a%20b?q=x');
  });

  it.each([
    ['no %s', 'https://s.example/search'],
    ['%s only in the host', 'https://%s.example/'],
    ['an empty template', ''],
    ['a scheme that runs code', 'javascript:%s'],
    ['a data address', 'data:text/html,%s'],
    ['a file', 'file:///tmp/search.html?q=%s'],
    ['an Oriel page', 'oriel://settings/?q=%s'],
    ['a web address without its slashes', 'https:s.example/?q=%s'],
    ['a sign-in', 'https://user:pass@s.example/?q=%s'],
    ['a %s in the sign-in', 'https://%s@s.example/?q=%s'],
    ['a template that is too long', `https://s.example/${'a'.repeat(2048)}?q=%s`],
  ])('uses the default engine for a template with %s', (_name, template) => {
    expect(isSearchTemplate(template)).toBe(false);
    expect(searchUrl('tide times', template)).toBe('https://duckduckgo.com/?q=tide%20times');
    expect(resolveNavigation('tide times', template)).toEqual({
      kind: 'search',
      url: 'https://duckduckgo.com/?q=tide%20times',
    });
  });
});

describe('isSearchTemplate', () => {
  it.each([
    [DEFAULT_SEARCH_TEMPLATE],
    ['https://search.example/?q=%s'],
    ['http://localhost:8080/search?q=%s&safe=1'],
    ['https://s.example/search/%s'],
    ['https://s.example/#q=%s'],
    ['HTTPS://S.Example/?q=%s'],
  ])('accepts %s', (template) => {
    expect(isSearchTemplate(template)).toBe(true);
  });
});

describe('schemeOf', () => {
  it.each([
    ['https://example.com/', 'https'],
    ['HTTPS://EXAMPLE.COM/', 'https'],
    ['JavaScript:alert(1)', 'javascript'],
    ['view-source:https://example.com', 'view-source'],
    ['oriel://settings/', 'oriel'],
    ['about:blank', 'about'],
    ['example.com', ''],
    ['//example.com', ''],
    [' https://example.com/', ''],
    ['', ''],
  ])('%j starts with %j', (address, scheme) => {
    expect(schemeOf(address)).toBe(scheme);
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
