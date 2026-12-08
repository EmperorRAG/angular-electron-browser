/** The Downloads page's days: which downloads started on which day, and what each day is called. */
import type { DownloadState } from '@oriel/contract';
import { startOfDay } from '../../shared/today';

const HOUR = 3_600_000;

/** The downloads that started on one day. */
export interface DownloadDay {
  /** The day's first millisecond, in local time. */
  readonly start: number;
  /** "Today", "Yesterday", or the date. */
  readonly label: string;
  /** Newest first. */
  readonly downloads: readonly DownloadState[];
}

/** What a day is called on the day that holds `now`: "Today", "Yesterday", or its date in the person's locale. */
export function dayLabel(dayStart: number, now: number, locale?: Intl.LocalesArgument): string {
  const today = startOfDay(now);
  if (dayStart === today) {
    return 'Today';
  }
  // Half a day back from the start of today is always inside yesterday, however long yesterday was.
  if (dayStart === startOfDay(today - 12 * HOUR)) {
    return 'Yesterday';
  }
  return new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(dayStart);
}

/**
 * Puts downloads under the day each one started: the latest day first, and the newest first within a day.
 * Downloads that started at the same instant keep the order they came in.
 */
export function groupByDay(
  downloads: readonly DownloadState[],
  now: number,
  locale?: Intl.LocalesArgument,
): readonly DownloadDay[] {
  const newestFirst = [...downloads].sort((a, b) => b.startedAt - a.startedAt);
  const days: { readonly start: number; readonly downloads: DownloadState[] }[] = [];
  for (const download of newestFirst) {
    const start = startOfDay(download.startedAt);
    const day = days.at(-1);
    if (day?.start === start) {
      day.downloads.push(download);
    } else {
      days.push({ start, downloads: [download] });
    }
  }
  return days.map((day) => ({ ...day, label: dayLabel(day.start, now, locale) }));
}
