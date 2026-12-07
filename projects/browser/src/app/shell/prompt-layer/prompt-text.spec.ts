import { readable, serverName, siteName, spokenText } from './prompt-text';

/** Characters a page could send, written by their code points so that this file holds none of them. */
const char = (...codes: number[]): string => String.fromCodePoint(...codes);
const RIGHT_TO_LEFT_OVERRIDE = char(0x202e);
const ISOLATE = char(0x2066);
const END_OF_ISOLATE = char(0x2069);
const ZERO_WIDTH_JOINER = char(0x200d);

describe('readable', () => {
  it('puts text a page chose on one line', () => {
    expect(readable('  Staff\n\tarea \r\n second   floor ', 80)).toBe('Staff area second floor');
  });

  it('takes out control characters and the ones that turn the direction of text', () => {
    const spoofed = `safe${RIGHT_TO_LEFT_OVERRIDE}gpj.exe${char(0)}${ISOLATE}x${END_OF_ISOLATE}${char(0x9f)}`;
    expect(readable(spoofed, 80)).toBe('safe gpj.exe x');
  });

  it('leaves the joiners that some scripts and emoji are written with', () => {
    const family = `${char(0x1f469)}${ZERO_WIDTH_JOINER}${char(0x1f467)}`;
    expect(readable(family, 80)).toBe(family);
  });

  it('cuts to the length asked for, with an ellipsis, and never inside a character', () => {
    expect(readable('mailto:crew@radio.example', 12)).toBe('mailto:crew…');
    expect(readable('mailto:crew@radio.example', 25)).toBe('mailto:crew@radio.example');
    // Each flag is two code units; a cut by code unit would leave half of one.
    const flags = char(0x1f3f4).repeat(4);
    expect(readable(flags, 3)).toBe(`${char(0x1f3f4).repeat(2)}…`);
  });

  it('leaves no space before the ellipsis', () => {
    expect(readable('Harbour office network', 9)).toBe('Harbour…');
  });
});

describe('serverName', () => {
  it('drops the port every server of its kind uses, and www', () => {
    expect(serverName('staff.radio.example:443')).toBe('staff.radio.example');
    expect(serverName('www.radio.example:80')).toBe('radio.example');
  });

  it('keeps a port that says something', () => {
    expect(serverName('localhost:8080')).toBe('localhost:8080');
    expect(serverName('proxy.example:3128')).toBe('proxy.example:3128');
  });

  it('gives back what it cannot read as an address', () => {
    expect(serverName('not a host')).toBe('not a host');
  });
});

describe('siteName', () => {
  it('names a website by its host', () => {
    expect(siteName('https://mail.example')).toBe('mail.example');
    expect(siteName('http://www.radio.example:8080')).toBe('radio.example:8080');
  });

  it('has no name for what is not a website', () => {
    expect(siteName('file://')).toBe('');
    expect(siteName('null')).toBe('');
    expect(siteName('')).toBe('');
  });
});

describe('spokenText', () => {
  function question(html: string): HTMLElement {
    const host = document.createElement('div');
    host.innerHTML = html;
    document.body.append(host);
    return host.firstElementChild as HTMLElement;
  }
  afterEach(() => document.body.replaceChildren());

  it('says the name, then the description, then how to get there', () => {
    const element = question(`
      <div role="dialog" aria-labelledby="t1" aria-describedby="d1">
        <h2 id="t1">tides.example wants to</h2>
        <p id="d1"><span aria-hidden="true"></span> Know your location </p>
        <button>Allow</button>
      </div>
    `);
    expect(spokenText(element, 'Press F6 to answer.')).toBe(
      'tides.example wants to: Know your location. Press F6 to answer.',
    );
  });

  it('keeps the words of one paragraph apart from the next, and adds no second full stop', () => {
    const element = question(`
      <div role="dialog" aria-labelledby="t2" aria-describedby="d2">
        <h2 id="t2">Open another app?</h2>
        <div id="d2"><p>mail.example wants to open this mailto link in another app:</p><p>mailto:crew@radio.example</p></div>
      </div>
    `);
    expect(spokenText(element, '')).toBe(
      'Open another app? mail.example wants to open this mailto link in another app: mailto:crew@radio.example.',
    );
  });

  it('says what there is when a question has no description', () => {
    const element = question(
      `<div role="dialog" aria-labelledby="t3"><h2 id="t3">Sign in</h2></div>`,
    );
    expect(spokenText(element, 'Press F6 to answer.')).toBe('Sign in. Press F6 to answer.');
  });
});
