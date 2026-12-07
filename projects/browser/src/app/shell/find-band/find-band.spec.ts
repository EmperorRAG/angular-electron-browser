import { TestBed } from '@angular/core/testing';
import type { CommandId, FindState, InvokeChannel } from '@oriel/contract';
import { mockBridge } from '../../../testing/mock';
import { FocusHandOff } from '../../focus/hand-off';
import { BrowserState } from '../../state/browser-state';
import { FindBand } from './find-band';

const PAGE = 'https://tides.example/za/hout-bay';
const found = (query: string, activeMatch = 0, totalMatches = 0): FindState => ({
  query,
  activeMatch,
  totalMatches,
});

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
    count: () => band.querySelector('[role="status"]')?.textContent?.trim(),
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
    async type(text: string) {
      enter(band, text);
      await fixture.whenStable();
    },
    async press(key: string, shiftKey = false) {
      press(band, key, shiftKey);
      await fixture.whenStable();
    },
    /** A command from the main process. Its answer comes later, as over IPC: wait for it, then for the UI. */
    async command(command: CommandId, from: 'page' | 'ui' = 'ui') {
      bridge.emit('command', { id: command, from });
      await new Promise((resolve) => setTimeout(resolve));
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

  it('keeps what was typed when the answer to an earlier keystroke arrives', async () => {
    const { field, count, show, type } = await render();
    await show(found(''));
    await type('ti');
    field().setSelectionRange(1, 1);

    // The main process answers the first letter only now.
    await show(found('t', 1, 9));

    expect(field().value).toBe('ti');
    expect(field().selectionStart).toBe(1);
    expect(count()).toBe('1 of 9');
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
    const { id, bar, channels, sent, show, press } = await render();
    await show(found('tide', 1, 3));
    const before = channels().length;

    await press('Escape');

    expect(channels().slice(before)).toEqual(['find:close', 'focus:page']);
    expect(sent('find:close')).toEqual([{ id }]);
    expect(bar()).toBeNull();
  });

  it('closes with the close button', async () => {
    const { bar, button, channels, show, stable } = await render();
    await show(found('tide', 1, 3));
    const before = channels().length;

    button('Close find bar').click();
    await stable();

    expect(channels().slice(before)).toEqual(['find:close', 'focus:page']);
    expect(bar()).toBeNull();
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
