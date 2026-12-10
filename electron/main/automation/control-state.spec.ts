import { NO_CONTROL } from '@oriel/contract';
import { describe, expect, it } from 'vitest';
import {
  ACTING_MS,
  began,
  controlOf,
  ended,
  isActing,
  isIdle,
  type TabRecord,
  type WindowRecord,
} from './control-state';

const name = (id: string): string => `Name of ${id}`;

function tab(over: Partial<TabRecord> = {}): TabRecord {
  return {
    tabId: 't1',
    windowId: 'w1',
    holder: 'claude',
    how: 'opened',
    running: 0,
    lastEnd: null,
    ...over,
  };
}

describe('the control state of a window', () => {
  it('is NO_CONTROL for a window with nothing', () => {
    expect(controlOf({ tabs: [], windows: [], stopped: [] }, 'w1', name, 0)).toBe(NO_CONTROL);
    expect(
      controlOf({ tabs: [tab({ windowId: 'w2' })], windows: [], stopped: [] }, 'w1', name, 0),
    ).toBe(NO_CONTROL);
  });

  it('holds a tab that was opened, and one that was handed', () => {
    const state = controlOf(
      {
        tabs: [tab(), tab({ tabId: 't2', how: 'handed', holder: 'other' })],
        windows: [],
        stopped: [],
      },
      'w1',
      name,
      0,
    );
    expect(state.tabs).toEqual({
      t1: {
        holder: { extensionId: 'claude', name: 'Name of claude' },
        how: 'opened',
        acting: false,
      },
      t2: { holder: { extensionId: 'other', name: 'Name of other' }, how: 'handed', acting: false },
    });
    expect(state.window).toBeNull();
  });

  it('holds nothing once a tab is released or taken back (its record gone)', () => {
    expect(controlOf({ tabs: [], windows: [], stopped: [] }, 'w1', name, 0).tabs).toEqual({});
  });

  it('says acting while an operation runs and for five seconds after the last one ends', () => {
    let record = began(tab());
    expect(isActing(record, 100)).toBe(true);
    record = ended(record, 1_000);
    expect(record.running).toBe(0);
    expect(isActing(record, 1_000 + ACTING_MS - 1)).toBe(true);
    expect(isActing(record, 1_000 + ACTING_MS)).toBe(false);
    expect(ACTING_MS).toBe(5_000);
    const state = controlOf(
      { tabs: [record], windows: [], stopped: [] },
      'w1',
      name,
      1_000 + ACTING_MS,
    );
    expect(state.tabs['t1']?.acting).toBe(false);
  });

  it('names the window holder, and tells five idle minutes', () => {
    const window: WindowRecord = { windowId: 'w1', holder: 'claude', last: 1_000 };
    expect(controlOf({ tabs: [], windows: [window], stopped: [] }, 'w1', name, 0).window).toEqual({
      extensionId: 'claude',
      name: 'Name of claude',
    });
    expect(isIdle(window, 1_000 + 299_999, 300_000)).toBe(false);
    expect(isIdle(window, 1_000 + 300_000, 300_000)).toBe(true);
  });

  it('says the same stopped list in every window', () => {
    const records = { tabs: [tab()], windows: [], stopped: ['claude', 'other'] };
    const one = controlOf(records, 'w1', name, 0);
    const two = controlOf(records, 'w9', name, 0);
    expect(one.stopped).toEqual(two.stopped);
    expect(two.stopped.map((holder) => holder.extensionId)).toEqual(['claude', 'other']);
  });
});
