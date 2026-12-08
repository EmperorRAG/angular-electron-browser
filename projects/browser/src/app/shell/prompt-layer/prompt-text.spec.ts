import { askerName, serverName, siteName, spokenText } from './prompt-text';

describe('serverName', () => {
  it('drops the port every server of its kind uses, and www', () => {
    expect(serverName('staff.radio.example:443')).toBe('staff.radio.example');
    expect(serverName('www.radio.example:80', true)).toBe('radio.example');
  });

  it('keeps a port that says something', () => {
    expect(serverName('localhost:8080')).toBe('localhost:8080');
    expect(serverName('localhost:8080', true)).toBe('localhost:8080');
    expect(serverName('proxy.example:3128')).toBe('proxy.example:3128');
    // The other kind's own port is not this kind's.
    expect(serverName('radio.example:80')).toBe('radio.example:80');
    expect(serverName('radio.example:443', true)).toBe('radio.example:443');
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

describe('askerName', () => {
  it('names a website by its origin, for the question to show as a host', () => {
    expect(askerName('https://tides.example')).toBe('https://tides.example');
    expect(askerName('http://localhost:4200')).toBe('http://localhost:4200');
  });

  it('calls a page opened from a file "This file": its origin is every file on the computer', () => {
    expect(askerName('file://')).toBe('This file');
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

  it('takes a paragraph as it stands, with no space put around a part that has an element of its own', () => {
    const element = question(`
      <div role="dialog" aria-labelledby="t4" aria-describedby="d4">
        <h2 id="t4">Sign in</h2>
        <div id="d4"><p>staff.example asks for a user name and password.</p><p>
          The site says: “<bdi>Staff area</bdi
          >”
        </p></div>
      </div>
    `);
    expect(spokenText(element, '')).toBe(
      'Sign in: staff.example asks for a user name and password. The site says: “Staff area”.',
    );
  });

  it('says what there is when a question has no description', () => {
    const element = question(
      `<div role="dialog" aria-labelledby="t3"><h2 id="t3">Sign in</h2></div>`,
    );
    expect(spokenText(element, 'Press F6 to answer.')).toBe('Sign in. Press F6 to answer.');
  });
});
