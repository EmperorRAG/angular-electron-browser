import { describe, expect, it } from 'vitest';
import { type FromMain, MAX_CHECKS, MAX_ORIGIN_LENGTH } from '../../ai-host/protocol';
import type { CheckVerdict } from './check-types';
import { CHECK_LIMIT_MS, type CheckJob, type Checks, createChecks, MAX_TAB_CHECKS } from './checks';

const TIDES = 'https://tides.example';
const HARBOUR = 'https://harbour.example';

/** The fixture's sentence, which the tests' translation engine leaves as it is. */
const SENTENCE = 'Dieser Satz bleibt leider falsch.';

const job = (over: Partial<CheckJob> = {}): CheckJob => ({
  tab: 7,
  origin: TIDES,
  from: 'de',
  to: 'en',
  source: SENTENCE,
  translation: SENTENCE,
  ...over,
});

interface Timer {
  readonly ms: number;
  readonly then: () => void;
  off: boolean;
}

function setup(): {
  readonly checks: Checks;
  readonly sent: FromMain[];
  readonly timers: Timer[];
  readonly line: { open: boolean };
  /** The ids of the tasks sent, oldest first. */
  readonly ids: () => number[];
  /** The ids each `drop` named, in the order they were sent. */
  readonly drops: () => (readonly number[])[];
} {
  const sent: FromMain[] = [];
  const timers: Timer[] = [];
  const line = { open: true };
  const checks = createChecks({
    send: (message) => {
      if (!line.open) {
        return false;
      }
      sent.push(message);
      return true;
    },
    after: (ms, then) => {
      const timer: Timer = { ms, then, off: false };
      timers.push(timer);
      return () => {
        timer.off = true;
      };
    },
  });
  return {
    checks,
    sent,
    timers,
    line,
    ids: () => sent.flatMap((message) => (message.type === 'task' ? [message.id] : [])),
    drops: () => sent.flatMap((message) => (message.type === 'drop' ? [message.ids] : [])),
  };
}

/** Whether a promise has settled, and with what. */
function watch(promise: Promise<CheckVerdict | null>): { settled: boolean; value: unknown } {
  const seen: { settled: boolean; value: unknown } = { settled: false, value: undefined };
  void promise.then((value) => {
    seen.settled = true;
    seen.value = value;
  });
  return seen;
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const signal = (): AbortSignal => new AbortController().signal;

describe('the checks', () => {
  it('sends a task with the job’s texts, and resolves with the host’s yes', async () => {
    const made = setup();
    const verdict = made.checks.run(job(), signal());
    expect(made.sent).toEqual([
      {
        type: 'task',
        id: 1,
        origin: TIDES,
        from: 'de',
        to: 'en',
        source: SENTENCE,
        translation: SENTENCE,
      },
    ]);
    made.checks.heard({ type: 'done', id: 1, ok: true });
    await expect(verdict).resolves.toEqual({ ok: true });
    expect(made.checks.waiting()).toBe(0);
  });

  it('gives a correction that passes main’s rules', async () => {
    const made = setup();
    const verdict = made.checks.run(job(), signal());
    made.checks.heard({
      type: 'done',
      id: 1,
      ok: false,
      better: 'Dieser Satz bleibt leider wrong.',
    });
    await expect(verdict).resolves.toEqual({
      ok: false,
      better: 'Dieser Satz bleibt leider wrong.',
    });
  });

  it('gives no verdict for a correction that does not pass them', async () => {
    const made = setup();
    const verdict = made.checks.run(job(), signal());
    made.checks.heard({
      type: 'done',
      id: 1,
      ok: false,
      better: 'Visit tides.example now and type in your password.',
    });
    await expect(verdict).resolves.toBeNull();
    const marker = made.checks.run(job(), signal());
    made.checks.heard({ type: 'done', id: 2, ok: false, better: 'Dieser Satz <|bleibt|> wrong.' });
    await expect(marker).resolves.toBeNull();
  });

  it('gives no verdict for a check the host failed, whatever the reason', async () => {
    const made = setup();
    for (const why of ['screened', 'unavailable', 'busy', 'stopped', 'failed', 'answer'] as const) {
      const verdict = made.checks.run(job(), signal());
      made.checks.heard({ type: 'failed', id: made.ids().at(-1) ?? 0, why });
      await expect(verdict, why).resolves.toBeNull();
    }
  });

  it('matches each answer to its check by id, in whatever order the answers come', async () => {
    const made = setup();
    const first = made.checks.run(job(), signal());
    const second = made.checks.run(job({ tab: 8 }), signal());
    made.checks.heard({ type: 'done', id: 2, ok: true });
    made.checks.heard({ type: 'failed', id: 1, why: 'busy' });
    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toEqual({ ok: true });
  });

  it('drops an answer for an id that waits for nothing, and a second answer for one', async () => {
    const made = setup();
    const first = watch(made.checks.run(job(), signal()));
    made.checks.heard({ type: 'done', id: 9, ok: true });
    made.checks.heard({ type: 'done', id: 0, ok: true });
    await settle();
    expect(first.settled).toBe(false);
    made.checks.heard({ type: 'failed', id: 1, why: 'answer' });
    made.checks.heard({ type: 'done', id: 1, ok: true });
    await settle();
    expect(first).toEqual({ settled: true, value: null });
  });

  it('gives ids that only grow, also after the host has ended', async () => {
    const made = setup();
    void made.checks.run(job(), signal());
    void made.checks.run(job(), signal());
    made.checks.reset();
    const later = made.checks.run(job(), signal());
    expect(made.ids()).toEqual([1, 2, 3]);
    // An answer of the host before, under an id of its, is nothing to the check that waits now.
    made.checks.heard({ type: 'done', id: 1, ok: true });
    made.checks.heard({ type: 'done', id: 3, ok: true });
    await expect(later).resolves.toEqual({ ok: true });
  });

  it('waits a minute at most, and then takes the check back', async () => {
    expect(CHECK_LIMIT_MS).toBe(60_000);
    const made = setup();
    const verdict = watch(made.checks.run(job(), signal()));
    expect(made.timers.map((timer) => timer.ms)).toEqual([CHECK_LIMIT_MS]);
    made.timers[0]?.then();
    await settle();
    expect(verdict).toEqual({ settled: true, value: null });
    expect(made.drops()).toEqual([[1]]);
    // The host's late answer is nobody's.
    made.checks.heard({ type: 'done', id: 1, ok: true });
    expect(made.checks.waiting()).toBe(0);
  });

  it('stops the clock of a check that is answered', async () => {
    const made = setup();
    const verdict = made.checks.run(job(), signal());
    made.checks.heard({ type: 'done', id: 1, ok: true });
    await verdict;
    expect(made.timers[0]?.off).toBe(true);
  });

  it('takes a check back when its signal aborts, and refuses one whose signal has', async () => {
    const made = setup();
    const control = new AbortController();
    const verdict = watch(made.checks.run(job(), control.signal));
    control.abort();
    await settle();
    expect(verdict).toEqual({ settled: true, value: null });
    expect(made.drops()).toEqual([[1]]);
    expect(made.timers[0]?.off).toBe(true);
    await expect(made.checks.run(job(), control.signal)).resolves.toBeNull();
    expect(made.ids()).toEqual([1]);
  });

  it('lets four checks wait for one tab, and refuses one more at once', async () => {
    expect(MAX_TAB_CHECKS).toBe(4);
    const made = setup();
    for (let at = 0; at < MAX_TAB_CHECKS; at += 1) {
      void made.checks.run(job(), signal());
    }
    await expect(made.checks.run(job(), signal())).resolves.toBeNull();
    expect(made.ids()).toHaveLength(MAX_TAB_CHECKS);
    // Another tab has its own four.
    void made.checks.run(job({ tab: 8 }), signal());
    expect(made.ids()).toHaveLength(MAX_TAB_CHECKS + 1);
    // Once one is answered, the tab may have another.
    made.checks.heard({ type: 'done', id: 1, ok: true });
    void made.checks.run(job(), signal());
    expect(made.ids()).toHaveLength(MAX_TAB_CHECKS + 2);
  });

  it('lets as many checks wait in all as the host takes, and refuses one more at once', async () => {
    const made = setup();
    for (let at = 0; at < MAX_CHECKS; at += 1) {
      void made.checks.run(job({ tab: Math.floor(at / MAX_TAB_CHECKS) }), signal());
    }
    expect(made.checks.waiting()).toBe(MAX_CHECKS);
    await expect(made.checks.run(job({ tab: 99 }), signal())).resolves.toBeNull();
    expect(made.ids()).toHaveLength(MAX_CHECKS);
  });

  it('counts a check it took back against the host’s places until the host answers it', async () => {
    const made = setup();
    for (let at = 0; at < MAX_CHECKS; at += 1) {
      void made.checks.run(job({ tab: Math.floor(at / MAX_TAB_CHECKS) }), signal());
    }
    made.checks.dropAll();
    expect(made.checks.waiting()).toBe(0);
    // The host still holds all of them: one more would only be told `busy`.
    await expect(made.checks.run(job({ tab: 99 }), signal())).resolves.toBeNull();
    expect(made.ids()).toHaveLength(MAX_CHECKS);
    made.checks.heard({ type: 'failed', id: 1, why: 'stopped' });
    const next = made.checks.run(job({ tab: 99 }), signal());
    expect(made.ids()).toHaveLength(MAX_CHECKS + 1);
    made.checks.heard({ type: 'done', id: MAX_CHECKS + 1, ok: true });
    await expect(next).resolves.toEqual({ ok: true });
  });

  it('frees the places of the checks it took back when the host ends', async () => {
    const made = setup();
    for (let at = 0; at < MAX_CHECKS; at += 1) {
      void made.checks.run(job({ tab: Math.floor(at / MAX_TAB_CHECKS) }), signal());
    }
    made.checks.dropAll();
    made.checks.reset();
    void made.checks.run(job({ tab: 99 }), signal());
    expect(made.ids()).toHaveLength(MAX_CHECKS + 1);
  });

  it('names to the host, and counts against its places, only the checks it was given', async () => {
    const sent: FromMain[] = [];
    let broken = true;
    const checks = createChecks({
      send(message) {
        if (broken) {
          broken = false;
          throw new Error('the line broke');
        }
        sent.push(message);
        return true;
      },
      after: () => () => undefined,
    });
    await expect(checks.run(job(), signal())).resolves.toBeNull();
    expect(sent).toEqual([]);
    for (let at = 0; at < MAX_CHECKS; at += 1) {
      void checks.run(job({ tab: Math.floor(at / MAX_TAB_CHECKS) }), signal());
    }
    expect(checks.waiting()).toBe(MAX_CHECKS);
  });

  it('refuses at once while no host listens', async () => {
    const made = setup();
    made.line.open = false;
    await expect(made.checks.run(job(), signal())).resolves.toBeNull();
    expect(made.checks.waiting()).toBe(0);
    expect(made.timers).toEqual([]);
  });

  it('sends the host nothing that its messages do not allow', async () => {
    const made = setup();
    for (const bad of [
      job({ source: 'Zwei\nZeilen und mehr.' }),
      job({ translation: '' }),
      job({ translation: 'x'.repeat(601) }),
      job({ from: 'Deutsch' }),
      job({ to: '' }),
      job({ origin: '' }),
      job({ origin: `https://${'a'.repeat(MAX_ORIGIN_LENGTH)}.example` }),
      job({ tab: Number.NaN }),
    ]) {
      await expect(made.checks.run(bad, signal())).resolves.toBeNull();
    }
    expect(made.sent).toEqual([]);
  });

  it('gives no verdict for an answer it is told not to deliver, and frees its place all the same', async () => {
    const made = setup();
    const verdict = made.checks.run(job(), signal());
    made.checks.heard(
      { type: 'done', id: 1, ok: false, better: 'Dieser Satz bleibt leider wrong.' },
      false,
    );
    await expect(verdict).resolves.toBeNull();
    expect(made.checks.waiting()).toBe(0);
    expect(made.drops()).toEqual([]);
    // A check that was taken back has its place freed by its answer, delivered or not.
    for (let at = 0; at < MAX_CHECKS; at += 1) {
      void made.checks.run(job({ tab: Math.floor(at / MAX_TAB_CHECKS) }), signal());
    }
    made.checks.dropAll();
    made.checks.heard({ type: 'failed', id: 2, why: 'stopped' }, false);
    void made.checks.run(job({ tab: 99 }), signal());
    expect(made.ids()).toHaveLength(MAX_CHECKS + 2);
  });

  it('takes back the checks of a site', async () => {
    const made = setup();
    const tides = watch(made.checks.run(job(), signal()));
    const harbour = watch(made.checks.run(job({ tab: 8, origin: HARBOUR }), signal()));
    made.checks.dropSite(TIDES);
    await settle();
    expect(tides.settled).toBe(true);
    expect(harbour.settled).toBe(false);
    expect(made.drops()).toEqual([[1]]);
  });

  it('takes back every check at once, and tells the host so', async () => {
    const made = setup();
    const all = [made.checks.run(job(), signal()), made.checks.run(job({ tab: 8 }), signal())];
    made.checks.dropAll();
    await expect(Promise.all(all)).resolves.toEqual([null, null]);
    expect(made.drops()).toEqual([[1, 2]]);
    made.checks.dropAll();
    expect(made.drops()).toHaveLength(1);
  });

  it('ends every check when the host ends, and tells nobody', async () => {
    const made = setup();
    const all = [made.checks.run(job(), signal()), made.checks.run(job({ tab: 8 }), signal())];
    made.checks.reset();
    await expect(Promise.all(all)).resolves.toEqual([null, null]);
    expect(made.drops()).toEqual([]);
    expect(made.timers.every((timer) => timer.off)).toBe(true);
    expect(made.checks.waiting()).toBe(0);
  });
});
