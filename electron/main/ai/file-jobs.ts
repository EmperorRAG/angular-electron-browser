/**
 * The jobs of one model's file, one after another: one thing touches the file at a time, and each job starts
 * once the one before it has let go. What looks after a file (`model-store.ts`, `own-store.ts`) says at once
 * what the state is now, and what it set running waits here.
 *
 * Long work, a download, a hash or a copy, waits its turn in a line that every model's file shares first
 * (`job-line.ts`), and only then for whatever runs for this model: nothing that waits for another model's file
 * holds up what is asked of this one meanwhile.
 *
 * Pure: no disk and no clock.
 */
import type { JobLine } from './job-line';

export interface FileJobs {
  /**
   * Runs `job` after whatever runs now for this file, with a signal that `stopAll` aborts. A stopped job that
   * waits never runs. Resolves once the job has ended or was dropped: with what it resolved, and with
   * `undefined` for one that never ran or that failed.
   */
  enqueue<T>(job: (signal: AbortSignal) => Promise<T>): Promise<T | undefined>;
  /**
   * As `enqueue`, for work that takes long: it waits its turn in `line` first. A job that is stopped while it
   * waits in the line leaves it at once.
   */
  enqueueLong<T>(line: JobLine, job: (signal: AbortSignal) => Promise<T>): Promise<T | undefined>;
  /**
   * As `enqueue`, for a job that must run whatever is stopped after it was asked for, such as the one that
   * deletes a file the person removed: `stopAll` neither drops it nor tells it anything.
   */
  enqueueAlways<T>(job: () => Promise<T>): Promise<T | undefined>;
  /**
   * Stops every job that has not finished, but those of `enqueueAlways`: those that run are told so, and
   * those that wait never run.
   */
  stopAll(): void;
}

/**
 * Waits until nothing else has a file open, as far as `free` can tell: what deletes a model's file asks
 * first, since the AI host's engine may be reading it. Never rejects: the file is deleted whatever became of
 * the asking, and the deleting says whether it could be.
 */
export async function whenFree(free: (() => Promise<void>) | undefined): Promise<void> {
  try {
    await free?.();
  } catch {
    // Nobody could say.
  }
}

/** `failed` is told the reason of a job that rejected. Whoever asked for the job gets `undefined`. */
export function createFileJobs(failed: (error: unknown) => void): FileJobs {
  /** The jobs that have not finished, to stop them. */
  const jobs = new Set<AbortController>();
  /** The end of the line of jobs: each one starts once the one before it has let go of the file. */
  let queue: Promise<void> = Promise.resolve();

  function enqueue<T>(
    job: (signal: AbortSignal) => Promise<T>,
    controller = new AbortController(),
    stoppable = true,
  ): Promise<T | undefined> {
    if (stoppable) {
      jobs.add(controller);
    }
    const ran = queue
      .then(() => (controller.signal.aborted ? undefined : job(controller.signal)))
      .catch((error: unknown) => {
        failed(error);
        return undefined;
      })
      .finally(() => jobs.delete(controller));
    queue = ran.then(() => undefined);
    return ran;
  }

  return {
    enqueue: (job) => enqueue(job),

    enqueueLong(line, job) {
      const controller = new AbortController();
      jobs.add(controller);
      return line
        .run(controller.signal, () => enqueue(job, controller))
        .finally(() => jobs.delete(controller));
    },

    // Its controller is in no list that `stopAll` goes through, so its signal never aborts.
    enqueueAlways: (job) => enqueue(() => job(), new AbortController(), false),

    stopAll() {
      for (const job of jobs) {
        job.abort();
      }
    },
  };
}
