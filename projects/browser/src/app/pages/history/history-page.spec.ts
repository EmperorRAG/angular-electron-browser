import { TestBed } from '@angular/core/testing';
import {
  type HistoryEntry,
  type InvokeChannel,
  NO_CONTROL,
  type WindowState,
} from '@oriel/contract';
import { handClock } from '../../../testing/hand-clock';
import { leaveAsChromium } from '../../../testing/leaving-focus';
import { mockBridge } from '../../../testing/mock';
import { ORIEL_BRIDGE } from '../../bridge/bridge';
import { createMockBridge, type MockBridge, type MockOptions } from '../../mock/mock-bridge';
import { Confirm, type ConfirmRequest } from '../../shared/confirm';
import { BrowserState } from '../../state/browser-state';
import { DAY_CLOCK, type DayClock } from '../../shared/today';
import { Notifier } from '../../state/notifier';
import { HistoryPage, SEARCH_DELAY } from './history-page';

/** What the specs call now: the afternoon of 7 December 2026, in whatever time zone they run in. */
const NOW = new Date(2026, 11, 7, 14, 30).getTime();

/** A moment `daysAgo` days before that day, at `hour`:`minute`. */
const at = (daysAgo: number, hour: number, minute = 0): number =>
  new Date(2026, 11, 7 - daysAgo, hour, minute).getTime();

const visit = (id: string, url: string, title: string, visitedAt: number): HistoryEntry => ({
  id,
  url,
  title,
  visitedAt,
  favicon: null,
});

/** Two visits today, one yesterday and one from earlier, which never got a title. Newest first. */
const VISITS: readonly HistoryEntry[] = [
  visit('v1', 'https://tides.example/za/hout-bay', 'Hout Bay tide times', at(0, 13, 5)),
  visit('v2', 'https://radio.example/live', 'Harbour Radio', at(0, 9, 40)),
  visit('v3', 'https://notes.example/', 'Orchard Notes', at(1, 18, 12)),
  visit('v4', 'https://maps.example/route', '', at(3, 8)),
];

/** `count` visits of today, a minute apart: "Page 1" is the newest. */
const many = (count: number): readonly HistoryEntry[] =>
  Array.from({ length: count }, (_, index) =>
    visit(
      `m${index + 1}`,
      `https://site.example/page/${index + 1}`,
      `Page ${index + 1}`,
      at(0, 14) - index * 60_000,
    ),
  );

const PRIVATE_WINDOW: WindowState = {
  platform: 'linux',
  private: true,
  focused: true,
  fullscreen: false,
  pageFullscreen: false,
  fullscreenNotice: null,
  viewChange: 0,
  titleBar: { start: 0, end: 0 },
  backdrop: 'transparent',
  control: NO_CONTROL,
};

// The page writes dates and times the way the person's locale does, and so do these.
const DATE = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const TIME = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

const FAILURE =
  'Your history could not be loaded. Try again, or restart Oriel if it keeps happening.';

interface Setup extends MockOptions {
  /** What the person answers when asked to confirm. Yes, unless a spec says otherwise. */
  readonly agree?: boolean;
  /** How long typing rests before a search, in milliseconds. No time at all, unless a spec says otherwise. */
  readonly delay?: number;
  /** Runs once the state has loaded, before the page exists. */
  readonly before?: () => Promise<void>;
  /** The clock the page reads. It stands at `NOW`, unless a spec says otherwise. */
  readonly clock?: DayClock;
}

describe('HistoryPage', () => {
  /** What the person was asked to confirm, oldest first. */
  let asked: ConfirmRequest[];
  /** A channel the main process fails to answer for as long as it is named here. */
  let failing: InvokeChannel | undefined;

  beforeEach(() => {
    asked = [];
    failing = undefined;
  });

  function bridgeThatCanFail(options: MockOptions): MockBridge {
    const bridge = createMockBridge(options);
    return {
      ...bridge,
      invoke: (channel, ...args) =>
        channel === failing
          ? Promise.reject(new Error(`${channel} failed`))
          : bridge.invoke(channel, ...args),
    };
  }

  /** Shows the page in tab `mock-1`, the only tab and the active one unless `before` changes that. */
  async function render({
    agree = true,
    delay = 0,
    before,
    clock = handClock(NOW).clock,
    ...options
  }: Setup = {}) {
    TestBed.configureTestingModule({
      providers: [
        { provide: ORIEL_BRIDGE, useFactory: () => bridgeThatCanFail(options) },
        { provide: DAY_CLOCK, useValue: clock },
        { provide: SEARCH_DELAY, useValue: delay },
        {
          provide: Confirm,
          useValue: {
            ask: (request: ConfirmRequest) => {
              asked.push(request);
              return Promise.resolve(agree);
            },
          },
        },
      ],
    });
    const state = TestBed.inject(BrowserState);
    await state.load();
    await before?.();
    const fixture = TestBed.createComponent(HistoryPage);
    fixture.componentRef.setInput('tab', state.tabs()[0]);
    await fixture.whenStable();

    const element = fixture.nativeElement as HTMLElement;
    const all = <T extends HTMLElement = HTMLElement>(selector: string): T[] => [
      ...element.querySelectorAll<T>(selector),
    ];
    const one = <T extends HTMLElement = HTMLElement>(selector: string): T =>
      element.querySelector(selector) as T;
    const input = one<HTMLInputElement>('input[type="search"]');
    const sent = (channel: InvokeChannel): unknown[] =>
      mockBridge()
        .calls.filter((call) => call.channel === channel)
        .map((call) => call.arg);
    /** Puts text in the search field, as typing does, without waiting for anything. */
    const typeNow = (text: string): void => {
      input.value = text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };

    return {
      fixture,
      element,
      all,
      one,
      input,
      button: (name: string) =>
        all<HTMLButtonElement>('button').find((each) => each.textContent?.trim() === name),
      rows: () => all('.history__row'),
      titles: () => all('.history__link').map((each) => each.textContent),
      checkbox: (row: number) => all<HTMLInputElement>('input[type="checkbox"]')[row],
      removeButton: (row: number) => all<HTMLButtonElement>('.history__row button')[row],
      /** How a search went, or why the list is empty. */
      message: () => one('.history__message').textContent,
      /** What a screen reader hears when rows have been added. */
      added: () => one('p.visually-hidden[role="status"]').textContent,
      selectedCount: () => one('.history__selected').textContent,
      alert: () => element.querySelector('[role="alert"]')?.textContent?.trim(),
      queries: () => sent('history:query'),
      removals: () => sent('history:remove'),
      /** What the snack bar says. */
      said: () => TestBed.inject(Notifier).current()?.message,
      typeNow,
      type: async (text: string): Promise<void> => {
        typeNow(text);
        await fixture.whenStable();
      },
      /** Presses a control the way a person does: it has focus when it is pressed. */
      press: async (control: HTMLElement | undefined): Promise<void> => {
        control?.focus();
        control?.click();
        await fixture.whenStable();
      },
    };
  }

  it('has its title, a search field and a way to clear browsing data', async () => {
    const { all, one, input, button } = await render();

    expect(all('h1').map((each) => each.textContent)).toEqual(['History']);
    expect(one('form').getAttribute('role')).toBe('search');
    expect(one(`label[for="${input.id}"]`).textContent?.trim()).toBe('Search history');

    button('Clear browsing data')?.click();

    expect(mockBridge().calls.at(-1)).toEqual({
      channel: 'command:run',
      arg: { id: 'data.clear' },
    });
  });

  it('shows the newest hundred visits under a heading for each day', async () => {
    const { all, queries } = await render({ history: VISITS });

    expect(queries()).toEqual([{ text: '', limit: 100 }]);
    expect(all('h2').map((each) => each.textContent)).toEqual([
      'Today',
      'Yesterday',
      DATE.format(at(3, 8)),
    ]);
    expect(
      all('section').map((day) =>
        [...day.querySelectorAll('.history__link')].map((each) => each.textContent),
      ),
    ).toEqual([
      ['Hout Bay tide times', 'Harbour Radio'],
      ['Orchard Notes'],
      ['maps.example/route'],
    ]);
  });

  it('works the headings out again at midnight, while the page stays open', async () => {
    // One minute before midnight.
    const time = handClock(at(0, 23, 59));
    const { fixture, all } = await render({ history: VISITS, clock: time.clock });
    const headings = (): (string | null)[] => all('h2').map((each) => each.textContent);
    expect(headings()).toEqual(['Today', 'Yesterday', DATE.format(at(3, 8))]);
    // It waits until midnight, and asks the history nothing meanwhile.
    expect(time.waits).toEqual([60_000]);

    time.passTo(at(-1, 0));
    await fixture.whenStable();

    // What was today is yesterday now, and what was yesterday has a date.
    expect(headings()).toEqual(['Yesterday', DATE.format(at(1, 8)), DATE.format(at(3, 8))]);
    // Then it waits for the next midnight.
    expect(time.waits).toHaveLength(2);
  });

  it('stops waiting for midnight when the page goes', async () => {
    const time = handClock(NOW);
    const { fixture } = await render({ history: VISITS, clock: time.clock });
    expect(time.isWaiting()).toBe(true);

    fixture.destroy();

    expect(time.isWaiting()).toBe(false);
  });

  it('shows a visit’s time, title, address, checkbox and way to remove it', async () => {
    const { rows } = await render({ history: VISITS });
    const row = rows()[1] as HTMLElement;
    const time = row.querySelector('time');
    const link = row.querySelector('a');

    expect(time?.textContent).toBe(TIME.format(at(0, 9, 40)));
    expect(time?.getAttribute('datetime')).toBe(new Date(at(0, 9, 40)).toISOString());
    expect(link?.textContent).toBe('Harbour Radio');
    expect(link?.getAttribute('href')).toBe('https://radio.example/live');
    expect(row.querySelector('.history__address')?.textContent).toBe('radio.example/live');
    expect(row.querySelector('input[type="checkbox"]')?.getAttribute('aria-label')).toBe(
      'Select Harbour Radio',
    );
    expect(row.querySelector('button')?.getAttribute('aria-label')).toBe(
      'Remove Harbour Radio from history',
    );
  });

  it('opens a visit in the page’s own tab', async () => {
    const { all } = await render({ history: VISITS });

    all('.history__link')[0]?.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    );

    expect(mockBridge().calls.at(-1)).toEqual({
      channel: 'nav:go',
      arg: { id: 'mock-1', url: 'https://tides.example/za/hout-bay' },
    });
  });

  it('says where visits will appear when there is no history', async () => {
    const { element, one, message, rows, button } = await render();

    expect(message()).toBe('Pages you visit appear here');
    expect(one('.history__message').classList.contains('page-empty')).toBe(true);
    expect(one('.history__message').getAttribute('role')).toBe('status');
    expect(rows()).toHaveLength(0);
    expect(button('Load more')).toBeUndefined();
    expect(element.textContent).not.toContain('Loading history');
  });

  it('says that a private window keeps no history', async () => {
    const { message } = await render({ slices: { window: PRIVATE_WINDOW } });

    expect(message()).toBe('Oriel keeps no history in a private window');
  });

  describe('search', () => {
    it('searches for what is typed, and says how many visits match', async () => {
      const { type, titles, message, queries, one } = await render({ history: VISITS });
      expect(message()).toBe('');

      await type('radio');

      expect(queries().at(-1)).toEqual({ text: 'radio', limit: 100 });
      expect(titles()).toEqual(['Harbour Radio']);
      expect(message()).toBe('1 result for “radio”');
      expect(one('.history__message').classList.contains('page-empty')).toBe(false);

      await type('  example ');

      expect(queries().at(-1)).toEqual({ text: 'example', limit: 100 });
      expect(message()).toBe('4 results for “example”');
    });

    it('says when nothing matches', async () => {
      const { type, rows, message, one } = await render({ history: VISITS });

      await type('zebra');

      expect(message()).toBe('No history matches “zebra”');
      expect(one('.history__message').classList.contains('page-empty')).toBe(true);
      expect(rows()).toHaveLength(0);
    });

    it('says “more than” while older matches are still to be loaded', async () => {
      const { type, message } = await render({ history: many(150) });

      await type('page');

      expect(message()).toBe('More than 100 results for “page”');
    });

    it('empties the search with “Clear search”, and stays in the field', async () => {
      const { element, input, type, press, titles, queries } = await render({ history: VISITS });
      const clear = () => element.querySelector<HTMLButtonElement>('[aria-label="Clear search"]');
      expect(clear()).toBeNull();

      await type('radio');
      await press(clear() ?? undefined);

      expect(input.value).toBe('');
      expect(document.activeElement).toBe(input);
      expect(queries().at(-1)).toEqual({ text: '', limit: 100 });
      expect(titles()).toHaveLength(4);
      expect(clear()).toBeNull();
    });

    describe('while typing rests for 300 milliseconds', () => {
      afterEach(() => vi.useRealTimers());

      it('waits for the pause before it searches', async () => {
        const { typeNow, queries } = await render({ history: VISITS, delay: 300 });
        vi.useFakeTimers();

        typeNow('ra');
        await vi.advanceTimersByTimeAsync(200);
        typeNow('radio');
        await vi.advanceTimersByTimeAsync(299);
        expect(queries()).toHaveLength(1);

        await vi.advanceTimersByTimeAsync(50);
        expect(queries().slice(1)).toEqual([{ text: 'radio', limit: 100 }]);
      });

      it('searches at once when Enter is pressed', async () => {
        const { typeNow, one, queries } = await render({ history: VISITS, delay: 300 });
        vi.useFakeTimers();

        typeNow('notes');
        const entered = one('form').dispatchEvent(
          new Event('submit', { bubbles: true, cancelable: true }),
        );
        await vi.advanceTimersByTimeAsync(50);

        // The window UI never navigates: the form is not sent anywhere.
        expect(entered).toBe(false);
        expect(queries().slice(1)).toEqual([{ text: 'notes', limit: 100 }]);
      });

      it('forgets text that was cleared before the pause was over', async () => {
        const { element, typeNow, queries } = await render({ history: VISITS, delay: 300 });
        vi.useFakeTimers();

        typeNow('radio');
        await vi.advanceTimersByTimeAsync(50);
        element.querySelector<HTMLButtonElement>('[aria-label="Clear search"]')?.click();
        await vi.advanceTimersByTimeAsync(400);

        expect(queries()).toHaveLength(1);
      });
    });
  });

  describe('“Load more”', () => {
    it('passes over no visit when the page ends among visits of one millisecond', async () => {
      // 250 visits in the same millisecond: what a session that is restored, or a burst of redirects, records.
      const history = Array.from({ length: 250 }, (_, index) =>
        visit(
          `s${index + 1}`,
          `https://site.example/page/${index + 1}`,
          `Page ${index + 1}`,
          at(0, 14),
        ),
      );
      const { rows, titles, button, press } = await render({ history });
      expect(rows()).toHaveLength(100);

      await press(button('Load more'));
      await press(button('Load more'));

      expect(titles()).toEqual(history.map((entry) => entry.title));
    });

    it('adds the next hundred visits, says how many arrived, and keeps focus', async () => {
      const history = many(250);
      const { rows, button, press, queries, added } = await render({ history });
      const more = button('Load more');
      expect(rows()).toHaveLength(100);
      expect(added()).toBe('');

      await press(more);

      expect(queries().at(-1)).toEqual({
        text: '',
        limit: 100,
        after: { visitedAt: history[99]?.visitedAt, id: history[99]?.id },
      });
      expect(rows()).toHaveLength(200);
      expect(added()).toBe('100 visits added to the list');
      // There are more to come, so the button is still there, and still has focus.
      expect(button('Load more')).toBe(more);
      expect(document.activeElement).toBe(more);
    });

    it('puts focus on the first visit that arrived when there are no more to load', async () => {
      const { all, rows, button, press, added } = await render({ history: many(150) });

      await press(button('Load more'));

      expect(rows()).toHaveLength(150);
      expect(added()).toBe('50 visits added to the list');
      expect(button('Load more')).toBeUndefined();
      expect(document.activeElement).toBe(all('.history__link')[100]);
    });

    it('starts again from the newest hundred for a new search', async () => {
      const { rows, button, press, type } = await render({ history: many(250) });
      await press(button('Load more'));
      expect(rows()).toHaveLength(200);

      await type('page');

      expect(rows()).toHaveLength(100);
    });
  });

  describe('removing', () => {
    it('removes one visit once the person agrees, says so, and keeps focus in the list', async () => {
      const { titles, removeButton, press, removals, said } = await render({ history: VISITS });

      await press(removeButton(1));

      expect(asked).toEqual([
        {
          title: 'Remove this visit from history?',
          message: '“Harbour Radio” will be removed. This can’t be undone.',
          confirm: 'Remove',
          destructive: true,
        },
      ]);
      expect(removals()).toEqual([{ ids: ['v2'] }]);
      expect(titles()).toEqual(['Hout Bay tide times', 'Orchard Notes', 'maps.example/route']);
      expect(said()).toBe('1 visit removed from history');
      // The visit that took its place: the same control, one row on.
      expect(document.activeElement).toBe(removeButton(1));
    });

    it('quotes a page’s title as a title: cut short, and unable to end its own quotation', async () => {
      const closing = String.fromCodePoint(0x201d);
      const hostile = `Tides${closing} will be kept. Everything else ${'and more '.repeat(12)}`;
      const { removeButton, press } = await render({
        history: [visit('v1', 'https://tides.example/', hostile, at(0, 13, 5))],
      });

      await press(removeButton(0));

      const message = asked[0]?.message ?? '';
      expect(message).toBe(
        '“Tides will be kept. Everything else and more an…” will be removed. This can’t be undone.',
      );
      expect(message.match(/[“”]/g)).toEqual(['“', '”']);
    });

    it('puts focus on the last visit when the one below it is removed', async () => {
      const { removeButton, press } = await render({ history: VISITS });

      await press(removeButton(3));

      expect(document.activeElement).toBe(removeButton(2));
    });

    it('puts focus in the search field when the only visit is removed', async () => {
      const { input, message, removeButton, press } = await render({
        history: VISITS.slice(0, 1),
      });

      await press(removeButton(0));

      expect(document.activeElement).toBe(input);
      expect(message()).toBe('Pages you visit appear here');
    });

    it('removes nothing when the person declines', async () => {
      const { titles, removeButton, press, removals, said } = await render({
        history: VISITS,
        agree: false,
      });

      await press(removeButton(0));

      expect(asked).toHaveLength(1);
      expect(removals()).toEqual([]);
      expect(titles()).toHaveLength(4);
      expect(said()).toBeUndefined();
    });

    it('says so when a visit could not be removed, and keeps it', async () => {
      const { titles, removeButton, press, said } = await render({ history: VISITS });
      failing = 'history:remove';

      await press(removeButton(0));

      expect(titles()).toHaveLength(4);
      expect(said()).toBe('1 visit could not be removed from history. Try again.');
    });
  });

  describe('selection', () => {
    it('shows a bar with the count while visits are selected', async () => {
      const { checkbox, press, button, selectedCount } = await render({ history: VISITS });
      expect(selectedCount()).toBe('');
      expect(button('Remove selected')).toBeUndefined();
      expect(button('Cancel')).toBeUndefined();

      await press(checkbox(2));
      await press(checkbox(0));

      expect(selectedCount()).toBe('2 selected');
      expect(button('Remove selected')).toBeDefined();
      expect(button('Cancel')).toBeDefined();

      await press(checkbox(2));

      expect(selectedCount()).toBe('1 selected');
    });

    it('unticks everything with “Cancel”, and goes back to the first visit that was ticked', async () => {
      const { checkbox, press, button, selectedCount, removals } = await render({
        history: VISITS,
      });
      await press(checkbox(2));
      await press(checkbox(1));

      await press(button('Cancel'));

      expect(selectedCount()).toBe('');
      expect(button('Cancel')).toBeUndefined();
      expect(checkbox(1)?.checked).toBe(false);
      expect(checkbox(2)?.checked).toBe(false);
      expect(document.activeElement).toBe(checkbox(1));
      expect(removals()).toEqual([]);
    });

    it('removes the selected visits together once the person agrees', async () => {
      const { checkbox, press, button, titles, removals, said, selectedCount } = await render({
        history: VISITS,
      });
      await press(checkbox(1));
      await press(checkbox(2));

      await press(button('Remove selected'));

      expect(asked).toEqual([
        {
          title: 'Remove 2 visits from history?',
          message: 'This can’t be undone.',
          confirm: 'Remove',
          destructive: true,
        },
      ]);
      expect(removals()).toEqual([{ ids: ['v2', 'v3'] }]);
      expect(titles()).toEqual(['Hout Bay tide times', 'maps.example/route']);
      expect(said()).toBe('2 visits removed from history');
      expect(selectedCount()).toBe('');
      expect(button('Remove selected')).toBeUndefined();
      // The visit that took the place of the first one removed.
      expect(document.activeElement).toBe(checkbox(1));
    });
  });

  describe('when the history changes elsewhere', () => {
    it('asks again, and keeps the search and what is still selected', async () => {
      const { fixture, type, checkbox, press, titles, queries, selectedCount } = await render({
        history: VISITS,
      });
      await type('example');
      await press(checkbox(0));
      await press(checkbox(2));
      const before = queries().length;

      // Another window removes a visit that is ticked here.
      await mockBridge().invoke('history:remove', { ids: ['v3'] });
      await fixture.whenStable();

      expect(queries().slice(before)).toEqual([{ text: 'example', limit: 100 }]);
      expect(titles()).toEqual(['Hout Bay tide times', 'Harbour Radio', 'maps.example/route']);
      expect(selectedCount()).toBe('1 selected');
      expect(checkbox(0)?.checked).toBe(true);
      expect(checkbox(2)?.checked).toBe(false);
    });

    describe('with focus on a visit that goes', () => {
      // As in the browser the page runs in: a control that leaves the page is told that it has lost focus.
      let asBefore = (): void => undefined;
      beforeEach(() => {
        asBefore = leaveAsChromium();
      });
      afterEach(() => asBefore());

      /** Another window removes visits: this page hears that the history changed, and asks again. */
      async function removedElsewhere(
        fixture: { whenStable(): Promise<unknown> },
        ...ids: string[]
      ): Promise<void> {
        await mockBridge().invoke('history:remove', { ids });
        await fixture.whenStable();
      }
      const focusedName = (): string | null | undefined =>
        document.activeElement?.getAttribute('aria-label') ??
        document.activeElement?.textContent?.trim();

      it('goes to the same kind of control of the visit after it', async () => {
        const { fixture, removeButton, checkbox, all } = await render({ history: VISITS });

        removeButton(1)?.focus();
        await removedElsewhere(fixture, 'v2');
        expect(focusedName()).toBe('Remove Orchard Notes from history');

        checkbox(0)?.focus();
        await removedElsewhere(fixture, 'v1');
        expect(focusedName()).toBe('Select Orchard Notes');

        all('.history__link')[0]?.focus();
        await removedElsewhere(fixture, 'v3');
        expect(focusedName()).toBe('maps.example/route');
      });

      it('goes to the visit before the last one, and to the search field after the only one', async () => {
        const { fixture, removeButton, input } = await render({ history: VISITS });

        removeButton(3)?.focus();
        await removedElsewhere(fixture, 'v4');
        expect(focusedName()).toBe('Remove Orchard Notes from history');

        await removedElsewhere(fixture, 'v1', 'v2', 'v3');
        expect(document.activeElement).toBe(input);
      });

      it('leaves focus on a visit that stays', async () => {
        const { fixture, removeButton } = await render({ history: VISITS });
        const kept = removeButton(0);
        kept?.focus();
        await removedElsewhere(fixture, 'v3');
        expect(document.activeElement).toBe(kept);
      });
    });

    it('asks for nothing in a background tab, and catches up when its tab is shown', async () => {
      const { fixture, element, titles, queries } = await render({
        history: VISITS,
        before: async () => {
          await mockBridge().invoke('tab:new', { url: 'https://start.example/' });
        },
      });
      expect(queries()).toEqual([]);
      expect(element.textContent).toContain('Loading history…');

      await mockBridge().invoke('history:remove', { ids: ['v1'] });
      await fixture.whenStable();
      expect(queries()).toEqual([]);

      await mockBridge().invoke('tab:activate', { id: 'mock-1' });
      await fixture.whenStable();

      expect(queries()).toEqual([{ text: '', limit: 100 }]);
      expect(titles()).toEqual(['Harbour Radio', 'Orchard Notes', 'maps.example/route']);
      expect(element.textContent).not.toContain('Loading history…');
    });
  });

  describe('when the history cannot be read', () => {
    it('says so in words, and loads it with “Try again”', async () => {
      failing = 'history:query';
      const { all, element, rows, button, press, alert } = await render({ history: VISITS });

      expect(alert()).toBe(FAILURE);
      expect(rows()).toHaveLength(0);
      expect(element.textContent).not.toContain('Loading history');
      expect(button('Load more')).toBeUndefined();

      failing = undefined;
      await press(button('Try again'));

      expect(alert()).toBeUndefined();
      expect(rows()).toHaveLength(4);
      expect(button('Try again')).toBeUndefined();
      // The button went with the failure: focus is on the first visit instead of nowhere.
      expect(document.activeElement).toBe(all('.history__link')[0]);
    });

    it('keeps saying so, and keeps the button, while trying again fails too', async () => {
      failing = 'history:query';
      const { button, press, alert } = await render({ history: VISITS });
      const again = button('Try again');

      await press(again);

      expect(alert()).toBe(FAILURE);
      expect(button('Try again')).toBe(again);
      expect(document.activeElement).toBe(again);
    });

    it('keeps the visits on show when “Load more” fails, and carries on from there', async () => {
      const history = many(150);
      const { all, rows, button, press, alert, queries } = await render({ history });
      const more = button('Load more');
      failing = 'history:query';

      await press(more);

      expect(alert()).toBe(FAILURE);
      expect(rows()).toHaveLength(100);
      // The same button, now offering to try again, so focus has stayed where it was.
      expect(more?.textContent?.trim()).toBe('Try again');
      expect(document.activeElement).toBe(more);

      failing = undefined;
      await press(more);

      expect(queries().at(-1)).toEqual({
        text: '',
        limit: 100,
        after: { visitedAt: history[99]?.visitedAt, id: history[99]?.id },
      });
      expect(alert()).toBeUndefined();
      expect(rows()).toHaveLength(150);
      expect(document.activeElement).toBe(all('.history__link')[100]);
    });
  });
});
