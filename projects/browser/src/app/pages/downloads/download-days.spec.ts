import type { DownloadState } from '@oriel/contract';
import { dayLabel, groupByDay, startOfDay, startOfNextDay } from './download-days';

/** A moment in local time, so the spec means the same days in every time zone. */
function at(year: number, month: number, day: number, hour = 0, minute = 0): number {
  return new Date(year, month - 1, day, hour, minute).getTime();
}

function download(id: string, startedAt: number): DownloadState {
  return {
    id,
    fileName: `${id}.pdf`,
    url: `https://files.example/${id}.pdf`,
    state: 'complete',
    receivedBytes: 10,
    totalBytes: 10,
    startedAt,
    bytesPerSecond: 0,
    risky: false,
  };
}

const NOW = at(2026, 12, 7, 12);

describe('download days', () => {
  it('finds where a day starts and where the next one does', () => {
    expect(startOfDay(at(2026, 12, 7, 23, 59))).toBe(at(2026, 12, 7));
    expect(startOfDay(at(2026, 12, 7))).toBe(at(2026, 12, 7));
    expect(startOfNextDay(at(2026, 12, 7))).toBe(at(2026, 12, 8));
    expect(startOfNextDay(at(2026, 12, 31, 18))).toBe(at(2027, 1, 1));
  });

  it('calls a day "Today", "Yesterday", or by its date in the locale asked for', () => {
    expect(dayLabel(at(2026, 12, 7), NOW)).toBe('Today');
    expect(dayLabel(at(2026, 12, 6), NOW)).toBe('Yesterday');

    const british = dayLabel(at(2026, 12, 5), NOW, 'en-GB');
    expect(british).toContain('Saturday');
    expect(british).toContain('5 December 2026');

    const german = dayLabel(at(2026, 12, 5), NOW, 'de-DE');
    expect(german).toContain('Samstag');
    expect(german).toContain('5. Dezember 2026');
  });

  it('calls a day after today by its date', () => {
    expect(dayLabel(at(2026, 12, 8), NOW, 'en-GB')).toContain('8 December 2026');
  });

  it('puts downloads under the day they started: the latest day first, the newest first within it', () => {
    const days = groupByDay(
      [
        download('old', at(2026, 12, 2, 10)),
        download('morning', at(2026, 12, 7, 9)),
        download('late', at(2026, 12, 6, 23, 59)),
        download('noon', at(2026, 12, 7, 11, 30)),
      ],
      NOW,
      'en-GB',
    );

    expect(days.map((day) => day.start)).toEqual([
      at(2026, 12, 7),
      at(2026, 12, 6),
      at(2026, 12, 2),
    ]);
    expect(days.map((day) => day.label)).toEqual([
      'Today',
      'Yesterday',
      expect.stringContaining('2 December 2026'),
    ]);
    expect(days.map((day) => day.downloads.map((each) => each.id))).toEqual([
      ['noon', 'morning'],
      ['late'],
      ['old'],
    ]);
  });

  it('keeps the order of downloads that started at the same instant', () => {
    const together = at(2026, 12, 7, 9);
    const [day] = groupByDay([download('first', together), download('second', together)], NOW);
    expect(day?.downloads.map((each) => each.id)).toEqual(['first', 'second']);
  });

  it('has no days when there are no downloads', () => {
    expect(groupByDay([], NOW)).toEqual([]);
  });
});
