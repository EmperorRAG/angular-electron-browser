/**
 * Which extension holds which tab and window, who was stopped, and the `ControlState` each window shows (plan
 * A.2, A.7). Pure: the automation service keeps the records and the clock, and asks this module what a window
 * shows.
 */
import type { ControlHolder, ControlState } from '@oriel/contract';
import { NO_CONTROL } from '@oriel/contract';

/** A tab is `acting` while an operation runs on it and for this long after the last one ends. */
export const ACTING_MS = 5_000;

/** One tab an extension holds: opened by it, or handed to it by the person. */
export interface TabRecord {
  readonly tabId: string;
  readonly windowId: string;
  readonly holder: string;
  readonly how: 'opened' | 'handed';
  /** Operations running on the tab now. */
  readonly running: number;
  /** When the last one ended (the service's monotonic clock), or null. */
  readonly lastEnd: number | null;
}

/** One window whose own interface an extension controls, since its first operation on it. */
export interface WindowRecord {
  readonly windowId: string;
  readonly holder: string;
  /** When its last operation on the window began or ended. */
  readonly last: number;
}

export interface ControlRecords {
  readonly tabs: Iterable<TabRecord>;
  readonly windows: Iterable<WindowRecord>;
  /** Stopped extensions, in the order they were stopped. */
  readonly stopped: readonly string[];
}

/** True while an operation runs on the tab, and for `ACTING_MS` after the last one ended. */
export function isActing(record: TabRecord, now: number): boolean {
  return record.running > 0 || (record.lastEnd !== null && now - record.lastEnd < ACTING_MS);
}

/** True once a window's control has gone `idleMs` without an operation. */
export function isIdle(record: WindowRecord, now: number, idleMs: number): boolean {
  return now - record.last >= idleMs;
}

/** What one window shows: `NO_CONTROL` for a window with nothing, and the same `stopped` in every window. */
export function controlOf(
  records: ControlRecords,
  windowId: string,
  name: (extensionId: string) => string,
  now: number,
): ControlState {
  const holder = (extensionId: string): ControlHolder => ({ extensionId, name: name(extensionId) });
  const tabs: Record<string, ControlState['tabs'][string]> = {};
  for (const record of records.tabs) {
    if (record.windowId === windowId) {
      tabs[record.tabId] = {
        holder: holder(record.holder),
        how: record.how,
        acting: isActing(record, now),
      };
    }
  }
  let window: ControlHolder | null = null;
  for (const record of records.windows) {
    if (record.windowId === windowId) {
      window = holder(record.holder);
    }
  }
  const stopped = records.stopped.map(holder);
  if (Object.keys(tabs).length === 0 && window === null && stopped.length === 0) {
    return NO_CONTROL;
  }
  return { tabs, window, stopped };
}

/** The tab's record after an operation began on it. */
export function began(record: TabRecord): TabRecord {
  return { ...record, running: record.running + 1 };
}

/** The tab's record after an operation on it ended at `now`. */
export function ended(record: TabRecord, now: number): TabRecord {
  return { ...record, running: Math.max(0, record.running - 1), lastEnd: now };
}
