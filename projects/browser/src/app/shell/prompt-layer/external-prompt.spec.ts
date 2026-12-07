import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { ExternalPrompt } from './external-prompt';

async function render(inputs: { origin?: string; scheme?: string; url?: string } = {}) {
  const fixture = TestBed.createComponent(ExternalPrompt);
  fixture.componentRef.setInput('origin', inputs.origin ?? 'https://mail.example');
  fixture.componentRef.setInput('scheme', inputs.scheme ?? 'mailto');
  fixture.componentRef.setInput('url', inputs.url ?? 'mailto:crew@radio.example');
  const decided: boolean[] = [];
  fixture.componentInstance.decided.subscribe((allow) => decided.push(allow));
  await fixture.whenStable();
  return { fixture, decided };
}

const card = (fixture: ComponentFixture<ExternalPrompt>): HTMLElement =>
  fixture.nativeElement as HTMLElement;
const sentence = (fixture: ComponentFixture<ExternalPrompt>): string =>
  card(fixture).querySelector('.prompt-card__sentence')?.textContent?.trim() ?? '';
const address = (fixture: ComponentFixture<ExternalPrompt>): HTMLElement | null =>
  card(fixture).querySelector<HTMLElement>('.external__address');

describe('ExternalPrompt', () => {
  it('names the site by its host and the kind of link by its scheme', async () => {
    const { fixture } = await render({ origin: 'https://www.mail.example', scheme: 'tel' });

    expect(sentence(fixture)).toBe('mail.example wants to open this tel link in another app:');
  });

  it('says "This page" when what asks is not a website', async () => {
    const { fixture } = await render({ origin: 'file://' });

    expect(sentence(fixture)).toBe('This page wants to open this mailto link in another app:');
  });

  it('shows the address left to right, cut to a readable length', async () => {
    const { fixture } = await render({ url: `harbourmeet://join/${'room-'.repeat(40)}` });
    const shown = address(fixture);

    expect(shown?.getAttribute('dir')).toBe('ltr');
    expect([...(shown?.textContent ?? '')]).toHaveLength(80);
    expect(shown?.textContent?.startsWith('harbourmeet://join/room-room-')).toBe(true);
    expect(shown?.textContent?.endsWith('…')).toBe(true);
  });

  it('takes out what would make the address read as something else', async () => {
    const overridden = `mailto:crew@radio.example${String.fromCodePoint(0x202e)}moc.elpmaxe`;
    const { fixture } = await render({ url: overridden });

    expect(address(fixture)?.textContent).toBe('mailto:crew@radio.example moc.elpmaxe');
  });

  it('gives "Cancel" and "Open" the same weight, "Cancel" first', async () => {
    const { fixture } = await render();
    const buttons = [...card(fixture).querySelectorAll('button')];

    expect(buttons.map((each) => each.textContent?.trim())).toEqual(['Cancel', 'Open']);
    // Material's outlined button, both: neither is the filled one that draws the eye.
    expect(buttons.map((each) => each.classList.contains('mat-mdc-outlined-button'))).toEqual([
      true,
      true,
    ]);
  });

  it('decides with its buttons, and Escape is "Cancel"', async () => {
    const { fixture, decided } = await render();
    const [cancel, open] = [...card(fixture).querySelectorAll('button')];

    open?.click();
    cancel?.click();
    card(fixture).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(decided).toEqual([true, false, false]);
  });
});
