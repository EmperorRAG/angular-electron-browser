import { describe, expect, it, vi } from 'vitest';
import { createQuitHold } from './quit-hold';

/** A save that ends when the test says so, and the parts a hold is made of. */
function parts() {
  let end: () => void = () => undefined;
  let fail: (error: unknown) => void = () => undefined;
  const save = vi.fn(
    () =>
      new Promise<void>((resolve, reject) => {
        end = resolve;
        fail = reject;
      }),
  );
  const quit = vi.fn();
  const failed = vi.fn();
  return {
    save,
    quit,
    failed,
    holds: createQuitHold({ save, quit, failed }),
    saved: () => end(),
    notSaved: (error: unknown) => fail(error),
  };
}

/** Lets what waits on a settled promise run. */
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

describe('the hold on quitting', () => {
  it('holds the first request back and starts the save before it answers', () => {
    const { holds, save, quit } = parts();
    expect(save).not.toHaveBeenCalled();
    expect(holds()).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    expect(quit).not.toHaveBeenCalled();
  });

  it('holds every request back while the save runs, and saves no second time', async () => {
    const { holds, save, quit } = parts();
    expect(holds()).toBe(true);
    // A key that is held down: the same request, many times over, while the files are being written.
    expect(holds()).toBe(true);
    await settle();
    expect(holds()).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    expect(quit).not.toHaveBeenCalled();
  });

  it('asks the browser to quit once the save is done, and lets that request through', async () => {
    const { holds, quit, saved, failed } = parts();
    holds();
    holds();
    saved();
    await settle();
    expect(quit).toHaveBeenCalledTimes(1);
    expect(failed).not.toHaveBeenCalled();
    expect(holds()).toBe(false);
    // And any other after it: nothing is left to wait for.
    expect(holds()).toBe(false);
    expect(quit).toHaveBeenCalledTimes(1);
  });

  it('lets the request through that the hold itself makes when the save is done', async () => {
    const answers: boolean[] = [];
    let end: () => void = () => undefined;
    const holds: () => boolean = createQuitHold({
      save: () => new Promise<void>((resolve) => (end = resolve)),
      // As Electron does: asking to quit comes straight back as a request.
      quit: () => answers.push(holds()),
      failed: () => undefined,
    });
    expect(holds()).toBe(true);
    end();
    await settle();
    expect(answers).toEqual([false]);
  });

  it('leaves all the same when the save fails, and says what failed', async () => {
    const { holds, quit, failed, notSaved } = parts();
    const error = new Error('Not saved: session.json.');
    holds();
    notSaved(error);
    await settle();
    expect(failed).toHaveBeenCalledExactlyOnceWith(error);
    expect(quit).toHaveBeenCalledTimes(1);
    expect(holds()).toBe(false);
  });

  it('leaves all the same when the save throws at once', async () => {
    const error = new Error('The session could not be read.');
    const quit = vi.fn();
    const failed = vi.fn();
    const holds = createQuitHold({
      save: () => {
        throw error;
      },
      quit,
      failed,
    });
    // The request that met the throw is held back like any first one: the answer must not depend on the save.
    expect(holds()).toBe(true);
    expect(quit).not.toHaveBeenCalled();
    await settle();
    expect(failed).toHaveBeenCalledExactlyOnceWith(error);
    expect(quit).toHaveBeenCalledTimes(1);
    expect(holds()).toBe(false);
  });
});
