import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { form, FormField } from '@angular/forms/signals';
import { OriSecurityState, OriSuggestion } from '../models';
import { provideOriel } from '../provide-oriel';
import { OriOmnibox } from './omnibox';

const TIDES = 'https://tides.example/za/hout-bay';
const RADIO = 'http://radio.example/live';

/** A shell, as far as the address bar needs one: a form that owns what is typed, and another field. */
@Component({
  imports: [OriOmnibox, FormField],
  template: `
    <ori-omnibox
      [formField]="addressForm"
      [url]="url()"
      [security]="security()"
      [suggestions]="suggestions()"
      [siteInfoExpanded]="siteInfoOpen()"
      [shortcuts]="shortcuts()"
      [shortcut]="shortcut()"
      (valueChange)="typed.push($event)"
      (navigate)="navigated.push($event)"
    />
    <input id="other" aria-label="Another field" />
  `,
})
class Host {
  readonly url = signal(TIDES);
  readonly query = signal('');
  readonly addressForm = form(this.query);
  readonly security = signal<OriSecurityState>('secure');
  readonly suggestions = signal<readonly OriSuggestion[]>([]);
  readonly siteInfoOpen = signal(false);
  readonly shortcuts = signal(true);
  readonly shortcut = signal('Mod+L Alt+D');
  readonly typed: string[] = [];
  readonly navigated: string[] = [];
}

describe('OriOmnibox', () => {
  let fixture: ComponentFixture<Host>;
  let host: Host;
  let element: HTMLElement;

  const field = () => element.querySelector('input[role="combobox"]') as HTMLInputElement;
  const other = () => element.querySelector('#other') as HTMLInputElement;
  const siteInfo = () => element.querySelector('ori-omnibox button') as HTMLButtonElement;
  const omnibox = () => fixture.debugElement.children[0]?.componentInstance as OriOmnibox;
  const stable = () => fixture.whenStable();
  /** Types into the field: the whole text, as one change. */
  const type = async (text: string) => {
    field().value = text;
    field().dispatchEvent(new Event('input'));
    await stable();
  };
  const press = (target: HTMLElement, init: KeyboardEventInit) =>
    target.dispatchEvent(
      new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
    );

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [provideOriel()] });
    fixture = TestBed.createComponent(Host);
    host = fixture.componentInstance;
    element = fixture.nativeElement as HTMLElement;
    await stable();
  });

  afterEach(() => fixture.destroy());

  describe('as a Signal Forms control', () => {
    it('gives what is typed to the form’s model, and tells its owner', async () => {
      field().focus();
      await type('tide');

      expect(host.query()).toBe('tide');
      expect(host.addressForm().value()).toBe('tide');
      expect(host.typed).toEqual(['tide']);
    });

    it('shows a value the form writes, then the address once the form empties it, and reports neither', async () => {
      host.query.set('signals');
      await stable();
      expect(field().value).toBe('signals');

      host.addressForm().reset('');
      await stable();
      expect(field().value).toBe('tides.example/za/hout-bay');
      expect(host.typed).toEqual([]);
    });

    it('marks the field touched when focus leaves it', async () => {
      field().focus();
      await stable();
      expect(host.addressForm().touched()).toBe(false);

      other().focus();
      await stable();
      expect(host.addressForm().touched()).toBe(true);
    });

    it('takes focus from `focusBoundControl`', async () => {
      host.addressForm().focusBoundControl();
      await stable();

      expect(document.activeElement).toBe(field());
    });
  });

  describe('the text in the field', () => {
    it('is the readable address at rest and the whole one, selected, while the field has focus', async () => {
      expect(field().value).toBe('tides.example/za/hout-bay');

      field().focus();
      await stable();
      expect(field().value).toBe(TIDES);
      expect([field().selectionStart, field().selectionEnd]).toEqual([0, TIDES.length]);

      other().focus();
      await stable();
      expect(field().value).toBe('tides.example/za/hout-bay');
    });

    it('stays as typed, even when it is all deleted', async () => {
      field().focus();
      await type('tid');
      await type('');

      expect(field().value).toBe('');
      expect(host.typed).toEqual(['tid', '']);
    });

    it('shows a new address when the page changes, whatever was typed', async () => {
      field().focus();
      await type('tid');

      host.url.set(RADIO);
      await stable();

      expect(field().value).toBe(RADIO);
    });

    it('goes back to the address on Escape, and empties the form’s model', async () => {
      field().focus();
      await type('tid');

      press(field(), { key: 'Escape' });
      await stable();

      expect(field().value).toBe(TIDES);
      expect(host.query()).toBe('');
      expect(host.typed).toEqual(['tid', '']);
    });

    it('commits the typed text on Enter', async () => {
      field().focus();
      await type('tides.example');

      press(field(), { key: 'Enter' });
      await stable();

      expect(host.navigated).toEqual(['tides.example']);
    });
  });

  describe('the site-information button', () => {
    it('says that it opens a dialog, and whether that dialog is open', async () => {
      expect(siteInfo().getAttribute('aria-haspopup')).toBe('dialog');
      expect(siteInfo().getAttribute('aria-expanded')).toBe('false');

      host.siteInfoOpen.set(true);
      await stable();
      expect(siteInfo().getAttribute('aria-expanded')).toBe('true');
    });

    it('is handed out, and follows the button that is drawn for another kind of connection', async () => {
      expect(omnibox().siteInfoButton()).toBe(siteInfo());

      host.security.set('insecure');
      host.siteInfoOpen.set(true);
      await stable();

      expect(siteInfo().textContent).toContain('Not secure');
      expect(omnibox().siteInfoButton()).toBe(siteInfo());
      expect(siteInfo().getAttribute('aria-haspopup')).toBe('dialog');
      expect(siteInfo().getAttribute('aria-expanded')).toBe('true');
    });
  });

  describe('its shortcut', () => {
    const altD: KeyboardEventInit = { key: 'd', code: 'KeyD', altKey: true };

    it('puts focus in the field from anywhere', async () => {
      other().focus();

      press(other(), altD);
      await stable();

      expect(document.activeElement).toBe(field());
    });

    it('does nothing in another field while `shortcuts` is off, and is still announced', async () => {
      host.shortcuts.set(false);
      await stable();
      other().focus();

      const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...altD });
      other().dispatchEvent(event);
      await stable();

      expect(document.activeElement).toBe(other());
      expect(event.defaultPrevented).toBe(false);
      expect(field().getAttribute('aria-keyshortcuts')).toContain('Alt+D');
    });

    it('announces the keys it is given, and only those', async () => {
      host.shortcut.set('Mod+L');
      await stable();

      expect(field().getAttribute('aria-keyshortcuts')).not.toContain('Alt+D');
      expect(field().getAttribute('aria-keyshortcuts')).toMatch(/^(Control|Meta)\+L$/);
    });
  });
});
