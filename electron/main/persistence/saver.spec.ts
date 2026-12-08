import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSaver } from './saver';

const DELAY = 100;

/** A `save` whose every call waits until the test lets it end, well or badly. */
function controlledSave() {
  const calls: { value: unknown; succeed(): void; fail(reason?: unknown): void }[] = [];
  const save = (value: unknown): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      calls.push({
        value,
        succeed: resolve,
        fail: (reason = new Error('disk full')) => reject(reason),
      });
    });
  return { calls, save };
}

describe('createSaver', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('saves once for many changes in a row, and the last value wins', async () => {
    const saved: unknown[] = [];
    const saver = createSaver({
      delayMs: DELAY,
      save: async (value) => void saved.push(value),
      onFailure: () => undefined,
    });
    for (let value = 1; value <= 50; value++) {
      saver.set(value);
    }
    expect(saved).toEqual([]);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(saved).toEqual([50]);
    await vi.advanceTimersByTimeAsync(10 * DELAY);
    expect(saved).toEqual([50]);
  });

  it('counts the wait from the first change that is not saved, so steady changes are still saved', async () => {
    const saved: unknown[] = [];
    const saver = createSaver({
      delayMs: DELAY,
      save: async (value) => void saved.push(value),
      onFailure: () => undefined,
    });
    saver.set('a');
    await vi.advanceTimersByTimeAsync(DELAY - 1);
    saver.set('b');
    await vi.advanceTimersByTimeAsync(1);
    expect(saved).toEqual(['b']);
    saver.set('c');
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(saved).toEqual(['b', 'c']);
  });

  it('never runs two saves at once: a newer value waits for the save on its way', async () => {
    const { calls, save } = controlledSave();
    const saver = createSaver({ delayMs: DELAY, save, onFailure: () => undefined });
    saver.set(1);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(calls.map((call) => call.value)).toEqual([1]);

    saver.set(2);
    saver.set(3);
    await vi.advanceTimersByTimeAsync(5 * DELAY);
    expect(calls.map((call) => call.value)).toEqual([1]);

    calls[0]?.succeed();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.map((call) => call.value)).toEqual([1, 3]);
    calls[1]?.succeed();
  });

  it('flush saves now what is waiting, and the timer does not save it again', async () => {
    const saved: unknown[] = [];
    const saver = createSaver({
      delayMs: DELAY,
      save: async (value) => void saved.push(value),
      onFailure: () => undefined,
    });
    saver.set({ n: 1 });
    await expect(saver.flush()).resolves.toBe(true);
    expect(saved).toEqual([{ n: 1 }]);
    await vi.advanceTimersByTimeAsync(10 * DELAY);
    expect(saved).toEqual([{ n: 1 }]);
  });

  it('flush waits for a save already on its way', async () => {
    const { calls, save } = controlledSave();
    const saver = createSaver({ delayMs: DELAY, save, onFailure: () => undefined });
    saver.set(1);
    await vi.advanceTimersByTimeAsync(DELAY);
    let flushed: boolean | undefined;
    void saver.flush().then((ok) => {
      flushed = ok;
    });
    await vi.advanceTimersByTimeAsync(10 * DELAY);
    expect(flushed).toBeUndefined();
    calls[0]?.succeed();
    await vi.advanceTimersByTimeAsync(0);
    expect(flushed).toBe(true);
    expect(calls).toHaveLength(1);
  });

  it('flush also saves a value that arrived while another was on its way', async () => {
    const { calls, save } = controlledSave();
    const saver = createSaver({ delayMs: DELAY, save, onFailure: () => undefined });
    saver.set(1);
    await vi.advanceTimersByTimeAsync(DELAY);
    saver.set(2);
    const flushed = saver.flush();
    const again = saver.flush();
    calls[0]?.succeed();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.map((call) => call.value)).toEqual([1, 2]);
    calls[1]?.succeed();
    await expect(flushed).resolves.toBe(true);
    await expect(again).resolves.toBe(true);
    expect(calls).toHaveLength(2);
  });

  it('resolves true when there has never been anything to save', async () => {
    const saver = createSaver({
      delayMs: DELAY,
      save: () => Promise.reject(new Error('never called')),
      onFailure: () => undefined,
    });
    await expect(saver.flush()).resolves.toBe(true);
  });

  it('tells of a failure once, not at every try, and again only after a save went well', async () => {
    let works = false;
    const saved: unknown[] = [];
    const failures: unknown[] = [];
    const saver = createSaver({
      delayMs: DELAY,
      save: async (value) => {
        if (!works) {
          throw new Error('disk full');
        }
        saved.push(value);
      },
      onFailure: (error) => failures.push(error),
    });

    saver.set(1);
    await vi.advanceTimersByTimeAsync(DELAY);
    saver.set(2);
    await vi.advanceTimersByTimeAsync(DELAY);
    await expect(saver.flush()).resolves.toBe(false);
    expect(failures).toHaveLength(1);
    expect(String(failures[0])).toContain('disk full');

    works = true;
    saver.set(3);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(saved).toEqual([3]);

    works = false;
    saver.set(4);
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(failures).toHaveLength(2);
  });

  it('tries a failed save again at the next change and on flush, never on a timer', async () => {
    let works = false;
    let tries = 0;
    const saved: unknown[] = [];
    const saver = createSaver({
      delayMs: DELAY,
      save: async (value) => {
        tries++;
        if (!works) {
          throw new Error('disk full');
        }
        saved.push(value);
      },
      onFailure: () => undefined,
    });
    saver.set('first');
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(tries).toBe(1);
    await vi.advanceTimersByTimeAsync(100 * DELAY);
    expect(tries).toBe(1);

    // The value that failed is still the one to save.
    works = true;
    await expect(saver.flush()).resolves.toBe(true);
    expect(saved).toEqual(['first']);

    works = false;
    saver.set('second');
    await vi.advanceTimersByTimeAsync(DELAY);
    works = true;
    saver.set('third');
    await vi.advanceTimersByTimeAsync(DELAY);
    expect(saved).toEqual(['first', 'third']);
  });

  it('counts a save that throws at once as a failed save', async () => {
    const failures: unknown[] = [];
    const saver = createSaver({
      delayMs: DELAY,
      save: () => {
        throw new TypeError('not JSON');
      },
      onFailure: (error) => failures.push(error),
    });
    expect(() => saver.set(1n)).not.toThrow();
    await expect(saver.flush()).resolves.toBe(false);
    expect(failures).toHaveLength(1);
  });
});
