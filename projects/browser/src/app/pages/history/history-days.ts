import type { HistoryEntry } from '@oriel/contract';
import { toDisplayUrl } from 'oriel-ui';

/** One visit, as its row shows it. */
export interface VisitRow {
  readonly id: string;
  readonly url: string;
  readonly title: string;
  readonly favicon: string | null;
  /** The time of day in the person's locale: "08:56". */
  readonly time: string;
  /** The same moment for machines, as `<time datetime>` takes it. */
  readonly iso: string;
  /** The row's place in the whole list, counting from 0. */
  readonly index: number;
}

/** The visits of one calendar day, under its heading. */
export interface VisitDay {
  /** The day's first millisecond, in the person's time zone. */
  readonly key: number;
  /** "Today", "Yesterday", or the date. */
  readonly label: string;
  readonly visits: readonly VisitRow[];
}

const DATE = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const TIME = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

function startOfDay(at: number): number {
  const date = new Date(at);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** The page's own title, or the address as people read it when the page never gave one. */
function titleOf({ title, url }: HistoryEntry): string {
  const own = title.trim();
  return own && own !== url ? own : toDisplayUrl(url);
}

/**
 * Puts visits, newest first, under a heading for each day. `now` decides which day is "Today".
 */
export function groupByDay(entries: readonly HistoryEntry[], now: number): readonly VisitDay[] {
  const today = startOfDay(now);
  // The millisecond before today began is in yesterday, whatever the clocks did overnight.
  const yesterday = startOfDay(today - 1);
  const days = new Map<number, { key: number; label: string; visits: VisitRow[] }>();

  entries.forEach((entry, index) => {
    const key = startOfDay(entry.visitedAt);
    let day = days.get(key);
    if (!day) {
      const label = key === today ? 'Today' : key === yesterday ? 'Yesterday' : DATE.format(key);
      day = { key, label, visits: [] };
      days.set(key, day);
    }
    day.visits.push({
      id: entry.id,
      url: entry.url,
      title: titleOf(entry),
      favicon: entry.favicon,
      time: TIME.format(entry.visitedAt),
      iso: new Date(entry.visitedAt).toISOString(),
      index,
    });
  });

  return [...days.values()];
}
