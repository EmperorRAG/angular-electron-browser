import { TestBed } from '@angular/core/testing';
import type { CommandId, FindState, InvokeChannel } from '@oriel/contract';
import { mockBridge } from '../../../testing/mock';
import { FocusHandOff } from '../../focus/hand-off';
import { PageLanding } from '../../focus/page-landing';
import { BrowserState } from '../../state/browser-state';
import { countsToKeep, countsToShow, FindBand, type ShownCounts } from './find-band';

const PAGE = 'https://tides.example/za/hout-bay';
const found = (query: string, activeMatch = 0, totalMatches = 0): FindState => ({
  query,
  activeMatch,
  totalMatches,
  searching: false,
});
/** The counts are not known: the words have just changed (`query`), or the tab went to another `page`. */
const searching = (query: string, why: 'query' | 'page' = 'page'): FindState => ({
  ...found(query),
  searching: why,
});

/** The next turn of the event loop: the mock answers a search with its count one turn after the words. */
const turn = () => new Promise((resolve) => setTimeout(resolve));

/** The band over a web page: a spec starts on the new tab page (mock-1), where find does nothing. */
async function render() {
  await TestBed.inject(BrowserState).load();
  const bridge = mockBridge();
  const id = await bridge.invoke('tab:new', { url: PAGE });
  const fixture = TestBed.createComponent(FindBand);
  await fixture.whenStable();
  const band = fixture.nativeElement as HTMLElement;

  return {
    bridge,
    id,
    band,
    stable: () => fixture.whenStable(),
    bar: () => band.querySelector('ori-find-bar'),
    field: () => band.querySelector('input') as HTMLInputElement,
    /** The count as the bar shows it: `null` while it is kept out of sight. */
    count: () => {
      const status = band.querySelector<HTMLElement>('[role="status"]');
      return status && status.style.visibility !== 'hidden' ? status.textContent?.trim() : null;
    },
    button: (name: string) => band.querySelector(`button[aria-label="${name}"]`) as HTMLElement,
    /** What the UI has asked on a channel, oldest first. */
    sent: (channel: InvokeChannel) =>
      bridge.calls.filter((call) => call.channel === channel).map((call) => call.arg),
    channels: () => bridge.calls.map((call) => call.channel),
    /** Opens the bar the way the main process does: by saying so in the tab's state. */
    async show(find: FindState | null, tab = id) {
      bridge.patchTab(tab, { find });
      await fixture.whenStable();
    },
    /** Types, and waits for the count the mock finds for it: it comes one turn after the words are taken. */
    async type(text: string) {
      enter(band, text);
      await fixture.whenStable();
      await turn();
      await fixture.whenStable();
    },
    async press(key: string, shiftKey = false) {
      press(band, key, shiftKey);
      await fixture.whenStable();
    },
    /** A command from the main process. Its answer comes later, as over IPC: wait for it, then for the UI. */
    async command(command: CommandId, from: 'page' | 'ui' = 'ui') {
      bridge.emit('command', { id: command, from });
      await turn();
      await fixture.whenStable();
    },
  };
}

/** Types into the field: the whole text, as one change. */
function enter(band: HTMLElement, text: string): void {
  const field = band.querySelector('input') as HTMLInputElement;
  field.value = text;
  field.dispatchEvent(new Event('input'));
}

function press(band: HTMLElement, key: string, shiftKey = false): void {
  band
    .querySelector('input')
    ?.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true }));
}

/** What the live announcer has said last. */
const said = () => document.querySelector('.cdk-live-announcer-element')?.textContent;

describe('FindBand', () => {
  afterEach(() => vi.useRealTimers());

  it('takes no room and is no pane while the bar is closed', async () => {
    const { band, bar } = await render();

    expect(bar()).toBeNull();
    expect(band.classList.contains('find-band--open')).toBe(false);
    expect(band.hasAttribute('data-ori-pane')).toBe(false);
  });

  it('shows the active tab’s bar with its query and its count, as a pane', async () => {
    const { band, field, count, show } = await render();

    await show(found('tide', 2, 5));

    expect(field().value).toBe('tide');
    expect(count()).toBe('2 of 5');
    expect(band.getAttribute('data-ori-pane')).toBe('find');
    expect(band.classList.contains('find-band--open')).toBe(true);
  });

  it('leaves focus where it is when the bar comes with its tab', async () => {
    const { field, show } = await render();

    await show(found('tide', 2, 5));

    expect(document.activeElement).not.toBe(field());
  });

  it('searches for what is typed, and for an empty field too', async () => {
    const { id, field, count, sent, show, type } = await render();
    await show(found(''));

    await type('tide');
    expect(field().value).toBe('tide');
    expect(count()).toBe('1 of 3');

    await type('');
    expect(count()).toBe('');
    expect(sent('find:query')).toEqual([
      { id, query: 'tide' },
      { id, query: '' },
    ]);
  });

  it('keeps what was typed, and the count on show, while the state is still for the text before', async () => {
    const { bridge, band, field, count, show, type } = await render();
    await show(found(''));
    await type('t');
    expect(count()).toBe('1 of 3');

    // The main process has not taken the next letter yet: what it says is still about the first.
    vi.spyOn(bridge, 'invoke').mockResolvedValueOnce(undefined);
    enter(band, 'ti');
    field().setSelectionRange(1, 1);
    await show(found('t', 2, 9));

    expect(field().value).toBe('ti');
    expect(field().selectionStart).toBe(1);
    // "2 of 9" is not the count of "ti": what the bar showed stays until that count is in.
    expect(count()).toBe('1 of 3');

    await show(found('ti', 1, 4));
    expect(count()).toBe('1 of 4');
  });

  it('steps through the matches with Enter, Shift+Enter and the buttons', async () => {
    const { id, button, sent, show, press, stable } = await render();
    await show(found('tide', 1, 3));

    await press('Enter');
    await press('Enter', true);
    button('Next match').click();
    button('Previous match').click();
    await stable();

    expect(sent('find:step')).toEqual([
      { id, forward: true },
      { id, forward: false },
      { id, forward: true },
      { id, forward: false },
    ]);
  });

  it.each([
    { name: 'Next match', forward: true },
    { name: 'Previous match', forward: false },
  ])(
    'keeps focus on $name after a click, so the person can go on stepping',
    async ({ name, forward }) => {
      const { id, band, button, sent, show, stable } = await render();
      TestBed.inject(FocusHandOff); // after a click in the chrome it gives focus back to the page
      await show(found('tide', 1, 3));
      const target = button(name);

      target.dispatchEvent(new Event('pointerdown', { bubbles: true }));
      target.focus();
      target.dispatchEvent(new Event('pointerup', { bubbles: true }));
      target.click();
      // The hand-off makes up its mind one turn after the pointer is up.
      await new Promise((resolve) => setTimeout(resolve));
      await stable();

      expect(band.hasAttribute('data-ori-keeps-focus')).toBe(true);
      expect(sent('find:step')).toEqual([{ id, forward }]);
      expect(sent('focus:page')).toEqual([]);
      expect(document.activeElement).toBe(target);
    },
  );

  it('closes on Escape, then puts the person back in the page', async () => {
    const { id, bar, field, channels, sent, show, press } = await render();
    await show(found('tide', 1, 3));
    field().focus();
    const before = channels().length;

    await press('Escape');

    expect(channels().slice(before)).toEqual(['find:close', 'focus:page']);
    expect(sent('find:close')).toEqual([{ id }]);
    expect(bar()).toBeNull();
  });

  it('closes with the close button, then puts the person back in the page', async () => {
    const { bar, button, channels, show, stable } = await render();
    await show(found('tide', 1, 3));
    const before = channels().length;

    button('Close find bar').focus();
    button('Close find bar').click();
    await stable();

    expect(channels().slice(before)).toEqual(['find:close', 'focus:page']);
    expect(bar()).toBeNull();
  });

  describe('when the bar leaves on its own', () => {
    it('sends the keyboard into the page of the tab that became active', async () => {
      const { bridge, bar, field, sent, show, stable } = await render();
      const other = await bridge.invoke('tab:new', { url: 'http://radio.example/live' });
      await bridge.invoke('tab:activate', { id: 'mock-2' });
      await show(found('tide', 1, 3));
      field().focus();

      await bridge.invoke('tab:activate', { id: other });
      await stable();

      expect(bar()).toBeNull();
      expect(sent('focus:page')).toEqual([undefined]);
    });

    it('has the heading of what took the page’s place take the keyboard', async () => {
      const { bridge, id, bar, field, sent, show, stable } = await render();
      await show(found('tide', 1, 3));
      field().focus();

      bridge.patchTab(id, { content: { kind: 'crashed', reason: 'crashed' } });
      await stable();

      expect(bar()).toBeNull();
      expect(sent('focus:page')).toEqual([]);
      expect(TestBed.inject(PageLanding).owed()).toBe(id);
    });

    it('stays with the bar of the next tab when that tab has one', async () => {
      const { bridge, id, field, sent, show, stable } = await render();
      const other = await bridge.invoke('tab:new', { url: 'http://radio.example/live' });
      await show(found('radio', 2, 2), other);
      await bridge.invoke('tab:activate', { id });
      await show(found('tide', 1, 3));
      field().focus();

      await bridge.invoke('tab:activate', { id: other });
      await stable();

      expect(document.activeElement).toBe(field());
      expect(field().value).toBe('radio');
      expect(sent('focus:page')).toEqual([]);
    });

    it('leaves the keyboard where it is when it was not in the bar', async () => {
      const { bridge, bar, sent, show, stable } = await render();
      await show(found('tide', 1, 3));
      const elsewhere = document.body.appendChild(document.createElement('button'));
      elsewhere.focus();

      await bridge.invoke('tab:activate', { id: 'mock-1' });
      await stable();

      expect(bar()).toBeNull();
      expect(sent('focus:page')).toEqual([]);
      expect(TestBed.inject(PageLanding).owed()).toBeNull();
      expect(document.activeElement).toBe(elsewhere);
      elsewhere.remove();
    });
  });

  describe('the count while the answer is on its way', () => {
    it('is kept out of sight for a page that is still being searched', async () => {
      const { field, count, show } = await render();

      // The tab went to another page with the bar open: nothing is known about that page yet.
      await show(searching('tide'));

      expect(field().value).toBe('tide');
      expect(count()).toBeNull();
    });

    it('shows once the page has been searched, also when nothing was found', async () => {
      const { count, show } = await render();
      await show(searching('zebra'));

      await show(found('zebra'));
      expect(count()).toBe('No matches');

      await show(found('zebra', 1, 2));
      expect(count()).toBe('1 of 2');
    });

    it('stays as it was while the person types on, until the answer for the new text is in', async () => {
      const { band, id, bridge, count, show, stable } = await render();
      await show(found('tide', 2, 5));

      enter(band, 'tides');
      await stable();
      // The main process has the new text and is searching for it.
      expect(bridge.slice('tabs').tabs.find((tab) => tab.id === id)?.find).toEqual(
        searching('tides', 'query'),
      );
      expect(count()).toBe('2 of 5');

      await turn();
      await stable();
      expect(count()).toBe('1 of 3');
    });

    it('does not read “No matches” for the first letters of a word', async () => {
      const { band, count, show, stable } = await render();
      await show(found(''));

      enter(band, 't');
      await stable();
      expect(count()).toBeNull();

      await turn();
      await stable();
      expect(count()).toBe('1 of 3');
    });

    it('starts from nothing on another page, whatever the page before had', async () => {
      const { count, show } = await render();
      await show(found('tide', 2, 5));

      await show(searching('tide'));

      expect(count()).toBeNull();
    });
  });

  it('searches for the beginning of a text that is longer than the main process takes', async () => {
    const { id, field, count, sent, show, type } = await render();
    await show(found(''));
    const long = 'tide '.repeat(400);

    await type(long);

    expect(field().value).toBe(long);
    expect(sent('find:query')).toEqual([{ id, query: long.slice(0, 1024) }]);
    // The answer is for the text that was searched for, and it shows: the field is not "ahead" for good.
    expect(count()).toBe('1 of 3');
  });

  it('sends nothing more for a bar the person has closed', async () => {
    const { band, sent, show } = await render();
    await show(found('tide', 1, 3));

    // Escape closes the bar, and the browser then empties the search field before the bar is gone.
    press(band, 'Escape');
    enter(band, '');
    press(band, 'Enter');

    expect(sent('find:close')).toHaveLength(1);
    expect(sent('find:query')).toEqual([]);
    expect(sent('find:step')).toEqual([]);
  });

  describe('Find in page', () => {
    it('opens the bar and puts the caret in its field', async () => {
      const { id, field, sent, command } = await render();

      await command('find.open');

      expect(sent('find:open')).toEqual([{ id }]);
      expect(document.activeElement).toBe(field());
    });

    it('selects the text of a bar that is already open, without opening it again', async () => {
      const { field, sent, show, command } = await render();
      await show(found('tide', 1, 3));

      await command('find.open');

      expect(sent('find:open')).toEqual([]);
      expect(document.activeElement).toBe(field());
      expect([field().selectionStart, field().selectionEnd]).toEqual([0, 4]);
    });

    it('opens the bar again when it comes before the close has been answered', async () => {
      const { id, band, bar, field, sent, command, type } = await render();
      await command('find.open');
      await type('tide');

      // Escape, then Mod+F at once: the main process has not answered the close yet.
      press(band, 'Escape');
      await command('find.open');

      expect(sent('find:open')).toEqual([{ id }, { id }]);
      expect(bar()).not.toBeNull();
      expect(document.activeElement).toBe(field());
      await type('reef');
      expect(sent('find:query').at(-1)).toEqual({ id, query: 'reef' });
    });

    it('does nothing on a page that is not a web page', async () => {
      const { bridge, bar, sent, command } = await render();
      await bridge.invoke('tab:activate', { id: 'mock-1' });

      await command('find.open');
      await command('find.next');

      expect(sent('find:open')).toEqual([]);
      expect(bar()).toBeNull();
    });
  });

  describe('Find next and Find previous', () => {
    it('step when the bar is open with a query', async () => {
      const { id, sent, show, command } = await render();
      await show(found('tide', 1, 3));

      await command('find.next');
      await command('find.previous');

      expect(sent('find:step')).toEqual([
        { id, forward: true },
        { id, forward: false },
      ]);
      expect(sent('focus:page')).toEqual([]);
    });

    it('give focus back to the page when the shortcut was pressed there', async () => {
      const { channels, show, command } = await render();
      await show(found('tide', 1, 3));
      const before = channels().length;

      await command('find.next', 'page');

      expect(channels().slice(before)).toEqual(['find:step', 'focus:page']);
    });

    it('open the bar when it is closed', async () => {
      const { id, field, sent, command } = await render();

      await command('find.next');

      expect(sent('find:open')).toEqual([{ id }]);
      expect(sent('find:step')).toEqual([]);
      expect(document.activeElement).toBe(field());
    });

    it('go to the field when the bar is open without a query', async () => {
      const { field, sent, show, command } = await render();
      await show(found(''));

      await command('find.previous');

      expect(sent('find:step')).toEqual([]);
      expect(document.activeElement).toBe(field());
    });
  });

  it('follows the active tab: its bar or none, and the first tab’s query and count on the way back', async () => {
    const { bridge, id, bar, field, count, show, type, stable } = await render();
    const other = await bridge.invoke('tab:new', { url: 'http://radio.example/live' });
    await show(found('radio', 2, 2), other);
    await show(found(''), id);

    await bridge.invoke('tab:activate', { id });
    await stable();
    await type('tide');
    expect(count()).toBe('1 of 3');

    await bridge.invoke('tab:activate', { id: other });
    await stable();
    expect(field().value).toBe('radio');
    expect(count()).toBe('2 of 2');

    await bridge.invoke('tab:activate', { id: 'mock-1' });
    await stable();
    expect(bar()).toBeNull();

    await bridge.invoke('tab:activate', { id });
    await stable();
    expect(field().value).toBe('tide');
    expect(count()).toBe('1 of 3');
  });

  describe('announcing the count', () => {
    /** Lets `ms` pass. Change detection runs on timers too, so this is also what renders. */
    const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

    it('says the settled count once, not one count per letter', async () => {
      const { band, count, show } = await render();
      await show(found(''));
      vi.useFakeTimers();

      for (const text of ['t', 'ti', 'tid']) {
        enter(band, text);
        await pass(300);
        expect(said()).toBe('');
      }
      await pass(600);

      expect(count()).toBe('1 of 3');
      expect(said()).toBe(count());
      // The bar's own count would speak on every change: it is for the eye only.
      expect(band.querySelector('[role="status"]')?.getAttribute('aria-live')).toBe('off');
    });

    it('says “No matches” in words', async () => {
      const { bridge, id, band, count, show } = await render();
      await show(found(''));
      vi.useFakeTimers();

      enter(band, 'zebra');
      await pass(100);
      bridge.patchTab(id, { find: found('zebra') });
      await pass(900);

      expect(count()).toBe('No matches');
      expect(said()).toBe('No matches');
    });

    it('says nothing while the page is being searched, then what was found', async () => {
      const { bridge, id, band, count, show } = await render();
      await show(found(''));
      vi.useFakeTimers();

      // A page that takes its time: the main process has the words, and no answer for a while.
      vi.spyOn(bridge, 'invoke').mockResolvedValueOnce(undefined);
      enter(band, 'zebra');
      bridge.patchTab(id, { find: searching('zebra', 'query') });
      await pass(2000);
      expect(count()).toBeNull();
      expect(said()).toBe('');

      bridge.patchTab(id, { find: found('zebra') });
      await pass(900);
      expect(count()).toBe('No matches');
      expect(said()).toBe('No matches');
    });

    it('says where a step has landed', async () => {
      const { band, show } = await render();
      await show(found('tide', 1, 3));
      vi.useFakeTimers();

      press(band, 'Enter');
      await pass(900);

      expect(said()).toBe('2 of 3');
    });

    it('says nothing for a bar that only came back with its tab', async () => {
      const { bridge, id, band, show } = await render();
      await show(found(''));
      vi.useFakeTimers();
      enter(band, 'tide');
      await pass(900);
      expect(said()).toBe('1 of 3');

      await bridge.invoke('tab:activate', { id: 'mock-1' });
      await pass(100);
      await bridge.invoke('tab:activate', { id });
      bridge.patchTab(id, { find: found('tide', 3, 3) });
      await pass(2000);

      expect(said()).toBe('1 of 3');
    });
  });
});

describe('countsToShow', () => {
  const shown = (
    activeMatch: number,
    totalMatches: number,
    standing: ShownCounts['standing'] = 'answer',
  ): ShownCounts => ({ activeMatch, totalMatches, standing });
  const nothing = shown(0, 0, 'none');
  const kept = shown(2, 5, 'before');

  it('is the answer of the main process once it is in', () => {
    expect(countsToShow(found('tide', 2, 5), 'tide', null)).toEqual(shown(2, 5));
    expect(countsToShow(found('tide', 1, 9), 'tide', kept)).toEqual(shown(1, 9));
    expect(countsToShow(found('zebra'), 'zebra', kept)).toEqual(shown(0, 0));
  });

  it('is what the bar showed while the field is ahead of the main process', () => {
    expect(countsToShow(found('tide', 2, 5), 'tides', kept)).toBe(kept);
    // The answer to an earlier text is not the answer to this one.
    expect(countsToShow(found('t', 1, 9), 'tides', kept)).toBe(kept);
    expect(countsToShow(found('t', 1, 9), 'ti', null)).toEqual(nothing);
    // The tab went elsewhere meanwhile: the main process has not heard of the new text yet.
    expect(countsToShow(searching('tide', 'page'), 'tides', kept)).toBe(kept);
  });

  it('is what the bar showed while the main process searches for what was typed', () => {
    expect(countsToShow(searching('tides', 'query'), 'tides', kept)).toBe(kept);
    expect(countsToShow(searching('t', 'query'), 't', null)).toEqual(nothing);
  });

  it('is nothing while another page is searched: what the bar showed was the page before’s', () => {
    expect(countsToShow(searching('tide', 'page'), 'tide', kept)).toEqual(nothing);
    expect(countsToShow(searching('tide', 'page'), 'tide', null)).toEqual(nothing);
  });
});

describe('countsToKeep', () => {
  const answer: ShownCounts = { activeMatch: 2, totalMatches: 5, standing: 'answer' };
  const none: ShownCounts = { activeMatch: 0, totalMatches: 0, standing: 'answer' };

  it('keeps the count the bar showed for the text before', () => {
    expect(countsToKeep(answer, 'tide', 'tides')).toEqual({ ...answer, standing: 'before' });
  });

  it('keeps “No matches” too: it was an answer, and it stays on show', () => {
    expect(countsToKeep(none, 'zeb', 'zebr')).toEqual({ ...none, standing: 'before' });
  });

  it('goes on keeping what was kept, letter after letter', () => {
    const kept: ShownCounts = { ...answer, standing: 'before' };

    expect(countsToKeep(kept, 'tides', 'tidesw')).toEqual(kept);
  });

  it('keeps nothing where the bar showed no count', () => {
    // An empty field shows none, whatever the state says.
    expect(countsToKeep(none, '', 't')).toBeNull();
    // Nor does a field that has just been emptied.
    expect(countsToKeep(answer, 'tide', '')).toBeNull();
    expect(countsToKeep({ ...none, standing: 'none' }, 'tide', 'tides')).toBeNull();
  });
});
