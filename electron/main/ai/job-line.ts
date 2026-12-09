/**
 * A line in which long work waits its turn: one job runs, and the next begins when it has ended. Every model's
 * file shares two of them (`ModelLines`): one file is fetched at a time, so that a slow connection finishes one
 * model before it begins the next, and one file is hashed at a time, so that the model a computer uses is ready
 * before the disk is given another to read. Fetching and hashing do not wait for each other: a hash of seconds
 * behind a download of hours would keep a model from its pages for that long.
 *
 * First come, first served. Pure: no Electron and no clock.
 */

export interface JobLine {
  /** Whether nothing runs in the line and nothing waits in it: a job that joins now is the next thing to run. */
  idle(): boolean;
  /**
   * Joins the line now, runs `job` once every job that joined before it has ended or has left, and resolves
   * with what it resolved. A job whose `signal` aborts while it waits leaves the line: it never runs, and this
   * resolves with `undefined` at once, without waiting for those before it. So does a job whose signal had
   * aborted before it joined. Once a job runs, stopping it is its own business. A job that rejects ends its
   * turn like any other, and this rejects with its reason.
   */
  run<T>(signal: AbortSignal, job: () => Promise<T>): Promise<T | undefined>;
}

export function createJobLine(): JobLine {
  /** The end of the line: settles when the last job that joined has ended, or has left. It never rejects. */
  let tail: Promise<void> = Promise.resolve();
  /** How many jobs run or wait. */
  let length = 0;

  return {
    idle: () => length === 0,

    run<T>(signal: AbortSignal, job: () => Promise<T>): Promise<T | undefined> {
      if (signal.aborted) {
        return Promise.resolve(undefined);
      }
      length += 1;
      return new Promise<T | undefined>((resolve, reject) => {
        let waits = true;
        const leave = (): void => {
          if (waits) {
            waits = false;
            length -= 1;
            resolve(undefined);
          }
        };
        signal.addEventListener('abort', leave, { once: true });
        tail = tail.then(async () => {
          signal.removeEventListener('abort', leave);
          if (!waits) {
            // It left the line while it waited.
            return;
          }
          waits = false;
          try {
            resolve(await job());
          } catch (error) {
            reject(error);
          } finally {
            length -= 1;
          }
        });
      });
    },
  };
}

/** The two lines every model's file waits in. */
export interface ModelLines {
  /** For fetching a file from the network. */
  readonly fetch: JobLine;
  /** For reading a whole file from the disk: to hash it, or to copy it. */
  readonly hash: JobLine;
}

export const createModelLines = (): ModelLines => ({
  fetch: createJobLine(),
  hash: createJobLine(),
});
