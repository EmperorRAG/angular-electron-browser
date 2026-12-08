import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedSession, SavedTab, SavedWindow } from './saved-session';
import { createSessionKeeper, type SessionKeeper } from './session-keeper';

const DELAY = 1000;

const tab = (url: string, options: { pinned?: boolean; active?: boolean } = {}): SavedTab => ({
  entries: [{ url, title: url }],
  index: 0,
  pinned: options.pinned ?? false,
  active: options.active ?? true,
});
const TIDES = tab('https://tides.example/');
const WINDS = tab('https://winds.example/');

function window(tabs: readonly SavedTab[], x = 40, maximized = false): SavedWindow {
  return { bounds: { x, y: 60, width: 1200, height: 800 }, maximized, fullscreen: false, tabs };
}
const placeOf = ({ bounds, maximized }: SavedWindow) => ({ bounds, maximized });

/** A keeper over windows and a setting the test changes, and everything it wrote. */
function keeping(options: { found?: unknown; keepsTabs?: boolean } = {}) {
  const state = { open: [] as readonly SavedWindow[], keepsTabs: options.keepsTabs ?? true };
  const writes: unknown[] = [];
  const keeper: SessionKeeper = createSessionKeeper({
    file: { read: () => options.found, write: (value) => writes.push(value) },
    windows: () => state.open,
    keepsTabs: () => state.keepsTabs,
    delayMs: DELAY,
  });
  return { keeper, state, writes, last: () => writes.at(-1) as SavedSession | undefined };
}

describe('createSessionKeeper', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  describe('what the last run left', () => {
    const left: SavedSession = {
      version: 1,
      windows: [window([TIDES], 40, true)],
      place: placeOf(window([], 40, true)),
    };

    it('is the saved windows, and where the window used last was', () => {
      const { keeper, writes } = keeping({ found: structuredClone(left) });
      expect(keeper.saved?.windows).toEqual(left.windows);
      expect(keeper.place()).toEqual(left.place);
      expect(writes).toEqual([]);
    });

    it('is only the place when the tabs are not to be opened again', () => {
      const { keeper } = keeping({ found: structuredClone(left), keepsTabs: false });
      expect(keeper.saved).toBeNull();
      expect(keeper.place()).toEqual(left.place);
    });

    it('is nothing when the file holds nothing that can be used', () => {
      for (const found of [undefined, null, 'session', { version: 2, windows: left.windows }]) {
        const { keeper } = keeping({ found });
        expect(keeper.saved).toBeNull();
        expect(keeper.place()).toBeNull();
      }
    });

    it('stays what it was while this run writes its own', () => {
      const { keeper, state } = keeping({ found: structuredClone(left) });
      state.open = [window([WINDS], 300)];
      keeper.closing();
      expect(keeper.saved?.windows).toEqual(left.windows);
      expect(keeper.place()).toEqual(placeOf(window([], 300)));
    });
  });

  describe('a change', () => {
    it('is looked at after a while, once for all that came in the meantime', () => {
      const { keeper, state, writes, last } = keeping();
      state.open = [window([TIDES])];
      keeper.changed();
      vi.advanceTimersByTime(DELAY - 1);
      state.open = [window([TIDES, { ...WINDS, active: false }])];
      keeper.changed();
      keeper.changed();
      expect(writes).toEqual([]);

      vi.advanceTimersByTime(1);
      expect(writes).toHaveLength(1);
      expect(last()).toEqual({
        version: 1,
        windows: state.open,
        place: placeOf(window([])),
      });

      // The next change starts its own wait.
      state.open = [window([WINDS])];
      keeper.changed();
      vi.advanceTimersByTime(DELAY);
      expect(writes).toHaveLength(2);
      expect(last()?.windows).toEqual(state.open);
    });

    it('that changes nothing of the session is not written', () => {
      const { keeper, state, writes } = keeping();
      state.open = [window([TIDES])];
      keeper.changed();
      vi.advanceTimersByTime(DELAY);
      keeper.changed();
      vi.advanceTimersByTime(DELAY);
      keeper.closing();
      expect(writes).toHaveLength(1);
    });

    it('writes where each page is and what it is called, and nothing a page held', () => {
      const { keeper, state, last } = keeping();
      // As Electron hands a tab's history over: each entry with the page's state, a form's password in it.
      const entries = [
        {
          url: 'https://bank.example/sign-in',
          title: 'Sign in',
          pageState: 'cGFzc3dvcmQ9aHVudGVyMg==',
        },
        { url: 'https://bank.example/account', title: 'Account', pageState: 'c2Nyb2xsPTEyMA==' },
      ];
      // And as a tab hands itself over: with what it remembers only while the browser runs.
      const tab = {
        entries,
        index: 1,
        pinned: false,
        active: true,
        failed: ['https://bank.example/sign-in'],
      };
      state.open = [window([tab])];
      keeper.closing();
      expect(last()?.windows[0]?.tabs[0]).toEqual({
        entries: [
          { url: 'https://bank.example/sign-in', title: 'Sign in' },
          { url: 'https://bank.example/account', title: 'Account' },
        ],
        index: 1,
        pinned: false,
        active: true,
      });
      expect(JSON.stringify(last())).not.toMatch(/pageState|cGFzc3dvcmQ|c2Nyb2xs|failed/);
    });

    it('writes what the next run would read: nothing it would drop', () => {
      const { keeper, state, last } = keeping();
      state.open = [
        window([
          { ...TIDES, active: false },
          tab('javascript:alert(1)'),
          tab('https://pinned.example/', { pinned: true, active: false }),
        ]),
        window([tab('javascript:alert(2)')]),
      ];
      keeper.closing();
      // The pinned tab comes first; the tab that may not load is gone, and the first tab is active in its place.
      expect(last()?.windows).toEqual([
        window(
          [tab('https://pinned.example/', { pinned: true, active: true }), TIDES].map(
            (each, position) => ({ ...each, active: position === 0 }),
          ),
        ),
      ]);
    });
  });

  describe('a window that closes', () => {
    it('is looked at now, and not again when the wait is over', () => {
      const { keeper, state, writes } = keeping();
      state.open = [window([TIDES])];
      keeper.changed();
      keeper.closing();
      expect(writes).toHaveLength(1);
      vi.advanceTimersByTime(DELAY * 2);
      expect(writes).toHaveLength(1);
    });

    it('leaves the session while another window stays open', () => {
      const { keeper, state, last } = keeping();
      const first = window([TIDES], 40);
      const second = window([WINDS], 300);
      state.open = [first, second];
      keeper.closing();
      expect(last()?.windows).toEqual([first, second]);

      state.open = [first];
      keeper.closing();
      expect(last()?.windows).toEqual([first]);
      expect(last()?.place).toEqual(placeOf(first));
    });

    it('stays in the session when it is the last one: that is how the browser is left', () => {
      const { keeper, state, writes, last } = keeping();
      state.open = [window([TIDES])];
      keeper.closing();
      state.open = [];
      keeper.closing();
      keeper.changed();
      vi.advanceTimersByTime(DELAY);
      expect(writes).toHaveLength(1);
      expect(last()?.windows).toEqual([window([TIDES])]);
      expect(keeper.place()).toEqual(placeOf(window([])));
    });

    it('leaves nothing to open again when its last tab was closed', () => {
      const { keeper, state, last } = keeping();
      state.open = [window([TIDES])];
      keeper.closing();
      // The last tab has closed, and the window closes for it.
      state.open = [window([])];
      keeper.closing();
      state.open = [];
      keeper.closing();
      expect(last()).toEqual({ version: 1, windows: [], place: placeOf(window([])) });
    });
  });

  describe('"Continue where you left off"', () => {
    it('off: only where the window was is written', () => {
      const { keeper, state, last } = keeping({ keepsTabs: false });
      state.open = [window([TIDES], 40, true)];
      keeper.closing();
      expect(last()).toEqual({ version: 1, windows: [], place: placeOf(window([], 40, true)) });
    });

    it('turned on or off: the tabs are written, or taken out, at the next change', () => {
      const { keeper, state, last } = keeping({ keepsTabs: false });
      state.open = [window([TIDES])];
      keeper.closing();
      expect(last()?.windows).toEqual([]);

      state.keepsTabs = true;
      keeper.changed();
      vi.advanceTimersByTime(DELAY);
      expect(last()?.windows).toEqual(state.open);

      state.keepsTabs = false;
      keeper.changed();
      vi.advanceTimersByTime(DELAY);
      expect(last()?.windows).toEqual([]);
    });

    it('turned off with no window open: the window that closed last leaves the session too', () => {
      const { keeper, state, writes, last } = keeping();
      state.open = [window([TIDES], 40, true)];
      keeper.closing();
      state.open = [];
      keeper.closing();
      expect(last()?.windows).toEqual([window([TIDES], 40, true)]);

      // From a private window, which the keeper is never told of.
      state.keepsTabs = false;
      keeper.changed();
      vi.advanceTimersByTime(DELAY);
      expect(last()).toEqual({ version: 1, windows: [], place: placeOf(window([], 40, true)) });

      // Once is enough, and turning it on again brings nothing back.
      const written = writes.length;
      keeper.changed();
      vi.advanceTimersByTime(DELAY);
      state.keepsTabs = true;
      keeper.changed();
      vi.advanceTimersByTime(DELAY);
      expect(writes).toHaveLength(written);
    });

    it('off with no window open, and nothing written yet: what the last run left is taken out', () => {
      const left = {
        version: 1,
        windows: [window([TIDES])],
        place: placeOf(window([])),
      };
      const { keeper, state, last } = keeping({ found: structuredClone(left) });
      state.keepsTabs = false;
      keeper.changed();
      vi.advanceTimersByTime(DELAY);
      expect(last()).toEqual({ version: 1, windows: [], place: left.place });
    });

    it('on with no window open: nothing is written', () => {
      const { keeper, writes } = keeping();
      keeper.changed();
      vi.advanceTimersByTime(DELAY);
      keeper.closing();
      expect(writes).toEqual([]);
    });
  });

  describe('quitting', () => {
    it('takes the windows as they are now, and nothing that happens after', () => {
      const { keeper, state, writes, last } = keeping();
      const first = window([TIDES], 40);
      const second = window([WINDS], 300);
      state.open = [first, second];
      keeper.changed();
      keeper.quitting();
      expect(writes).toHaveLength(1);
      expect(last()?.windows).toEqual([first, second]);

      // The windows close one by one as the browser goes down.
      state.open = [first];
      keeper.closing();
      state.open = [window([])];
      keeper.closing();
      state.open = [];
      keeper.closing();
      keeper.changed();
      vi.advanceTimersByTime(DELAY * 2);
      expect(writes).toHaveLength(1);
    });

    it('with no window open keeps the last one that closed', () => {
      const { keeper, state, writes, last } = keeping();
      state.open = [window([TIDES])];
      keeper.closing();
      state.open = [];
      keeper.closing();
      keeper.quitting();
      expect(writes).toHaveLength(1);
      expect(last()?.windows).toEqual([window([TIDES])]);
    });
  });
});
