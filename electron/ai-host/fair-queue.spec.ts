import { describe, expect, it } from 'vitest';
import { createFairQueue, QUEUE_FULL } from './fair-queue';

/** Work that waits until the test lets it finish, and notes when it started. */
function held(
  started: string[],
  name: string,
): { work: () => Promise<string>; finish: () => void } {
  let finish = (): void => undefined;
  const done = new Promise<void>((resolve) => {
    finish = resolve;
  });
  return {
    work: async () => {
      started.push(name);
      await done;
      return name;
    },
    finish,
  };
}

/** Lets everything that is ready to run, run. */
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('createFairQueue', () => {
  it('does one piece of work at a time, in the order it came', async () => {
    const queue = createFairQueue({ perSite: 8, total: 8 });
    const started: string[] = [];
    const first = held(started, 'first');
    const second = held(started, 'second');
    const results = [queue.run('a', first.work), queue.run('a', second.work)];
    await settle();
    expect(started).toEqual(['first']);
    expect(queue.waiting()).toBe(1);

    first.finish();
    await settle();
    expect(started).toEqual(['first', 'second']);
    second.finish();
    expect(await Promise.all(results)).toEqual(['first', 'second']);
    expect(queue.waiting()).toBe(0);
  });

  it('serves the sites in turn, however much one of them has waiting', async () => {
    const queue = createFairQueue({ perSite: 8, total: 16 });
    const order: string[] = [];
    const note = (name: string) => (): Promise<void> => {
      order.push(name);
      return Promise.resolve();
    };
    const all = [
      queue.run('a', note('a1')),
      queue.run('a', note('a2')),
      queue.run('a', note('a3')),
      queue.run('b', note('b1')),
      queue.run('c', note('c1')),
      queue.run('b', note('b2')),
    ];
    await Promise.all(all);
    // The first site's work was under way when the others came: they are served before it is served again.
    expect(order).toEqual(['a1', 'b1', 'c1', 'a2', 'b2', 'a3']);
  });

  it('serves a site again at once while no other waits', async () => {
    const queue = createFairQueue({ perSite: 8, total: 16 });
    const order: string[] = [];
    const note = (name: string) => (): Promise<void> => {
      order.push(name);
      return Promise.resolve();
    };
    await Promise.all([queue.run('a', note('a1')), queue.run('a', note('a2'))]);
    await Promise.all([
      queue.run('a', note('a3')),
      queue.run('b', note('b1')),
      queue.run('a', note('a4')),
    ]);
    expect(order).toEqual(['a1', 'a2', 'a3', 'b1', 'a4']);
  });

  it('refuses at once what is more than a site may have waiting', async () => {
    const queue = createFairQueue({ perSite: 2, total: 8 });
    const started: string[] = [];
    const running = held(started, 'running');
    const first = queue.run('a', running.work);
    const waiting = [
      queue.run('a', () => Promise.resolve(1)),
      queue.run('a', () => Promise.resolve(2)),
    ];
    await expect(queue.run('a', () => Promise.resolve(3))).rejects.toThrow(QUEUE_FULL);
    // Another site still has room.
    const other = queue.run('b', () => Promise.resolve(4));
    running.finish();
    expect(await first).toBe('running');
    expect(await Promise.all([...waiting, other])).toEqual([1, 2, 4]);
  });

  it('refuses at once what is more than may wait in all', async () => {
    const queue = createFairQueue({ perSite: 8, total: 2 });
    const started: string[] = [];
    const running = held(started, 'running');
    const first = queue.run('a', running.work);
    const waiting = [
      queue.run('b', () => Promise.resolve(1)),
      queue.run('c', () => Promise.resolve(2)),
    ];
    await expect(queue.run('d', () => Promise.resolve(3))).rejects.toThrow(QUEUE_FULL);
    running.finish();
    await first;
    expect(await Promise.all(waiting)).toEqual([1, 2]);
    // And takes work again once there is room.
    expect(await queue.run('d', () => Promise.resolve(3))).toBe(3);
  });

  it('goes on after work that fails, and hands the failure to whoever asked', async () => {
    const queue = createFairQueue({ perSite: 8, total: 8 });
    const failed = queue.run('a', () => Promise.reject(new Error('no')));
    const thrown = queue.run('a', () => {
      throw new Error('never returned a promise');
    });
    const next = queue.run('a', () => Promise.resolve('next'));
    await expect(failed).rejects.toThrow('no');
    await expect(thrown).rejects.toThrow('never returned a promise');
    expect(await next).toBe('next');
  });

  it('takes work out of the line when its signal fires, and never starts it', async () => {
    const queue = createFairQueue({ perSite: 8, total: 8 });
    const started: string[] = [];
    const running = held(started, 'running');
    const first = queue.run('a', running.work);
    const stop = new AbortController();
    const dropped = queue.run('a', held(started, 'dropped').work, stop.signal);
    const kept = queue.run('a', () => Promise.resolve('kept'));
    await settle();
    expect(queue.waiting()).toBe(2);

    stop.abort(new Error('the page left'));
    await expect(dropped).rejects.toThrow('the page left');
    expect(queue.waiting()).toBe(1);

    running.finish();
    await first;
    expect(await kept).toBe('kept');
    expect(started).toEqual(['running']);
  });

  it('refuses work whose signal has fired already', async () => {
    const queue = createFairQueue({ perSite: 8, total: 8 });
    const started: string[] = [];
    const stop = new AbortController();
    stop.abort(new Error('too late'));
    await expect(queue.run('a', held(started, 'late').work, stop.signal)).rejects.toThrow(
      'too late',
    );
    expect(started).toEqual([]);
    expect(queue.waiting()).toBe(0);
  });

  it('leaves work that has started to watch its signal itself', async () => {
    const queue = createFairQueue({ perSite: 8, total: 8 });
    const started: string[] = [];
    const running = held(started, 'running');
    const stop = new AbortController();
    const first = queue.run('a', running.work, stop.signal);
    await settle();
    stop.abort(new Error('stop'));
    running.finish();
    expect(await first).toBe('running');
  });

  it('keeps a line that is a symbol apart from every site, one of the same name too', async () => {
    const queue = createFairQueue({ perSite: 1, total: 8 });
    const started: string[] = [];
    const own = Symbol('a');
    const running = held(started, 'running');
    const first = queue.run('a', running.work);
    const site = queue.run('a', held(started, 'site').work);
    // The site's line is full; the line of the same name that is no site's is not.
    await expect(queue.run('a', held(started, 'more').work)).rejects.toThrow('full');
    const apart = queue.run(own, held(started, 'own').work);
    expect(queue.waiting()).toBe(2);
    running.finish();
    await first;
    await settle();
    // Served in turn with the site, as another site would be.
    expect(started).toEqual(['running', 'own']);
    void site;
    void apart;
  });
});
