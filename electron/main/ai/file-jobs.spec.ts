import { describe, expect, it } from 'vitest';
import { createFileJobs, whenFree } from './file-jobs';
import { createJobLine } from './job-line';

/** A promise and the function that settles it. */
function held<T = void>(): { readonly promise: Promise<T>; resolve(value: T): void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

/** Lets everything that is ready to run do so. */
const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('createFileJobs', () => {
  it('runs one job at a time, in the order they were asked for', async () => {
    const jobs = createFileJobs(() => undefined);
    const order: string[] = [];
    const first = held();
    const one = jobs.enqueue(async () => {
      order.push('one begins');
      await first.promise;
      order.push('one ends');
      return 1;
    });
    const two = jobs.enqueue(async () => {
      order.push('two');
      return 2;
    });
    await settled();
    expect(order).toEqual(['one begins']);
    first.resolve();
    expect(await one).toBe(1);
    expect(await two).toBe(2);
    expect(order).toEqual(['one begins', 'one ends', 'two']);
  });

  it('tells a job that runs to stop, and never runs one that waited', async () => {
    const jobs = createFileJobs(() => undefined);
    const order: string[] = [];
    const running = jobs.enqueue(
      (signal) =>
        new Promise<string>((resolve) => {
          order.push('runs');
          signal.addEventListener('abort', () => resolve('told'));
        }),
    );
    const waiting = jobs.enqueue(async () => {
      order.push('waited');
      return 'ran';
    });
    await settled();
    jobs.stopAll();
    expect(await running).toBe('told');
    expect(await waiting).toBeUndefined();
    expect(order).toEqual(['runs']);
    // What is asked for afterwards runs as ever.
    expect(await jobs.enqueue(async () => 'next')).toBe('next');
  });

  it('runs a job that must run though everything was stopped while it waited', async () => {
    const jobs = createFileJobs(() => undefined);
    const order: string[] = [];
    const first = held();
    const running = jobs.enqueue(async (signal) => {
      await first.promise;
      order.push(signal.aborted ? 'one was told' : 'one');
    });
    const always = jobs.enqueueAlways(async () => {
      order.push('always');
      return 'ran';
    });
    const waiting = jobs.enqueue(async () => {
      order.push('waited');
    });
    await settled();
    jobs.stopAll();
    jobs.stopAll();
    first.resolve();
    expect(await always).toBe('ran');
    await running;
    expect(await waiting).toBeUndefined();
    expect(order).toEqual(['one was told', 'always']);
  });

  it('gives nothing for a job that failed, says why, and goes on with the next', async () => {
    const reasons: unknown[] = [];
    const jobs = createFileJobs((error) => reasons.push(error));
    const reason = new Error('the disk');
    expect(
      await jobs.enqueue(async () => {
        throw reason;
      }),
    ).toBeUndefined();
    expect(reasons).toEqual([reason]);
    expect(await jobs.enqueue(async () => 'next')).toBe('next');
  });

  it('has long work wait in the line first, and only then for this file’s own jobs', async () => {
    const line = createJobLine();
    const jobs = createFileJobs(() => undefined);
    const order: string[] = [];
    const other = held();
    // Another model's file has the line.
    void line.run(new AbortController().signal, () => other.promise);
    const long = jobs.enqueueLong(line, async () => {
      order.push('long');
      return 'long';
    });
    // Meanwhile what is asked of this file is not held up.
    expect(
      await jobs.enqueue(async () => {
        order.push('short');
        return 'short';
      }),
    ).toBe('short');
    expect(order).toEqual(['short']);
    other.resolve();
    expect(await long).toBe('long');
    expect(order).toEqual(['short', 'long']);
  });

  it('takes long work out of the line when it is stopped while it waits there', async () => {
    const line = createJobLine();
    const jobs = createFileJobs(() => undefined);
    const other = held();
    void line.run(new AbortController().signal, () => other.promise);
    let ran = false;
    const long = jobs.enqueueLong(line, async () => {
      ran = true;
    });
    jobs.stopAll();
    // It has left without waiting for the line.
    expect(await long).toBeUndefined();
    other.resolve();
    await settled();
    expect(ran).toBe(false);
    expect(line.idle()).toBe(true);
  });

  it('tells long work that runs to stop', async () => {
    const jobs = createFileJobs(() => undefined);
    const long = jobs.enqueueLong(
      createJobLine(),
      (signal) =>
        new Promise<string>((resolve) => {
          signal.addEventListener('abort', () => resolve('told'));
        }),
    );
    await settled();
    jobs.stopAll();
    expect(await long).toBe('told');
  });
});

describe('whenFree', () => {
  it('waits for whoever may have the file open, and for nobody when nobody may', async () => {
    const open = held();
    let over = false;
    void whenFree(() => open.promise).then(() => {
      over = true;
    });
    await settled();
    expect(over).toBe(false);
    open.resolve();
    await settled();
    expect(over).toBe(true);
    await expect(whenFree(undefined)).resolves.toBeUndefined();
  });

  it('never rejects, whatever becomes of the asking', async () => {
    await expect(
      whenFree(() => Promise.reject(new Error('the host is gone'))),
    ).resolves.toBeUndefined();
    await expect(
      whenFree(() => {
        throw new Error('nobody to ask');
      }),
    ).resolves.toBeUndefined();
  });
});
