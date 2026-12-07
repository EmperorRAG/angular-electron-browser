import { TestBed } from '@angular/core/testing';
import type { DownloadState } from '@oriel/contract';
import { handClock } from '../../../testing/hand-clock';
import { leaveAsChromium } from '../../../testing/leaving-focus';
import { mockBridge } from '../../../testing/mock';
import { Confirm, type ConfirmRequest } from '../../shared/confirm';
import { DAY_CLOCK, type DayClock } from '../../shared/today';
import { Notifier } from '../../state/notifier';
import {
  descriptionOf,
  field,
  loadState,
  named,
  nameOf,
  NO_MOTION,
  pauseTyping,
  recordAnnouncements,
  refuse,
  sent,
  settle,
  textOf,
  type,
} from '../bookmarks/page-testing';
import { DownloadsPage } from './downloads-page';

/** A moment in local time, so the spec means the same days in every time zone. */
function at(day: number, hour: number, minute = 0): number {
  return new Date(2026, 11, day, hour, minute).getTime();
}

const NOW = at(7, 12);

function download(
  patch: Partial<DownloadState> & Pick<DownloadState, 'id' | 'fileName'>,
): DownloadState {
  return {
    url: `https://files.example/${patch.fileName}`,
    state: 'complete',
    receivedBytes: 1_000,
    totalBytes: 1_000,
    startedAt: at(7, 9),
    bytesPerSecond: 0,
    risky: false,
    ...patch,
  };
}

const TABLES = download({
  id: 'd1',
  fileName: 'tide-tables.pdf',
  url: 'https://tides.example/files/tide-tables.pdf',
  state: 'in-progress',
  receivedBytes: 400,
  startedAt: at(7, 11, 58),
  bytesPerSecond: 100,
});
const SHEET = download({
  id: 'd2',
  fileName: 'cheatsheet.png',
  url: 'https://docs.example/assets/cheatsheet.png',
  state: 'paused',
  receivedBytes: 200,
  startedAt: at(7, 11, 55),
});
const SCHEDULE = download({
  id: 'd3',
  fileName: 'schedule.csv',
  url: 'https://radio.example/schedule.csv',
  startedAt: at(7, 9),
});
const SETUP = download({
  id: 'd4',
  fileName: 'notes-setup.dmg',
  url: 'https://notes.example/download/notes-setup.dmg',
  startedAt: at(6, 23, 30),
  risky: true,
});
const MAP = download({
  id: 'd5',
  fileName: 'lighthouse-map.zip',
  url: 'https://walks.example/maps/lighthouse-map.zip',
  state: 'failed',
  receivedBytes: 100,
  error: 'The connection was lost.',
  startedAt: at(2, 10),
});
/** As the main process lists them: newest first. */
const DOWNLOADS: readonly DownloadState[] = [TABLES, SHEET, SCHEDULE, SETUP, MAP];

/** The list with one download changed, as the main process sends it when a download moves on. */
function changed(id: string, patch: Partial<DownloadState>): readonly DownloadState[] {
  return DOWNLOADS.map((each) => (each.id === id ? { ...each, ...patch } : each));
}

/** Answers the page's questions the way a spec says, and keeps what was asked. */
function answering(goAhead: boolean, meanwhile?: () => void) {
  const asked: ConfirmRequest[] = [];
  const confirm: Pick<Confirm, 'ask'> = {
    ask: (request) => {
      asked.push(request);
      meanwhile?.();
      return Promise.resolve(goAhead);
    },
  };
  return { asked, provider: { provide: Confirm, useValue: confirm } };
}

interface Setting {
  /** What the person answers when the page asks before going ahead. */
  readonly goAhead?: boolean;
  /** The clock the page reads. */
  readonly clock?: DayClock;
  /** What happens while the page waits for the person's answer. */
  readonly meanwhile?: () => void;
}

async function render(
  items: readonly DownloadState[] = DOWNLOADS,
  { goAhead = true, clock = handClock(NOW).clock, meanwhile }: Setting = {},
) {
  const announcements = recordAnnouncements();
  const answers = answering(goAhead, meanwhile);
  TestBed.configureTestingModule({
    providers: [
      NO_MOTION,
      announcements.provider,
      answers.provider,
      { provide: DAY_CLOCK, useValue: clock },
    ],
  });
  const tab = await loadState();
  mockBridge().set('downloads', { items });
  const fixture = TestBed.createComponent(DownloadsPage);
  fixture.componentRef.setInput('tab', tab);
  await settle(fixture);
  return {
    fixture,
    page: fixture.nativeElement as HTMLElement,
    tab,
    said: announcements.said,
    asked: answers.asked,
    notifier: TestBed.inject(Notifier),
  };
}

function entry(page: HTMLElement, id: string): HTMLElement {
  const found = page.querySelector<HTMLElement>(`[data-ori-entry="${id}"]`);
  if (!found) {
    throw new Error(`The download ${id} is not on the page`);
  }
  return found;
}

/** The file names on the page, in order. */
function names(root: ParentNode): readonly string[] {
  return [...root.querySelectorAll('.ori-download-item__name')].map(textOf);
}

function search(page: HTMLElement): HTMLInputElement {
  return field(page, 'Search downloads');
}

function focused(): string {
  const active = document.activeElement;
  return active ? nameOf(active) : '';
}

/** Presses a button the way a keyboard does: with focus on it. */
function press(button: HTMLElement): void {
  button.focus();
  button.click();
}

describe('DownloadsPage', () => {
  describe('the list', () => {
    it('puts the downloads under a heading per day, newest first', async () => {
      const { page } = await render();
      expect(textOf(page.querySelector('h1'))).toBe('Downloads');

      const date = new Intl.DateTimeFormat(undefined, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }).format(at(2, 0));
      expect([...page.querySelectorAll('h2')].map(textOf)).toEqual(['Today', 'Yesterday', date]);
      expect([...page.querySelectorAll('ul')].map(names)).toEqual([
        ['tide-tables.pdf', 'cheatsheet.png', 'schedule.csv'],
        ['notes-setup.dmg'],
        ['lighthouse-map.zip'],
      ]);
    });

    it('puts the newest first even when the main process lists them otherwise', async () => {
      const { page } = await render([MAP, SCHEDULE, TABLES]);
      expect(names(page)).toEqual(['tide-tables.pdf', 'schedule.csv', 'lighthouse-map.zip']);
    });

    it('names each list by its day, and makes each download one list item', async () => {
      const { page } = await render();
      for (const list of page.querySelectorAll('ul')) {
        const heading = document.getElementById(list.getAttribute('aria-labelledby') ?? '');
        expect(heading?.tagName).toBe('H2');
        expect(heading?.parentElement).toBe(list.parentElement);
      }
      const today = page.querySelector('ul');
      expect(textOf(document.getElementById(today?.getAttribute('aria-labelledby') ?? ''))).toBe(
        'Today',
      );
      // The entry is the list item, so the library's item inside it is not a second one.
      expect(today?.querySelectorAll(':scope > li')).toHaveLength(3);
      expect(today?.querySelectorAll('[role=listitem]')).toHaveLength(0);
      expect(today?.querySelector('ori-download-item')?.getAttribute('role')).toBe('none');
    });

    it('follows the main process when the downloads change there', async () => {
      const { fixture, page } = await render();
      mockBridge().set('downloads', { items: [SCHEDULE] });
      await settle(fixture);
      expect(names(page)).toEqual(['schedule.csv']);
      expect([...page.querySelectorAll('h2')].map(textOf)).toEqual(['Today']);
    });

    it('works the headings out again at midnight', async () => {
      const time = handClock(at(7, 23, 59));
      const { fixture, page } = await render([SCHEDULE, SETUP], { clock: time.clock });
      expect([...page.querySelectorAll('h2')].map(textOf)).toEqual(['Today', 'Yesterday']);
      // It waits until midnight, one minute away.
      expect(time.waits).toEqual([60_000]);

      time.passTo(at(8, 0, 0));
      await settle(fixture);
      const [yesterday, before] = [...page.querySelectorAll('h2')].map(textOf);
      expect(yesterday).toBe('Yesterday');
      expect(before).toContain('2026');
      expect(names(page)).toEqual(['schedule.csv', 'notes-setup.dmg']);
      // Then it waits for the next one.
      expect(time.waits).toHaveLength(2);
    });

    it('never asks to be woken at once, whatever the clock says', async () => {
      // A tenth of a second before midnight.
      const time = handClock(at(8, 0) - 100);
      await render([SCHEDULE], { clock: time.clock });
      expect(time.waits).toEqual([60_000]);
    });

    it('says where files will appear when there are none', async () => {
      const { page } = await render([]);
      expect(textOf(page.querySelector('.page-empty'))).toBe('Files you download appear here');
      expect(page.querySelector('ul')).toBeNull();
    });
  });

  describe('where a download came from', () => {
    it('shows the address as people read it, as a link that opens it in this tab', async () => {
      const { page, tab } = await render();
      const link = named(entry(page, 'd3'), 'a', 'radio.example/schedule.csv');
      expect(link.getAttribute('href')).toBe('https://radio.example/schedule.csv');
      expect(textOf(link.parentElement)).toBe('From radio.example/schedule.csv');

      link.click();
      expect(sent('nav:go')).toEqual([{ id: tab.id, url: 'https://radio.example/schedule.csv' }]);
    });

    it('has no link for a file that a page made itself', async () => {
      const made = download({
        id: 'd9',
        fileName: 'export.csv',
        url: 'blob:https://radio.example/0b1c',
      });
      const { page } = await render([made]);
      expect(entry(page, 'd9').querySelector('a')).toBeNull();
      expect(named(entry(page, 'd9'), 'button', 'Remove from list: export.csv')).toBeTruthy();
    });
  });

  describe("the item's own buttons", () => {
    it.each([
      ['Pause tide-tables.pdf', 'downloads:pause', 'd1', 'Resume tide-tables.pdf'],
      ['Cancel tide-tables.pdf', 'downloads:cancel', 'd1', 'Retry tide-tables.pdf'],
      ['Resume cheatsheet.png', 'downloads:resume', 'd2', 'Pause cheatsheet.png'],
      ['Retry lighthouse-map.zip', 'downloads:retry', 'd5', 'Pause lighthouse-map.zip'],
    ] as const)(
      '"%s" asks the main process on %s and goes to the button that takes its place',
      async (button, channel, id, next) => {
        const { fixture, page } = await render();
        press(named(page, 'button', button));
        await settle(fixture);
        expect(sent(channel)).toEqual([{ id }]);
        expect(focused()).toBe(next);
      },
    );

    it('opens a finished file from its name, and shows it in its folder', async () => {
      const { fixture, page } = await render();
      named(entry(page, 'd3'), 'button', 'schedule.csv').click();
      named(page, 'button', 'Show schedule.csv in folder').click();
      await settle(fixture);
      expect(sent('downloads:open')).toEqual([{ id: 'd3' }]);
      expect(sent('downloads:show')).toEqual([{ id: 'd3' }]);
    });

    it('leaves focus alone when the person has moved on before the answer came', async () => {
      const { fixture, page } = await render();
      press(named(page, 'button', 'Pause tide-tables.pdf'));
      search(page).focus();
      await settle(fixture);
      expect(sent('downloads:pause')).toEqual([{ id: 'd1' }]);
      expect(document.activeElement).toBe(search(page));
    });

    it('says so when the main process refuses', async () => {
      const { fixture, page, notifier } = await render();
      refuse('downloads:pause');
      press(named(page, 'button', 'Pause tide-tables.pdf'));
      await settle(fixture);
      expect(notifier.current()?.message).toBe('“tide-tables.pdf” was not paused. Try again.');
      expect(focused()).toBe('Pause tide-tables.pdf');
    });

    it('lets the item announce a download that finishes or fails while the page shows', async () => {
      const { fixture, page } = await render();
      const item = entry(page, 'd1').querySelector('ori-download-item');
      const status = item?.querySelector('[role=status]');
      expect(textOf(status)).toBe('');

      mockBridge().set('downloads', {
        items: changed('d1', { state: 'complete', receivedBytes: 1_000 }),
      });
      await settle(fixture);
      // The same element, so its status region changed instead of arriving with its words already in it.
      expect(entry(page, 'd1').querySelector('ori-download-item')).toBe(item);
      expect(textOf(status)).toBe('Download complete: tide-tables.pdf');

      mockBridge().set('downloads', {
        items: changed('d2', { state: 'failed', error: 'The disk is full.' }),
      });
      await settle(fixture);
      expect(textOf(entry(page, 'd2').querySelector('[role=status]'))).toBe(
        'Download failed: cheatsheet.png. The disk is full.',
      );
    });
  });

  describe('focus, when the list changes without the page asking', () => {
    // As in the browser the page runs in: a button that leaves the page is told that it has lost focus.
    let asBefore = (): void => undefined;
    beforeEach(() => {
      asBefore = leaveAsChromium();
    });
    afterEach(() => asBefore());

    /** The main process sends the list again, as it does when a download moves on or the list is changed. */
    async function listNow(
      fixture: { whenStable(): Promise<unknown> },
      items: readonly DownloadState[],
    ): Promise<void> {
      mockBridge().set('downloads', { items });
      await settle(fixture);
    }

    it('stays with a download that finishes while one of its buttons has focus', async () => {
      const { fixture, page } = await render();
      named(page, 'button', 'Cancel tide-tables.pdf').focus();
      await listNow(fixture, changed('d1', { state: 'complete', receivedBytes: 1_000 }));
      // Not the file's name, which comes first and opens the file.
      expect(focused()).toBe('Show tide-tables.pdf in folder');
    });

    it('stays with a download that fails', async () => {
      const { fixture, page } = await render();
      named(page, 'button', 'Resume cheatsheet.png').focus();
      await listNow(fixture, changed('d2', { state: 'failed', error: 'The disk is full.' }));
      expect(focused()).toBe('Retry cheatsheet.png');
    });

    it('goes to the next download when the one with focus is removed elsewhere', async () => {
      const { fixture, page } = await render();
      named(page, 'button', 'Remove from list: schedule.csv').focus();
      await listNow(
        fixture,
        DOWNLOADS.filter((each) => each.id !== 'd3'),
      );
      expect(focused()).toBe('Remove from list: notes-setup.dmg');
    });

    it('goes to the first of the next download’s own buttons from one of the item’s', async () => {
      const { fixture, page } = await render();
      named(page, 'button', 'Cancel tide-tables.pdf').focus();
      await listNow(
        fixture,
        DOWNLOADS.filter((each) => each.id !== 'd1'),
      );
      expect(focused()).toBe('Resume cheatsheet.png');
    });

    it('goes to the one before from the last, and to the search field when the list is cleared', async () => {
      const { fixture, page } = await render();
      named(page, 'button', 'Retry lighthouse-map.zip').focus();
      await listNow(
        fixture,
        DOWNLOADS.filter((each) => each.id !== 'd5'),
      );
      expect(focused()).toBe('Show notes-setup.dmg in folder');

      await listNow(fixture, []);
      expect(document.activeElement).toBe(search(page));
    });

    it('leaves focus on a download that did not change', async () => {
      const { fixture, page } = await render();
      const remove = named(page, 'button', 'Remove from list: schedule.csv');
      remove.focus();
      await listNow(fixture, changed('d1', { state: 'complete', receivedBytes: 1_000 }));
      expect(document.activeElement).toBe(remove);
    });

    it('takes no focus that the person has let go of', async () => {
      const { fixture, page } = await render();
      const pause = named(page, 'button', 'Pause tide-tables.pdf');
      pause.focus();
      pause.blur();
      await listNow(fixture, changed('d1', { state: 'complete', receivedBytes: 1_000 }));
      expect(document.activeElement).toBe(document.body);
    });
  });

  describe('removing from the list', () => {
    it('names the file, and says what happens to it', async () => {
      const { page } = await render();
      const finished = named(page, 'button', 'Remove from list: schedule.csv');
      expect(textOf(finished)).toBe('Remove from list');
      expect(descriptionOf(finished)).toBe('The file stays on your computer');

      const running = named(page, 'button', 'Remove from list: tide-tables.pdf');
      expect(descriptionOf(running)).toBe('Cancels the download first');

      const failed = named(page, 'button', 'Remove from list: lighthouse-map.zip');
      expect(descriptionOf(failed)).toBe('');
    });

    it('takes a finished download off the list at once and goes to the next one', async () => {
      const { fixture, page, said, asked } = await render();
      press(named(page, 'button', 'Remove from list: schedule.csv'));
      await settle(fixture);

      expect(asked).toEqual([]);
      expect(sent('downloads:remove')).toEqual([{ id: 'd3' }]);
      expect(names(page)).not.toContain('schedule.csv');
      expect(focused()).toBe('Remove from list: notes-setup.dmg');
      expect(said).toEqual(['“schedule.csv” removed from the list']);
    });

    it('goes to the one before when the last is removed, and to the search field after the only one', async () => {
      const { fixture, page } = await render([SCHEDULE, SETUP]);
      press(named(page, 'button', 'Remove from list: notes-setup.dmg'));
      await settle(fixture);
      expect(focused()).toBe('Remove from list: schedule.csv');

      press(named(page, 'button', 'Remove from list: schedule.csv'));
      await settle(fixture);
      expect(document.activeElement).toBe(search(page));
      expect(textOf(page.querySelector('.page-empty'))).toBe('Files you download appear here');
    });

    it('asks before removing a download that has not finished, and removes it on a yes', async () => {
      const { fixture, page, asked } = await render();
      press(named(page, 'button', 'Remove from list: tide-tables.pdf'));
      await settle(fixture);

      expect(asked).toEqual([
        {
          title: 'Remove a download that has not finished?',
          message:
            '“tide-tables.pdf” has not finished downloading. Taking it off the list cancels the download.',
          confirm: 'Remove',
          destructive: true,
        },
      ]);
      // Cancelled first, as the page said it would be.
      const requests = mockBridge()
        .calls.filter((call) => call.channel.startsWith('downloads:'))
        .map((call) => call.channel);
      expect(requests).toEqual(['downloads:cancel', 'downloads:remove']);
      expect(sent('downloads:remove')).toEqual([{ id: 'd1' }]);
      expect(focused()).toBe('Remove from list: cheatsheet.png');
    });

    it('does not cancel a download that finished while the question was open', async () => {
      const { fixture, page, asked } = await render(DOWNLOADS, {
        meanwhile: () =>
          mockBridge().set('downloads', { items: changed('d1', { state: 'complete' }) }),
      });
      press(named(page, 'button', 'Remove from list: tide-tables.pdf'));
      await settle(fixture);
      expect(asked).toHaveLength(1);
      expect(sent('downloads:cancel')).toEqual([]);
      expect(sent('downloads:remove')).toEqual([{ id: 'd1' }]);
    });

    it('leaves a download that has not finished alone on a no', async () => {
      const { fixture, page, asked } = await render(DOWNLOADS, { goAhead: false });
      press(named(page, 'button', 'Remove from list: cheatsheet.png'));
      await settle(fixture);
      expect(asked).toHaveLength(1);
      expect(sent('downloads:remove')).toEqual([]);
      expect(names(page)).toContain('cheatsheet.png');
    });

    it('says so when the main process refuses', async () => {
      const { fixture, page, notifier, said } = await render();
      refuse('downloads:remove');
      press(named(page, 'button', 'Remove from list: schedule.csv'));
      await settle(fixture);
      expect(notifier.current()?.message).toBe(
        '“schedule.csv” was not removed from the list. Try again.',
      );
      expect(names(page)).toContain('schedule.csv');
      expect(said).toEqual([]);
    });
  });

  describe('"Clear finished"', () => {
    it('takes every finished download off the list and says how many', async () => {
      const { fixture, page, notifier } = await render();
      const clear = named(page, 'button', 'Clear finished');
      expect(clear.getAttribute('aria-disabled')).not.toBe('true');
      expect(descriptionOf(clear)).toBe('The files stay on your computer');

      press(clear);
      await settle(fixture);
      expect(sent('downloads:clear')).toHaveLength(1);
      expect(names(page)).toEqual(['tide-tables.pdf', 'cheatsheet.png']);
      expect(notifier.current()?.message).toBe('3 downloads cleared from the list');
      // The button is still there to stand on, and now says that there is nothing left for it.
      expect(document.activeElement).toBe(clear);
      expect(clear.getAttribute('aria-disabled')).toBe('true');
    });

    it('counts one as one', async () => {
      const { fixture, page, notifier } = await render([TABLES, SCHEDULE]);
      press(named(page, 'button', 'Clear finished'));
      await settle(fixture);
      expect(notifier.current()?.message).toBe('1 download cleared from the list');
    });

    it('is unavailable, says why, and does nothing when nothing has finished', async () => {
      const { fixture, page, notifier } = await render([TABLES, SHEET]);
      const clear = named(page, 'button', 'Clear finished');
      expect(clear.getAttribute('aria-disabled')).toBe('true');
      expect(descriptionOf(clear)).toBe('No downloads have finished');

      press(clear);
      await settle(fixture);
      expect(sent('downloads:clear')).toEqual([]);
      expect(notifier.current()).toBeNull();
    });

    it('says so when the main process refuses', async () => {
      const { fixture, page, notifier } = await render();
      refuse('downloads:clear');
      press(named(page, 'button', 'Clear finished'));
      await settle(fixture);
      expect(notifier.current()?.message).toBe(
        'The finished downloads were not cleared. Try again.',
      );
      expect(names(page)).toHaveLength(5);
    });
  });

  describe('searching', () => {
    it('shows the downloads whose file name or address holds every word, under their days', async () => {
      const { fixture, page } = await render();
      type(search(page), 'EXAMPLE notes');
      await settle(fixture);
      expect(names(page)).toEqual(['notes-setup.dmg']);
      expect([...page.querySelectorAll('h2')].map(textOf)).toEqual(['Yesterday']);
      expect(textOf(page.querySelector('.page-lead'))).toBe('1 download matches “EXAMPLE notes”');

      type(search(page), 'radio');
      await settle(fixture);
      expect(names(page)).toEqual(['schedule.csv']);
    });

    it('says so when nothing matches', async () => {
      const { fixture, page } = await render();
      type(search(page), 'no such thing');
      await settle(fixture);
      expect(page.querySelector('ul')).toBeNull();
      expect(textOf(page.querySelector('.page-empty'))).toBe('No downloads match “no such thing”');
    });

    it('announces the number of results once typing has paused, not on every key', async () => {
      const { fixture, page } = await render();
      const status = page.querySelector('p[role=status]');
      type(search(page), 'example');
      await settle(fixture);
      expect(names(page)).toHaveLength(5);
      expect(textOf(status)).toBe('');

      await pauseTyping();
      await settle(fixture);
      expect(textOf(status)).toBe('5 downloads match “example”');
    });

    it('shows every download again when the field is cleared, and goes back to the field', async () => {
      const { fixture, page } = await render();
      type(search(page), 'radio');
      await settle(fixture);
      named(page, 'button', 'Clear search').click();
      await settle(fixture);
      expect(search(page).value).toBe('');
      expect(document.activeElement).toBe(search(page));
      expect(names(page)).toHaveLength(5);
    });
  });
});
