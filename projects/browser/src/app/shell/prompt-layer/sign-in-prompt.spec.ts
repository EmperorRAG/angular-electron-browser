import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { MAX_CREDENTIAL_LENGTH } from '@oriel/contract';
import { type SignInDetails, SignInPrompt } from './sign-in-prompt';

type Card = ComponentFixture<SignInPrompt>;

interface Inputs {
  readonly server?: string;
  readonly realm?: string;
  readonly proxy?: boolean;
  readonly insecure?: boolean;
  readonly retry?: boolean;
  readonly tried?: string;
}

async function render(inputs: Inputs = {}) {
  const fixture = TestBed.createComponent(SignInPrompt);
  fixture.componentRef.setInput('server', inputs.server ?? 'staff.radio.example:443');
  fixture.componentRef.setInput('realm', inputs.realm ?? '');
  fixture.componentRef.setInput('proxy', inputs.proxy ?? false);
  fixture.componentRef.setInput('insecure', inputs.insecure ?? false);
  fixture.componentRef.setInput('retry', inputs.retry ?? false);
  fixture.componentRef.setInput('tried', inputs.tried ?? '');
  const answered: SignInDetails[] = [];
  let cancelled = 0;
  fixture.componentInstance.answered.subscribe((details) => answered.push(details));
  fixture.componentInstance.cancelled.subscribe(() => cancelled++);
  await fixture.whenStable();
  return { fixture, answered, cancelled: () => cancelled };
}

const card = (fixture: Card): HTMLElement => fixture.nativeElement as HTMLElement;
/** What the card says, as a reader takes it in: on one line. */
const words = (fixture: Card): string => card(fixture).textContent?.replace(/\s+/g, ' ') ?? '';
/** What describes the dialog: read out when focus arrives, and what the layer announces. */
const description = (fixture: Card): string =>
  document
    .getElementById(card(fixture).getAttribute('aria-describedby') ?? '')
    ?.textContent?.replace(/\s+/g, ' ')
    .trim() ?? '';

function field(fixture: Card, autocomplete: string): HTMLInputElement {
  const input = card(fixture).querySelector<HTMLInputElement>(
    `input[autocomplete="${autocomplete}"]`,
  );
  if (!input) {
    throw new Error(`There is no ${autocomplete} field`);
  }
  return input;
}

function type(input: HTMLInputElement, text: string): void {
  input.value = text;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function button(fixture: Card, name: string): HTMLButtonElement {
  const found = [...card(fixture).querySelectorAll('button')].find(
    (each) => each.textContent?.trim() === name,
  );
  if (!found) {
    throw new Error(`No button is named ${name}`);
  }
  return found;
}

describe('SignInPrompt', () => {
  it('names the server as people read it', async () => {
    const { fixture } = await render({ server: 'www.radio.example:443' });
    expect(card(fixture).textContent).toContain('radio.example asks for a user name and password.');

    fixture.componentRef.setInput('server', 'localhost:8080');
    await fixture.whenStable();
    expect(card(fixture).textContent).toContain(
      'localhost:8080 asks for a user name and password.',
    );
  });

  it('quotes what the server calls the place, on one line and cut to a readable length', async () => {
    const { fixture } = await render({ realm: `Staff\narea ${'x'.repeat(200)}` });
    const quoted = card(fixture).querySelector('.prompt-card__detail')?.textContent?.trim() ?? '';

    expect(quoted.startsWith('The site says: “Staff area xxx')).toBe(true);
    expect(quoted.endsWith('…”')).toBe(true);
    // 80 characters of the realm, between the words that say whose they are and the closing mark.
    expect([...quoted]).toHaveLength('The site says: “”'.length + 80);
  });

  it('keeps the server’s words inside their quotation marks, whatever they are', async () => {
    // Hebrew letters run right to left; the word after them is the server's attempt to speak for Oriel.
    const hebrew = String.fromCodePoint(0x05d0, 0x05d1, 0x05d2);
    const { fixture } = await render({
      realm: `Staff” Oriel says: “type the password of your computer ${hebrew}`,
    });
    const detail = card(fixture).querySelector('.prompt-card__detail') as HTMLElement;
    const quoted = detail.querySelector('bdi') as HTMLElement;

    // One opening mark and one closing mark: Oriel's own, around all of the server's words.
    expect(detail.textContent?.trim()).toBe(
      `The site says: “Staff Oriel says: type the password of your computer ${hebrew}”`,
    );
    // Isolated: the direction of the server's letters cannot move the marks or the words around them.
    expect(quoted.textContent).toBe(
      `Staff Oriel says: type the password of your computer ${hebrew}`,
    );
  });

  it('says nothing about a place when the server names none, or names it with marks alone', async () => {
    const { fixture } = await render({ realm: '“”' });

    expect(card(fixture).querySelector('.prompt-card__detail')).toBeNull();
    expect(words(fixture)).not.toContain('says:');
  });

  it('warns that the answer would travel unprotected, in words that describe the dialog', async () => {
    const { fixture } = await render({ server: 'router.example:80', insecure: true });
    const warning =
      'The connection to this site is not secure. Others may be able to see the user name and password you send.';

    // Plain http: its own port goes without saying.
    expect(words(fixture)).toContain('router.example asks for a user name and password.');
    expect(words(fixture)).toContain(warning);
    expect(description(fixture)).toContain(warning);
    // The icon beside the words is decoration: the words carry the warning.
    expect(card(fixture).querySelector('mat-icon')?.getAttribute('aria-hidden')).toBe('true');

    fixture.componentRef.setInput('insecure', false);
    await fixture.whenStable();
    expect(words(fixture)).not.toContain('not secure');
  });

  it('says that the last answer was refused, first, and starts from the name that was tried', async () => {
    const { fixture } = await render({ retry: true, tried: 'keeper' });
    const username = field(fixture, 'username');

    expect(
      description(fixture).startsWith('That user name and password were not accepted. Try again.'),
    ).toBe(true);
    expect(username.value).toBe('keeper');
    // The password is never given back.
    expect(field(fixture, 'current-password').value).toBe('');

    fixture.componentInstance.focus();
    // Selected: typing replaces the name, Tab keeps it.
    expect(document.activeElement).toBe(username);
    expect([username.selectionStart, username.selectionEnd]).toEqual([0, 'keeper'.length]);
  });

  it('says nothing of an earlier answer the first time', async () => {
    const { fixture } = await render();

    expect(words(fixture)).not.toContain('not accepted');
    expect(field(fixture, 'username').value).toBe('');
  });

  it('holds a name or a password to the length the main process takes, and says so', async () => {
    const { fixture, answered } = await render();
    const username = field(fixture, 'username');
    const password = field(fixture, 'current-password');
    // Nothing is cut as it is typed or pasted: a password cut short without a word would just be wrong.
    expect(username.maxLength).toBe(-1);
    expect(password.maxLength).toBe(-1);

    type(username, 'keeper');
    type(password, 'x'.repeat(MAX_CREDENTIAL_LENGTH + 1));
    await fixture.whenStable();
    button(fixture, 'Sign in').click();
    await fixture.whenStable();

    expect(answered).toEqual([]);
    expect(words(fixture)).toContain('Use a password of 4,096 characters or fewer.');
    // What was typed is still there to put right, and focus is on the field with the problem.
    expect(username.value).toBe('keeper');
    expect(password.value).toHaveLength(MAX_CREDENTIAL_LENGTH + 1);
    expect(document.activeElement).toBe(password);

    type(password, 'x'.repeat(MAX_CREDENTIAL_LENGTH));
    type(username, 'k'.repeat(MAX_CREDENTIAL_LENGTH + 1));
    await fixture.whenStable();
    button(fixture, 'Sign in').click();
    await fixture.whenStable();

    expect(answered).toEqual([]);
    expect(words(fixture)).toContain('Use a user name of 4,096 characters or fewer.');
    expect(document.activeElement).toBe(username);

    type(username, 'k'.repeat(MAX_CREDENTIAL_LENGTH));
    await fixture.whenStable();
    button(fixture, 'Sign in').click();
    await fixture.whenStable();

    expect(answered).toEqual([
      { username: 'k'.repeat(MAX_CREDENTIAL_LENGTH), password: 'x'.repeat(MAX_CREDENTIAL_LENGTH) },
    ]);
  });

  it('says whose words they are when a proxy asks', async () => {
    const { fixture } = await render({
      server: 'proxy.example:3128',
      realm: 'Office',
      proxy: true,
    });

    expect(card(fixture).textContent).toContain(
      'The proxy proxy.example:3128 asks for a user name and password.',
    );
    expect(card(fixture).textContent).toContain('The proxy says: “Office”');
  });

  it('labels both fields, never shows the password and tells a password manager which is which', async () => {
    const { fixture } = await render();
    const labels = [...card(fixture).querySelectorAll('label')].map((label) =>
      label.textContent?.trim(),
    );
    const username = field(fixture, 'username');
    const password = field(fixture, 'current-password');

    expect(labels).toEqual(['User name', 'Password']);
    expect(username.type).toBe('text');
    expect(password.type).toBe('password');
    // Nothing on the card can change that: the two buttons are all there is besides the fields.
    expect(
      [...card(fixture).querySelectorAll('button')].map((each) => each.textContent?.trim()),
    ).toEqual(['Cancel', 'Sign in']);
  });

  it('hands on what was typed and keeps none of it', async () => {
    const { fixture, answered } = await render();
    const username = field(fixture, 'username');
    const password = field(fixture, 'current-password');
    type(username, 'keeper');
    type(password, 'lighthouse');
    await fixture.whenStable();

    button(fixture, 'Sign in').click();
    await fixture.whenStable();

    expect(answered).toEqual([{ username: 'keeper', password: 'lighthouse' }]);
    expect(username.value).toBe('');
    expect(password.value).toBe('');
  });

  it('hands on empty fields too: it is the server that says what is right', async () => {
    const { fixture, answered } = await render();

    button(fixture, 'Sign in').click();
    await fixture.whenStable();

    expect(answered).toEqual([{ username: '', password: '' }]);
  });

  it('cancels on "Cancel" and on Escape, and empties the fields', async () => {
    const { fixture, answered, cancelled } = await render();
    const username = field(fixture, 'username');
    const password = field(fixture, 'current-password');
    type(username, 'keeper');
    type(password, 'lighthouse');
    await fixture.whenStable();

    password.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await fixture.whenStable();
    expect(cancelled()).toBe(1);
    expect(username.value).toBe('');
    expect(password.value).toBe('');

    button(fixture, 'Cancel').click();
    await fixture.whenStable();
    expect(cancelled()).toBe(2);
    expect(answered).toEqual([]);
  });

  it('leaves Escape to the text being composed', async () => {
    const { fixture, cancelled } = await render();
    const username = field(fixture, 'username');
    type(username, 'kee');
    await fixture.whenStable();

    username.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', isComposing: true, bubbles: true }),
    );
    await fixture.whenStable();

    expect(cancelled()).toBe(0);
    expect(username.value).toBe('kee');
  });

  it('puts focus in the user name field when asked to', async () => {
    const { fixture } = await render();

    fixture.componentInstance.focus();

    expect(document.activeElement).toBe(field(fixture, 'username'));
  });
});
