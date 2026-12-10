import type { ElectronApplication } from '@playwright/test';

/**
 * Every Oriel the tests start is held to two things: it quits when it is asked, and its main process throws
 * nothing that nothing catches. Neither is left to Playwright's worker.
 *
 * Why: on the hosted macOS runner (pull request #7, CI round 1) one Oriel neither went on nor quit. Its test
 * timed out without a word of where, and Playwright's worker, which closes whatever a test left running, waited
 * 45 seconds more for it, outside any test: that error failed the run although the test passed on its retry.
 *
 * - Electron answers an exception that nothing in the main process catches with a box of the system's, and the main
 *   process waits in that box: on a runner nobody presses it, and Oriel never quits. Here a listener of the tests'
 *   own writes the exception's stack to the process's error stream instead, and the test fails with it.
 * - `app.close()` waits `QUIT_LIMIT_MS` at most. An Oriel still running then is asked whether its main process
 *   answers, and killed; the test fails, saying which.
 * - At the end of each test (`quitAll`, from the `profile` fixture), an Oriel the test left running is closed the
 *   same way, and what went wrong above fails the test.
 */

/**
 * How long Oriel may take to quit once asked. It takes about 50 ms on an M-series Mac; the longest wait its quit
 * is built with is the endpoint's grace for a program to go (3 seconds, `CLOSE_GRACE_MS`).
 */
export const QUIT_LIMIT_MS = 20_000;

/** How long a main process that did not quit has to answer whether it still runs JavaScript at all. */
const ANSWER_LIMIT_MS = 2_000;

/** How a stack of the main process's is marked on its error stream, as JSON after the mark. */
const UNCAUGHT = 'oriel-e2e:uncaught ';

/** The Oriels started and not yet ended. */
const running = new Set<ElectronApplication>();

/** What went wrong since the last test ended: each a sentence of the test's error. */
const problems: string[] = [];

type Within<T> = { readonly done: true; readonly value: T } | { readonly done: false };

/** `promise`'s value if it comes within `ms`. */
async function within<T>(promise: Promise<T>, ms: number): Promise<Within<T>> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<Within<T>>((resolve) => {
    timer = setTimeout(() => resolve({ done: false }), ms);
  });
  try {
    return await Promise.race([promise.then((value) => ({ done: true as const, value })), late]);
  } finally {
    clearTimeout(timer);
  }
}

/** Notes every stack the main process marks on its error stream. */
function hearUncaught(app: ElectronApplication): void {
  let heard = '';
  app.process().stderr?.on('data', (chunk: Buffer | string) => {
    heard += chunk.toString();
    for (let end = heard.indexOf('\n'); end >= 0; end = heard.indexOf('\n')) {
      const line = heard.slice(0, end);
      heard = heard.slice(end + 1);
      const at = line.indexOf(UNCAUGHT);
      if (at < 0) {
        continue;
      }
      let stack = line.slice(at + UNCAUGHT.length);
      try {
        stack = String(JSON.parse(stack));
      } catch {
        // The line as it came.
      }
      problems.push(`Oriel's main process threw where nothing caught it:\n${stack}`);
    }
  });
}

/** Closes `app` with Playwright's own `close`, within `QUIT_LIMIT_MS`; kills it, and notes why, if it does not quit. */
async function quitWithin(app: ElectronApplication, close: () => Promise<void>): Promise<void> {
  const quit = close();
  if ((await within(quit, QUIT_LIMIT_MS)).done) {
    return;
  }
  const answered = await within(
    app.evaluate(() => true).catch(() => false),
    ANSWER_LIMIT_MS,
  );
  app.process().kill('SIGKILL');
  await within(
    quit.catch(() => undefined),
    ANSWER_LIMIT_MS,
  );
  problems.push(
    `Oriel did not quit within ${QUIT_LIMIT_MS / 1000} seconds of being asked, and was killed. ` +
      (answered.done && answered.value
        ? 'Its main process still answered: what held it was the quit itself.'
        : 'Its main process did not answer either: something held it, such as a box of the system’s.'),
  );
}

/**
 * Holds an Oriel just started to the rules above: the listener for what nothing catches, and a `close` within
 * `QUIT_LIMIT_MS` that never throws for a quit that did not come (the test's own error stays its first).
 */
export async function holdToQuit(app: ElectronApplication): Promise<ElectronApplication> {
  running.add(app);
  app.once('close', () => running.delete(app));
  hearUncaught(app);
  await app
    .evaluate((_electron, mark) => {
      process.on('uncaughtException', (error: unknown) => {
        const stack =
          error instanceof Error
            ? (error.stack ?? `${error.name}: ${error.message}`)
            : String(error);
        process.stderr.write(`${mark}${JSON.stringify(stack)}\n`);
      });
    }, UNCAUGHT)
    // An Oriel that has ended already throws nothing more.
    .catch(() => undefined);
  const close = app.close.bind(app);
  app.close = () => quitWithin(app, close);
  return app;
}

/**
 * The end of a test: every Oriel it left running is closed within the limit, and what went wrong since the last
 * test's end (an Oriel that did not quit, a throw that nothing caught) fails the test.
 */
export async function quitAll(): Promise<void> {
  for (const app of [...running]) {
    await app.close().catch(() => undefined);
  }
  const found = problems.splice(0);
  if (found.length > 0) {
    throw new Error(found.join('\n\n'));
  }
}
