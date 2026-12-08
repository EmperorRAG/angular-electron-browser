import { Component, signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { OriPermissionDecision, OriPermissionKind } from '../models';
import { provideOriel } from '../provide-oriel';
import { OriPermissionPrompt } from './permission-prompt';

@Component({
  imports: [OriPermissionPrompt],
  template: `
    <ori-permission-prompt
      [origin]="origin()"
      [permission]="permission()"
      [rememberable]="rememberable()"
      (decided)="decisions.push($event)"
      (dismissed)="dismissals.push('dismissed')"
    />
  `,
})
class Host {
  readonly origin = signal('https://meet.example');
  readonly permission = signal<OriPermissionKind>('camera');
  readonly rememberable = signal(true);
  readonly decisions: OriPermissionDecision[] = [];
  readonly dismissals: string[] = [];
}

interface Rendered {
  readonly fixture: ComponentFixture<Host>;
  readonly prompt: HTMLElement;
  /** The text of the element an ARIA attribute of the prompt points at. */
  readonly named: (attribute: string) => string;
  readonly button: (name: string) => HTMLButtonElement;
  readonly checkbox: () => HTMLInputElement | null;
}

async function render(set: (host: Host) => void = () => undefined): Promise<Rendered> {
  TestBed.configureTestingModule({ providers: [provideOriel()] });
  const fixture = TestBed.createComponent(Host);
  set(fixture.componentInstance);
  await fixture.whenStable();
  const prompt = (fixture.nativeElement as HTMLElement).querySelector<HTMLElement>('ori-permission-prompt')!;
  return {
    fixture,
    prompt,
    named: (attribute) =>
      document.getElementById(prompt.getAttribute(attribute) ?? '')?.textContent?.replace(/\s+/g, ' ').trim() ?? '',
    button: (name) =>
      [...prompt.querySelectorAll('button')].find(
        (each) => (each.getAttribute('aria-label') ?? each.textContent?.trim()) === name,
      )!,
    checkbox: () => prompt.querySelector<HTMLInputElement>('mat-checkbox input'),
  };
}

describe('OriPermissionPrompt', () => {
  it('is a dialog named by who asks, by host, and described by what they ask for', async () => {
    const { prompt, named } = await render();
    expect(prompt.getAttribute('role')).toBe('dialog');
    expect(named('aria-labelledby')).toBe('meet.example wants to');
    expect(named('aria-describedby')).toBe('Use your camera');
  });

  it('names the site that asks exactly: `www.` is part of who asks, and so is a port', async () => {
    const { fixture, named } = await render((host) => host.origin.set('https://www.meet.example'));
    expect(named('aria-labelledby')).toBe('www.meet.example wants to');

    fixture.componentInstance.origin.set('https://www.meet.example:8443');
    await fixture.whenStable();
    expect(named('aria-labelledby')).toBe('www.meet.example:8443 wants to');
  });

  it('shows an asker that is no web address as it is: a page opened from a file has no host', async () => {
    const { fixture, named } = await render((host) => host.origin.set('This file'));
    expect(named('aria-labelledby')).toBe('This file wants to');

    // Nor is a name that only parses as an address of another kind.
    for (const text of ['file://', 'localhost:4200', 'mailto:crew@meet.example']) {
      fixture.componentInstance.origin.set(text);
      await fixture.whenStable();
      expect(named('aria-labelledby')).toBe(`${text} wants to`);
    }
  });

  it('follows the origin and the permission it is given', async () => {
    const { fixture, named } = await render();
    fixture.componentInstance.origin.set('http://localhost:4200');
    fixture.componentInstance.permission.set('language-model');
    await fixture.whenStable();
    expect(named('aria-labelledby')).toBe('localhost:4200 wants to');
    expect(named('aria-describedby')).toBe('Use the AI model on this computer');
  });

  it('says what was decided, and whether to remember it', async () => {
    const { fixture, button, checkbox } = await render();
    button('Allow').click();
    checkbox()?.click();
    await fixture.whenStable();
    button('Block').click();
    expect(fixture.componentInstance.decisions).toEqual([
      { permission: 'camera', allow: true, remember: false },
      { permission: 'camera', allow: false, remember: true },
    ]);
    expect(fixture.componentInstance.dismissals).toEqual([]);
  });

  it('offers nothing to remember when the answer cannot be kept, and never says to', async () => {
    const { fixture, button, checkbox } = await render((host) => host.rememberable.set(false));
    expect(checkbox()).toBeNull();
    button('Allow').click();
    expect(fixture.componentInstance.decisions).toEqual([{ permission: 'camera', allow: true, remember: false }]);
  });

  it('is dismissed without a decision by Escape and by its close button', async () => {
    const { fixture, prompt, button } = await render();
    prompt.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    button('Dismiss').click();
    expect(fixture.componentInstance.dismissals).toEqual(['dismissed', 'dismissed']);
    expect(fixture.componentInstance.decisions).toEqual([]);
  });

  it('gives Block and Allow the same weight: the prompt must not nudge', async () => {
    const { button } = await render();
    expect(button('Block').getAttribute('matButton')).toBe('outlined');
    expect(button('Allow').getAttribute('matButton')).toBe('outlined');
  });
});
