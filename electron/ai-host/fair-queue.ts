/**
 * The order in which the engine's work is done. The engine does one thing at a time, for every site there is,
 * so whoever asks waits in a line. The line is fair between sites: each site in turn gets one piece of its work
 * done, however much it has waiting, so a site that asks a hundred times is not served a hundred times before
 * its neighbour is served once. And the line is short: a site that keeps asking is told no at once instead of
 * being kept in memory.
 *
 * Pure: this file imports nothing.
 */

/**
 * Whose work waits in a line: a site by its origin, or a line of the host's own that no origin can be, for
 * work that is no page's (a symbol: no text is it).
 */
export type Line = string | symbol;

export interface QueueLimits {
  /** How much work of one site may wait. */
  readonly perSite: number;
  /** How much work may wait in all. */
  readonly total: number;
}

export interface FairQueue {
  /**
   * Does `work` when its turn comes, and resolves or rejects as it does. Rejects at once, with `full`, when too
   * much is waiting already, and with the signal's reason when `signal` fires while the work still waits. Work
   * that has started is not stopped from here: it watches the signal itself.
   */
  run<T>(site: Line, work: () => Promise<T>, signal?: AbortSignal): Promise<T>;
  /** How much work waits. What is being done now is not counted. */
  waiting(): number;
}

interface Waiting {
  readonly start: () => void;
  readonly drop: (reason: unknown) => void;
}

/** What `run` rejects with when the line is full. */
export const QUEUE_FULL = 'full';

export function createFairQueue(limits: QueueLimits): FairQueue {
  /** Each site's waiting work, oldest first. A site with nothing waiting is not in here. The order of the keys
   * is the order the sites are served in: a site that was just served goes to the end. */
  const lines = new Map<Line, Waiting[]>();
  let waiting = 0;
  let busy = false;
  /** The site whose work was started last. */
  let served: Line | undefined;

  /**
   * The site whose turn it is: the first in the order. A site that asks for more while its work is done stands
   * first when the others arrive behind it, though it has just had its turn: then it goes to the end.
   */
  function nextSite(): Line | undefined {
    const [first, second] = lines.keys();
    if (first === undefined || first !== served || second === undefined) {
      return first;
    }
    const line = lines.get(first);
    lines.delete(first);
    if (line) {
      lines.set(first, line);
    }
    return second;
  }

  function next(): void {
    if (busy) {
      return;
    }
    const site = nextSite();
    const line = site === undefined ? undefined : lines.get(site);
    if (site === undefined || !line) {
      return;
    }
    const work = line.shift();
    lines.delete(site);
    if (line.length) {
      // To the end of the order: the other sites come first now.
      lines.set(site, line);
    }
    if (work) {
      waiting -= 1;
      busy = true;
      served = site;
      work.start();
    }
  }

  return {
    run<T>(site: Line, work: () => Promise<T>, signal?: AbortSignal): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        if (signal?.aborted) {
          reject(signal.reason);
          return;
        }
        const line = lines.get(site) ?? [];
        if (waiting >= limits.total || line.length >= limits.perSite) {
          reject(new Error(QUEUE_FULL));
          return;
        }
        const entry: Waiting = {
          start() {
            signal?.removeEventListener('abort', leave);
            const done = (): void => {
              busy = false;
              next();
            };
            // `work` may throw before it returns a promise: that is a rejection like any other.
            Promise.resolve().then(work).then(resolve, reject).finally(done);
          },
          drop: reject,
        };
        function leave(): void {
          const mine = lines.get(site);
          const at = mine?.indexOf(entry) ?? -1;
          if (mine && at >= 0) {
            mine.splice(at, 1);
            waiting -= 1;
            if (!mine.length) {
              lines.delete(site);
            }
            entry.drop(signal?.reason);
          }
        }
        signal?.addEventListener('abort', leave, { once: true });
        line.push(entry);
        lines.set(site, line);
        waiting += 1;
        next();
      });
    },
    waiting: () => waiting,
  };
}
