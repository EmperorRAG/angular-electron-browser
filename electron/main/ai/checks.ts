/**
 * The checks main has given the AI host, while they wait for its answer: one sentence of a tab's translated
 * page each, and whether the model finds the translation right (`check-rules.ts` says which sentences go).
 *
 * Each check is a `task` with an id of its own, which only grows for as long as the browser runs: an answer is
 * matched to its check by that id, and an answer for an id that waits for nothing (taken back, timed out, of a
 * host that has ended) is dropped. A check waits a minute at most. Four checks wait for one tab at most, and
 * `MAX_CHECKS` in all, which is what the host takes at a time: one more is refused at once, without a word to
 * the host. A check that is taken back (by its site, all at once, its signal or its time) is a `drop`
 * to the host, and keeps its place among those `MAX_CHECKS` until the host has answered it, as it does in the
 * host. When the host ends, every check that waited is over without a word to anybody, and the next host
 * starts with none.
 *
 * What the host answers is a stranger's word, as everything it says (`isFromHost`): a correction leaves main's
 * hands only once it has passed `acceptBetter`, and one that does not is no verdict at all.
 *
 * Pure: the line to the host and the clock are handed in.
 */
import {
  type FromHost,
  type FromMain,
  isCheckLanguage,
  isCheckText,
  MAX_CHECKS,
  MAX_ORIGIN_LENGTH,
} from '../../ai-host/protocol';
import { acceptBetter } from './check-rules';
import type { CheckVerdict } from './check-types';

/** How long a check may wait for the host's answer. */
export const CHECK_LIMIT_MS = 60_000;
/** How many checks may wait for one tab at a time. */
export const MAX_TAB_CHECKS = 4;

/** One check, as main gives it to the host. */
export interface CheckJob {
  /** The tab's page, by its web contents. */
  readonly tab: number;
  /** The tab's site: the host names it in `busy` before its engine reads the sentences. */
  readonly origin: string;
  readonly from: string;
  readonly to: string;
  readonly source: string;
  readonly translation: string;
}

/** The host's answer to a check. */
export type CheckAnswer = Extract<FromHost, { readonly type: 'done' | 'failed' }>;

export interface ChecksDeps {
  /** Sends the host a message. `false` when no host listens. */
  readonly send: (message: FromMain) => boolean;
  /** Calls `then` once, `ms` from now. Returns a function that calls it off. */
  readonly after: (ms: number, then: () => void) => () => void;
}

export interface Checks {
  /**
   * Gives the host a check, and resolves with its verdict: `null` when there is none (refused, failed, taken
   * back, too late, or a correction that main does not take). Never rejects.
   */
  run(job: CheckJob, signal: AbortSignal): Promise<CheckVerdict | null>;
  /**
   * An answer of the host's. It frees its check's place with the host. `deliver: false`: the check, if it still
   * waits, has no verdict.
   */
  heard(answer: CheckAnswer, deliver?: boolean): void;
  /** Takes back every check that waits for this site. */
  dropSite(origin: string): void;
  /** Takes back every check. */
  dropAll(): void;
  /** The host has ended: every check that waited is over, and nobody is told. */
  reset(): void;
  /** How many checks wait. */
  waiting(): number;
}

interface Waiting {
  readonly job: CheckJob;
  /** Ends the wait with this verdict, and stops its clock and its signal. */
  readonly settle: (verdict: CheckVerdict | null) => void;
  /** The host was given the task. */
  sent: boolean;
}

/** Whether a job may go to the host at all: the messages' own rules for its texts and its languages. */
function isSendable(job: CheckJob): boolean {
  return (
    Number.isSafeInteger(job.tab) &&
    typeof job.origin === 'string' &&
    job.origin.length > 0 &&
    job.origin.length <= MAX_ORIGIN_LENGTH &&
    isCheckLanguage(job.from) &&
    isCheckLanguage(job.to) &&
    isCheckText(job.source) &&
    isCheckText(job.translation)
  );
}

/** What a host's answer comes to, by main's rules. */
function verdictOf(job: CheckJob, answer: CheckAnswer): CheckVerdict | null {
  if (answer.type === 'failed') {
    return null;
  }
  if (answer.ok) {
    return { ok: true };
  }
  return acceptBetter(job.source, job.translation, answer.better, job.from, job.to)
    ? { ok: false, better: answer.better }
    : null;
}

export function createChecks(deps: ChecksDeps): Checks {
  const waiting = new Map<number, Waiting>();
  /**
   * The checks that were taken back and that the host has not answered yet. The host keeps each in its place
   * among its `MAX_CHECKS` until it has answered it (with `failed` and `stopped`), so they count against that
   * number here too: a check given while they hold their places would only be told `busy`.
   */
  const unanswered = new Set<number>();
  /** The last id given. Ids only grow, also from one host to the next. */
  let lastId = 0;

  /** Ends the wait of one check, when it still waits. */
  function finish(id: number, verdict: CheckVerdict | null): void {
    const check = waiting.get(id);
    if (check) {
      waiting.delete(id);
      check.settle(verdict);
    }
  }

  /** Takes back the checks that wait among these, and tells the host of those it was given. */
  function takeBack(ids: readonly number[]): void {
    const taken = ids.filter((id) => waiting.get(id)?.sent === true);
    for (const id of ids) {
      finish(id, null);
    }
    for (const id of taken) {
      unanswered.add(id);
    }
    for (let at = 0; at < taken.length; at += MAX_CHECKS) {
      deps.send({ type: 'drop', ids: taken.slice(at, at + MAX_CHECKS) });
    }
  }

  const idsOf = (matches: (job: CheckJob) => boolean): number[] =>
    [...waiting].flatMap(([id, check]) => (matches(check.job) ? [id] : []));

  function run(job: CheckJob, signal: AbortSignal): Promise<CheckVerdict | null> {
    const forTab = idsOf((each) => each.tab === job.tab).length;
    if (
      signal.aborted ||
      !isSendable(job) ||
      waiting.size + unanswered.size >= MAX_CHECKS ||
      forTab >= MAX_TAB_CHECKS
    ) {
      return Promise.resolve(null);
    }
    lastId += 1;
    const id = lastId;
    return new Promise<CheckVerdict | null>((resolve) => {
      let callOff = (): void => undefined;
      const abort = (): void => takeBack([id]);
      const check: Waiting = {
        job,
        settle(verdict) {
          callOff();
          signal.removeEventListener('abort', abort);
          resolve(verdict);
        },
        sent: false,
      };
      waiting.set(id, check);
      const { origin, from, to, source, translation } = job;
      try {
        if (!deps.send({ type: 'task', id, origin, from, to, source, translation })) {
          // No host listens: there is nobody to take it back from.
          finish(id, null);
          return;
        }
        check.sent = true;
        signal.addEventListener('abort', abort, { once: true });
        callOff = deps.after(CHECK_LIMIT_MS, () => takeBack([id]));
      } catch {
        takeBack([id]);
      }
    });
  }

  return {
    run,

    heard(answer, deliver = true) {
      const check = waiting.get(answer.id);
      if (check) {
        finish(answer.id, deliver ? verdictOf(check.job, answer) : null);
      }
      // A check that was taken back has its answer now: its place with the host is free.
      unanswered.delete(answer.id);
    },

    dropSite: (origin) => takeBack(idsOf((job) => job.origin === origin)),

    dropAll: () => takeBack([...waiting.keys()]),

    reset() {
      for (const id of [...waiting.keys()]) {
        finish(id, null);
      }
      // The next host holds none of them.
      unanswered.clear();
    },

    waiting: () => waiting.size,
  };
}
