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
      (switchTab)="switched.push($event)"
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
  readonly switched: string[] = [];
}

/** What a shell offers for "radio.example/live" when that page is open in another tab. */
const RADIO_SUGGESTIONS: readonly OriSuggestion[] = [
  { id: 'ori-suggest-url', kind: 'url', title: 'Harbour Radio', url: RADIO },
  { id: 'ori-suggest-tab1', kind: 'tab', title: 'Harbour Radio', url: RADIO, tabId: 'tab-7' },
  {
    id: 'ori-suggest-search',
    kind: 'search',
    title: 'radio.example/live — search',
    url: 'https://search.example/?q=radio.example%2Flive',
  },
];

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

  describe('an open tab among the suggestions', () => {
    const options = () => [...element.querySelectorAll<HTMLElement>('[role="option"]')];
    const offer = async () => {
      host.suggestions.set(RADIO_SUGGESTIONS);
      field().focus();
      await type('radio.example/live');
    };
    const down = async () => {
      press(field(), { key: 'ArrowDown' });
      await stable();
    };

    it('says "Switch to tab" once in the option’s name, and shows it as a tag after the address', async () => {
      await offer();

      const [page, tab] = options();
      expect(tab?.classList).toContain('ori-omnibox__option--tab');
      expect(page?.classList).not.toContain('ori-omnibox__option--tab');
      const tag = tab?.querySelector('.ori-omnibox__option-tag');
      expect(tag?.textContent?.trim()).toBe('Switch to tab');
      expect(tag?.getAttribute('aria-hidden')).toBe('true');
      expect(tag?.previousElementSibling?.classList).toContain('ori-omnibox__option-url');
      expect(tab?.querySelector('.ori-omnibox__visually-hidden')?.textContent).toBe(
        'Switch to tab: ',
      );
      expect(page?.querySelector('.ori-omnibox__option-tag')).toBeNull();
    });

    it('switches to the tab chosen with Enter, loads nothing, and shows this tab’s address again', async () => {
      await offer();
      // The first suggestion is highlighted as the list opens.
      expect(options()[0]?.getAttribute('aria-selected')).toBe('true');
      await down();
      expect(options()[1]?.getAttribute('aria-selected')).toBe('true');

      press(field(), { key: 'Enter' });
      await stable();

      expect(host.switched).toEqual(['tab-7']);
      expect(host.navigated).toEqual([]);
      expect(options()).toEqual([]);
      expect(host.query()).toBe('');
      expect(field().value).toBe(TIDES);
    });

    it('switches to the tab chosen with a click', async () => {
      await offer();

      options()[1]?.click();
      await stable();

      expect(host.switched).toEqual(['tab-7']);
      expect(host.navigated).toEqual([]);
      expect(options()).toEqual([]);
    });

    it('loads the address chosen beside the tab on the same address', async () => {
      await offer();
      await down();
      press(field(), { key: 'ArrowUp' });
      await stable();
      // One of two options with the same address is highlighted, not both.
      expect(options().map((option) => option.getAttribute('aria-selected'))).toEqual([
        'true',
        'false',
        'false',
      ]);

      press(field(), { key: 'Enter' });
      await stable();

      expect(host.navigated).toEqual([RADIO]);
      expect(host.switched).toEqual([]);
    });

    it('never switches to a tab that has gone from the list', async () => {
      await offer();
      await down();
      host.suggestions.set([RADIO_SUGGESTIONS[0], RADIO_SUGGESTIONS[2]].filter((each) => !!each));
      await stable();

      press(field(), { key: 'Enter' });
      await stable();

      // The list highlights its first suggestion again.
      expect(host.switched).toEqual([]);
      expect(host.navigated).toEqual([RADIO]);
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
