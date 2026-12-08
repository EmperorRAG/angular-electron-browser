import { LiveAnnouncer } from '@angular/cdk/a11y';
import { Component, signal, viewChild } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { form, FormField } from '@angular/forms/signals';
import { OriFindSearching } from '../models';
import { provideOriel } from '../provide-oriel';
import { OriFindBar } from './find-bar';

/**
 * A form that owns the bar's text, and a page that answers like the main process: told the new words, it is
 * `searching` for them, and one turn later it has the answer (three matches, unless `matches` says otherwise).
 */
@Component({
  imports: [OriFindBar, FormField],
  template: `
    <ori-find-bar
      [formField]="findForm"
      [activeMatch]="active()"
      [totalMatches]="total()"
      [searching]="searching()"
      [autoFocus]="false"
      (valueChange)="search($event)"
      (next)="step(1)"
      (previous)="step(-1)"
    />
    <button type="button">Elsewhere</button>
  `,
})
class Host {
  readonly bar = viewChild.required(OriFindBar);
  readonly text = signal('');
  readonly findForm = form(this.text);
  readonly active = signal(0);
  readonly total = signal(0);
  readonly searching = signal<OriFindSearching>(false);
  /** How many matches the page has for any words; `null`: it never answers. */
  readonly matches = signal<number | null>(3);
  readonly typed: string[] = [];
  readonly steps: number[] = [];

  search(words: string): void {
    this.typed.push(words);
    this.answer(0, 0, words ? 'query' : false);
    const matches = this.matches();
    if (words && matches !== null) {
      setTimeout(() => this.answer(matches ? 1 : 0, matches));
    }
  }

  step(by: 1 | -1): void {
    this.steps.push(by);
    const total = this.total();
    if (total) {
      this.active.set(((this.active() - 1 + by + total) % total) + 1);
    }
  }

  answer(active: number, total: number, searching: OriFindSearching = false): void {
    this.active.set(active);
    this.total.set(total);
    this.searching.set(searching);
  }
}

describe('OriFindBar', () => {
  let fixture: ComponentFixture<Host>;
  let host: Host;
  let element: HTMLElement;

  const field = () => element.querySelector('input') as HTMLInputElement;
  const count = () => element.querySelector('.ori-find-bar__count')?.textContent?.trim();
  const button = (name: string) =>
    element.querySelector(`button[aria-label="${name}"]`) as HTMLButtonElement;
  const stable = () => fixture.whenStable();
  /** The next turn of the event loop, when the page has answered, and the render after it. */
  const turn = async () => {
    await new Promise((resolve) => setTimeout(resolve));
    await stable();
  };
  /** Types into the field: the whole text, as one change. */
  const enter = (text: string) => {
    field().value = text;
    field().dispatchEvent(new Event('input'));
  };
  const type = async (text: string) => {
    enter(text);
    await stable();
    await turn();
  };
  const press = (key: string, shiftKey = false) =>
    field().dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true }));
  /** Writes the bar's text from outside, as the owner of the form does when another tab shows. */
  const write = async (text: string, active: number, total: number) => {
    host.text.set(text);
    host.answer(active, total);
    await stable();
  };

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [provideOriel()] });
    fixture = TestBed.createComponent(Host);
    host = fixture.componentInstance;
    element = fixture.nativeElement as HTMLElement;
    await stable();
  });

  afterEach(() => {
    vi.useRealTimers();
    fixture.destroy();
  });

  describe('as a Signal Forms control', () => {
    it('gives what is typed to the form’s model, and tells its owner', async () => {
      await type('tide');

      expect(host.text()).toBe('tide');
      expect(host.findForm().value()).toBe('tide');
      expect(host.typed).toEqual(['tide']);
    });

    it('shows a value the form writes, and does not report it as typed', async () => {
      host.text.set('reef');
      await stable();
      expect(field().value).toBe('reef');

      host.findForm().reset('');
      await stable();
      expect(field().value).toBe('');
      expect(host.typed).toEqual([]);
    });

    it('marks the field touched when focus leaves it', async () => {
      field().focus();
      await stable();
      expect(host.findForm().touched()).toBe(false);

      element.querySelector<HTMLElement>('button[type=button]:not([aria-label])')?.focus();
      await stable();
      expect(host.findForm().touched()).toBe(true);
    });

    it('takes focus from `focusBoundControl`, with its text selected', async () => {
      await write('tide', 1, 3);

      host.findForm().focusBoundControl();

      expect(document.activeElement).toBe(field());
      expect([field().selectionStart, field().selectionEnd]).toEqual([0, 4]);
    });
  });

  describe('the count', () => {
    it('is the answer once the page has been searched, and “No matches” for none', async () => {
      await write('tide', 2, 5);
      expect(count()).toBe('2 of 5');

      host.answer(0, 0);
      await stable();
      expect(count()).toBe('No matches');
    });

    it('shows nothing for an empty field', async () => {
      await write('', 2, 5);

      expect(count()).toBe('');
    });

    it('stays as it was while the page is searched for words that have just changed', async () => {
      await write('tide', 2, 5);

      enter('tides');
      await stable();
      expect(host.searching()).toBe('query');
      expect(count()).toBe('2 of 5');

      await turn();
      expect(count()).toBe('1 of 3');
    });

    it('keeps “No matches” too while the next answer is on its way: it was an answer', async () => {
      host.matches.set(0);
      await type('zeb');
      expect(count()).toBe('No matches');

      enter('zebr');
      await stable();
      expect(count()).toBe('No matches');
    });

    it('does not read “No matches” for the first letters of a word', async () => {
      enter('t');
      await stable();
      expect(count()).toBe('');

      await turn();
      expect(count()).toBe('1 of 3');
    });

    it('keeps nothing once the field has been emptied', async () => {
      await type('tide');
      await type('');
      expect(count()).toBe('');

      enter('t');
      await stable();
      expect(count()).toBe('');
    });

    it('is out of sight while another page is searched, whatever the page before had', async () => {
      await write('tide', 2, 5);

      host.answer(0, 0, 'page');
      await stable();
      expect(field().value).toBe('tide');
      expect(count()).toBe('');

      // Typing on while that page is searched keeps nothing either: the count before was the other page's.
      host.answer(0, 0, 'query');
      await stable();
      expect(count()).toBe('');

      host.answer(0, 0);
      await stable();
      expect(count()).toBe('No matches');
    });
  });

  describe('stepping', () => {
    it('steps with Enter, Shift+Enter and the buttons while there are matches', async () => {
      await write('tide', 1, 3);

      press('Enter');
      press('Enter', true);
      button('Next match').click();
      button('Previous match').click();
      await stable();

      expect(host.steps).toEqual([1, -1, 1, -1]);
    });

    it('does nothing, and offers nothing, while there is nothing to step through', async () => {
      await write('zebra', 0, 0);

      press('Enter');
      press('Enter', true);
      button('Next match').click();
      await stable();

      expect(host.steps).toEqual([]);
      // Disabled buttons stay focusable (provideOriel's `disabledInteractive`).
      expect(button('Next match').getAttribute('aria-disabled')).toBe('true');
      expect(button('Previous match').getAttribute('aria-disabled')).toBe('true');
    });

    it('steps for a shortcut of its owner’s, and does not ask whether a match is known', async () => {
      await write('tide', 1, 3);

      host.bar().step('next');
      host.bar().step('previous');
      expect(host.steps).toEqual([1, -1]);

      // The page is still searched for the words: whether the shortcut applies is its owner's to say.
      host.answer(0, 0, 'query');
      await stable();
      host.bar().step('previous');
      expect(host.steps).toEqual([1, -1, -1]);
    });

    it('names each button in its tooltip with the same words, and keeps the keys on the field', () => {
      for (const name of ['Previous match', 'Next match', 'Close find bar']) {
        expect(button(name).getAttribute('mattooltip')).toBe(name);
      }
      expect(field().getAttribute('aria-keyshortcuts')).toBe('Enter Shift+Enter Escape');
    });
  });

  describe('announcing the count', () => {
    /** What the live announcer has said last. */
    const said = () => document.querySelector('.cdk-live-announcer-element')?.textContent;
    /** Lets `ms` pass. Change detection runs on timers too, so this is also what renders. */
    const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

    it('has no live region of its own: the count is for the eye', () => {
      const shown = element.querySelector('.ori-find-bar__count');
      expect(element.querySelector('[role="status"]')).toBeNull();
      expect(shown?.closest('[aria-live]')).toBeNull();
    });

    it('says the settled count once, not one count per letter', async () => {
      vi.useFakeTimers();

      for (const text of ['t', 'ti', 'tid']) {
        enter(text);
        await pass(300);
        expect(said()).toBe('');
      }
      await pass(600);

      expect(count()).toBe('1 of 3');
      expect(said()).toBe('1 of 3');
    });

    it('says “No matches” in words', async () => {
      host.matches.set(0);
      vi.useFakeTimers();

      enter('zebra');
      await pass(900);

      expect(count()).toBe('No matches');
      expect(said()).toBe('No matches');
    });

    it('says nothing while the page is being searched, then what was found', async () => {
      host.matches.set(null);
      vi.useFakeTimers();

      enter('zebra');
      await pass(2000);
      expect(count()).toBe('');
      expect(said()).toBe('');

      host.answer(0, 0);
      await pass(900);
      expect(said()).toBe('No matches');
    });

    it('says where a step has landed', async () => {
      await write('tide', 1, 3);
      vi.useFakeTimers();

      press('Enter');
      await pass(900);

      expect(said()).toBe('2 of 3');
    });

    it('says where a step for its owner’s shortcut has landed, on a bar written from outside too', async () => {
      await write('tide', 3, 3);
      vi.useFakeTimers();

      host.bar().step('next');
      await pass(900);

      expect(host.steps).toEqual([1]);
      expect(said()).toBe('1 of 3');
    });

    it('says “No matches” once more to someone whose shortcut asked again', async () => {
      const announce = vi.spyOn(TestBed.inject(LiveAnnouncer), 'announce');
      await write('zebra', 0, 0);
      vi.useFakeTimers();
      await pass(2000);
      expect(announce).not.toHaveBeenCalled();

      host.bar().step('next');
      await pass(900);
      expect(announce.mock.calls).toEqual([['No matches', 'polite']]);

      host.bar().step('next');
      await pass(900);
      expect(announce.mock.calls).toEqual([
        ['No matches', 'polite'],
        ['No matches', 'polite'],
      ]);
    });

    it('says nothing for a value written from outside, nor for its count', async () => {
      vi.useFakeTimers();
      enter('tide');
      await pass(900);
      expect(said()).toBe('1 of 3');

      // Another tab's bar comes on show: its text and its count are not news.
      host.text.set('radio');
      await pass(100);
      host.answer(3, 3);
      await pass(2000);

      expect(count()).toBe('3 of 3');
      expect(said()).toBe('1 of 3');
    });
  });
});
