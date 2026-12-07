import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { type SignInDetails, SignInPrompt } from './sign-in-prompt';

type Card = ComponentFixture<SignInPrompt>;

async function render(inputs: { server?: string; realm?: string; proxy?: boolean } = {}) {
  const fixture = TestBed.createComponent(SignInPrompt);
  fixture.componentRef.setInput('server', inputs.server ?? 'staff.radio.example:443');
  fixture.componentRef.setInput('realm', inputs.realm ?? '');
  fixture.componentRef.setInput('proxy', inputs.proxy ?? false);
  const answered: SignInDetails[] = [];
  let cancelled = 0;
  fixture.componentInstance.answered.subscribe((details) => answered.push(details));
  fixture.componentInstance.cancelled.subscribe(() => cancelled++);
  await fixture.whenStable();
  return { fixture, answered, cancelled: () => cancelled };
}

const card = (fixture: Card): HTMLElement => fixture.nativeElement as HTMLElement;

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
