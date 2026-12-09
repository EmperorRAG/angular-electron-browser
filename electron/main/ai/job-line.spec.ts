import { describe, expect, it } from 'vitest';
import { createJobLine, createModelLines } from './job-line';

/** A job that ends when the test says so, and what it was asked to do meanwhile. */
function handJob<T = string>(name: T) {
  let end: (value: T) => void = () => undefined;
  let fail: (reason: unknown) => void = () => undefined;
  let started = false;
  const done = new Promise<T>((resolve, reject) => {
    end = resolve;
    fail = reject;
  });
  return {
    job: () => {
      started = true;
      return done;
    },
    started: () => started,
    end: () => end(name),
    fail: (reason: unknown) => fail(reason),
  };
}

/** Lets every promise that can settle now do so. */
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 10; turn += 1) {
    await Promise.resolve();
  }
};

const live = (): AbortSignal => new AbortController().signal;

describe('a line of jobs', () => {
  it('runs one job at a time, in the order they joined, and hands back what each resolved', async () => {
    const line = createJobLine();
    const first = handJob('first');
    const second = handJob('second');
    const third = handJob('third');
    const results = [
      line.run(live(), first.job),
      line.run(live(), second.job),
      line.run(live(), third.job),
    ];

    await settle();
    expect([first.started(), second.started(), third.started()]).toEqual([true, false, false]);

    first.end();
    await settle();
    expect([second.started(), third.started()]).toEqual([true, false]);

    second.end();
    await settle();
    expect(third.started()).toBe(true);

    third.end();
    expect(await Promise.all(results)).toEqual(['first', 'second', 'third']);
  });

  it('says whether a job that joins now would be the next to run', async () => {
    const line = createJobLine();
    expect(line.idle()).toBe(true);

    const first = handJob('first');
    const second = handJob('second');
    const ran = line.run(live(), first.job);
    // At once, before the job has begun: whoever asks next must hear that it would wait.
    expect(line.idle()).toBe(false);
    const waited = line.run(live(), second.job);

    first.end();
    await ran;
    expect(line.idle()).toBe(false);

    second.end();
    await waited;
    expect(line.idle()).toBe(true);
  });

  it('lets a job that is stopped while it waits leave at once, without waiting for those before it', async () => {
    const line = createJobLine();
    const first = handJob('first');
    const second = handJob('second');
    const third = handJob('third');
    const stop = new AbortController();
    void line.run(live(), first.job);
    const left = line.run(stop.signal, second.job);
    const after = line.run(live(), third.job);
    await settle();

    stop.abort();
    // The first job still runs: the answer does not wait for it.
    expect(await left).toBeUndefined();
    expect(first.started()).toBe(true);
    expect(third.started()).toBe(false);

    first.end();
    await settle();
    // The job that left never runs, and the one behind it takes its turn.
    expect(second.started()).toBe(false);
    expect(third.started()).toBe(true);
    third.end();
    expect(await after).toBe('third');
    expect(line.idle()).toBe(true);
  });

  it('counts a job that left as gone: the line is idle when nothing else is in it', async () => {
    const line = createJobLine();
    const first = handJob('first');
    const second = handJob('second');
    const stop = new AbortController();
    const ran = line.run(live(), first.job);
    void line.run(stop.signal, second.job);

    stop.abort();
    expect(line.idle()).toBe(false);
    first.end();
    await ran;
    await settle();
    expect(line.idle()).toBe(true);
    expect(second.started()).toBe(false);
  });

  it('never lets a job join whose signal had aborted already', async () => {
    const line = createJobLine();
    const stopped = new AbortController();
    stopped.abort();
    const never = handJob('never');

    expect(await line.run(stopped.signal, never.job)).toBeUndefined();
    await settle();
    expect(never.started()).toBe(false);
    expect(line.idle()).toBe(true);
  });

  it('leaves a job that runs to stop itself: aborting it does not end its turn', async () => {
    const line = createJobLine();
    const stop = new AbortController();
    const first = handJob('first');
    const second = handJob('second');
    const ran = line.run(stop.signal, first.job);
    void line.run(live(), second.job);
    await settle();

    stop.abort();
    await settle();
    expect(second.started()).toBe(false);
    expect(line.idle()).toBe(false);

    first.end();
    expect(await ran).toBe('first');
    await settle();
    expect(second.started()).toBe(true);
  });

  it('goes on after a job that fails, and hands the failure to whoever asked for that job', async () => {
    const line = createJobLine();
    const first = handJob('first');
    const second = handJob('second');
    const failed = line.run(live(), first.job);
    const ran = line.run(live(), second.job);

    first.fail(new Error('the disk'));
    await expect(failed).rejects.toThrow('the disk');
    second.end();
    expect(await ran).toBe('second');
    expect(line.idle()).toBe(true);
  });

  it('goes on after a job that throws before it has made a promise', async () => {
    const line = createJobLine();
    const second = handJob('second');
    const failed = line.run(live(), () => {
      throw new Error('at once');
    });
    const ran = line.run(live(), second.job);

    await expect(failed).rejects.toThrow('at once');
    second.end();
    expect(await ran).toBe('second');
    expect(line.idle()).toBe(true);
  });

  it('keeps fetching and hashing apart: neither line waits for the other', async () => {
    const lines = createModelLines();
    const fetched = handJob('fetched');
    const hashed = handJob('hashed');
    void lines.fetch.run(live(), fetched.job);
    const ran = lines.hash.run(live(), hashed.job);
    await settle();

    expect(lines.hash.idle()).toBe(false);
    expect(hashed.started()).toBe(true);
    hashed.end();
    expect(await ran).toBe('hashed');
    expect(lines.hash.idle()).toBe(true);
    expect(lines.fetch.idle()).toBe(false);
  });
});
