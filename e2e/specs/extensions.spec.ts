import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { invoke, UI } from '../support/app';
import {
  answerQuestions,
  command,
  enable,
  expect,
  extensionsOf,
  hostViews,
  HOST_VIEW,
  itemOf,
  mainLives,
  openExtensionsPage,
  questionsAsked,
  rowOf,
  statusesSeen,
  statusLineOf,
  statusOf,
  test,
  toggleOf,
  turnOn,
  viewLines,
  watchStatuses,
} from '../support/extensions';

/**
 * The extension platform, as a person meets it and as hostile extensions try it (plan B1, "Verification"). Every
 * test starts Oriel on a fresh profile with the tests' extensions (`e2e/fixtures/extensions/`) as further
 * built-ins, every one of them off. Main's questions are boxes of the system's: a stand-in in the main process
 * notes each and answers it (`answerQuestions`). No test here takes the keyboard's focus.
 */

/** Every test extension, by id and name, as the fixtures' manifests say. */
const FIXTURES: readonly { readonly id: string; readonly name: string }[] = [
  { id: 'crasher', name: 'Crasher' },
  { id: 'escaper', name: 'Escaper' },
  { id: 'flooder', name: 'Flooder' },
  { id: 'sample', name: 'Sample' },
  { id: 'stuck', name: 'Stuck' },
  { id: 'thrower', name: 'Thrower' },
  { id: 'unguarded', name: 'Unguarded' },
  { id: 'unpermitted', name: 'Unpermitted' },
];

/** The status lines of the plan's Appendix C, to the letter. */
const OFF = 'Off';
const IDLE = 'On. It starts when it is needed.';
const RUNNING = 'Running';
const STARTING = 'Starting…';
const WAITING = 'It stopped. Oriel starts it again when it is needed.';
const MESSAGE = 'Oriel stopped it: it sent a message no extension may send.';
const FLOOD = 'Oriel stopped it: it sent too many messages.';
const START = 'Oriel stopped it: it did not start within 30 seconds.';
const SCRIPT = 'Its script failed as it started.';
const PRIVATE =
  'This is a private window. Extensions are changed in another window, and none of them sees this one.';

/** The toolbar's Extensions button. */
const extensionsButton = (ui: Page): Locator =>
  ui.getByRole('button', { name: 'Extensions', exact: true });

/** The toolbar's Extensions popup. */
const extensionsPopup = (ui: Page): Locator =>
  ui.getByRole('dialog', { name: 'Extensions', exact: true });

/** One extension's section of the popup, by the heading Oriel writes for it. */
const sectionOf = (ui: Page, id: string): Locator =>
  extensionsPopup(ui).locator(`section[data-ori-entry="${id}"]`);

/** An extension's "Start again" on the Extensions page. */
const startAgainOf = (ui: Page, id: string): Locator =>
  rowOf(ui, id).getByRole('button', { name: 'Start again', exact: true });

/** Turns `id` on (main's question answered yes), opens the Extensions page and sends `name`, its first event. */
async function startWith(
  app: ElectronApplication,
  ui: Page,
  id: string,
  name: string,
): Promise<void> {
  await enable(app, ui, id);
  await openExtensionsPage(ui);
  await expect(statusLineOf(ui, id)).toHaveText(IDLE);
  await command(ui, id, name);
}

/** The extension ended broken, as the page and the slice say, with "Start again", and no host is left. */
async function brokenWith(
  app: ElectronApplication,
  ui: Page,
  id: string,
  why: 'message' | 'flood' | 'start' | 'script',
  words: string,
  timeout?: number,
): Promise<void> {
  await expect(statusLineOf(ui, id)).toHaveText(words, { timeout });
  expect(await statusOf(ui, id)).toEqual({ kind: 'broken', why });
  await expect(startAgainOf(ui, id)).toBeVisible();
  await expect.poll(() => hostViews(app)).toBe(0);
}

test.describe('the extension platform', () => {
  test('a sample extension is turned on, its button pressed, its view drawn', async ({
    app,
    ui,
  }) => {
    await openExtensionsPage(ui);

    // Claude, built in, and the tests' extensions, every one off.
    const { items, locked } = await extensionsOf(ui);
    expect(locked).toBeNull();
    expect(items.map((item) => item.id).sort()).toEqual(
      ['claude', ...FIXTURES.map((each) => each.id)].sort(),
    );
    for (const item of items) {
      expect(item, item.id).toMatchObject({ enabled: false, status: { kind: 'off' } });
      await expect(statusLineOf(ui, item.id)).toHaveText(OFF);
      await expect(toggleOf(ui, item.name)).not.toBeChecked();
    }
    await expect(rowOf(ui, 'claude')).toContainText('Built into Oriel');
    // With every extension off, the toolbar offers none.
    await expect(extensionsButton(ui)).toHaveCount(0);

    // The switch asks main, and main asks the person in a box of the system's on this window.
    await answerQuestions(app, 'yes');
    await toggleOf(ui, 'Sample').click();
    await expect.poll(() => questionsAsked(app)).toHaveLength(1);
    expect((await questionsAsked(app))[0]).toEqual({
      type: 'question',
      message: 'Turn on “Sample”?',
      detail: 'It may only show a button. It never sees a private window.',
      buttons: ['Turn on', 'Cancel'],
      defaultId: 1,
      cancelId: 1,
      checkboxLabel: null,
      parent: true,
    });

    // On, idle: the host starts at the first event, not before.
    await expect(statusLineOf(ui, 'sample')).toHaveText(IDLE);
    await expect(toggleOf(ui, 'Sample')).toBeChecked();
    expect(await statusOf(ui, 'sample')).toEqual({ kind: 'idle' });
    expect(await hostViews(app)).toBe(0);

    // The toolbar's Extensions button comes, and its popup has a section headed "Sample". Opening it is no event.
    await expect(extensionsButton(ui)).toBeVisible();
    await extensionsButton(ui).click();
    await expect(extensionsPopup(ui)).toBeVisible();
    await expect(
      sectionOf(ui, 'sample').getByRole('heading', { level: 3, name: 'Sample' }),
    ).toBeVisible();
    expect(await hostViews(app)).toBe(0);
    // Before its first view the section is its heading alone: it shows no status and offers none of the
    // manifest's commands. The plan puts the status words on the Extensions page (asserted above), and P7's popup
    // holds a view and Oriel's control rows only, so this is not asserted as right: it is a finding for the keeper
    // (HO/reviews/t2.md, finding 2). The first event is sent as its button would send it.
    await expect(sectionOf(ui, 'sample').getByRole('button')).toHaveCount(0);

    await watchStatuses(ui, 'sample');
    await command(ui, 'sample', 'greet');

    // The first event starts the host: starting, then running.
    await expect(statusLineOf(ui, 'sample')).toHaveText(RUNNING);
    expect((await statusesSeen(ui, 'sample')).filter((kind) => kind !== 'idle')).toEqual([
      'starting',
      'running',
    ]);
    expect(await hostViews(app)).toBe(1);

    // Its view, drawn by Oriel as text: the markup it wrote is its text, and no element.
    const section = sectionOf(ui, 'sample');
    await expect(section.locator('.action-view__text')).toHaveText([
      'Hello from the sample.',
      '<b>not bold</b>',
    ]);
    await expect(section.locator('b')).toHaveCount(0);
    expect(await viewLines(ui, 'sample')).toEqual(['Hello from the sample.', '<b>not bold</b>']);
    // The second line in the tone it asked for, muted, which Oriel draws; the first in the normal one.
    expect((await itemOf(ui, 'sample')).action?.view?.lines.map((line) => line.tone)).toEqual([
      'normal',
      'muted',
    ]);
    await expect(section.locator('.action-view__line--muted')).toHaveText(['<b>not bold</b>']);
    await expect(section.locator('.action-view__line--warning')).toHaveCount(0);
    await expect(section.locator('.extensions__badge')).toHaveText('1');
    // Its buttons carry the manifest's titles, never words of the view's.
    await expect(section.getByRole('button')).toHaveText(['Say hello', 'Count']);
    await section.getByRole('button', { name: 'Count', exact: true }).click();
    await expect(section.locator('.extensions__badge')).toHaveText('2');
    await section.getByRole('button', { name: 'Count', exact: true }).click();
    await expect(section.locator('.extensions__badge')).toHaveText('3');

    // Turned off from the page, its host ends.
    await ui.keyboard.press('Escape');
    await expect(extensionsPopup(ui)).toHaveCount(0);
    await toggleOf(ui, 'Sample').click();
    await expect(statusLineOf(ui, 'sample')).toHaveText(OFF);
    await expect.poll(() => hostViews(app)).toBe(0);
    expect(await statusOf(ui, 'sample')).toEqual({ kind: 'off' });
    // Turning off asks nothing.
    expect(await questionsAsked(app)).toHaveLength(1);
  });

  test('turning one on, cancelled, changes nothing', async ({ app, ui }) => {
    await openExtensionsPage(ui);
    const before = await extensionsOf(ui);
    await answerQuestions(app, 'no');
    await toggleOf(ui, 'Sample').click();
    await expect.poll(() => questionsAsked(app)).toHaveLength(1);
    // The row puts its switch back, since nothing on main's side changed.
    await expect(toggleOf(ui, 'Sample')).not.toBeChecked();
    await expect(statusLineOf(ui, 'sample')).toHaveText(OFF);
    expect(await extensionsOf(ui)).toEqual(before);
    expect(await hostViews(app)).toBe(0);
    await expect(extensionsButton(ui)).toHaveCount(0);
  });

  test('a private window changes nothing', async ({ app, ui }) => {
    // On in the normal window, as a person turns it on there, so that the normal window's toolbar offers it.
    await turnOn(app, ui, 'sample');
    await expect(extensionsButton(ui)).toBeVisible();
    // Sample's question: every question after it would be the private window's doing.
    const asked = (await questionsAsked(app)).length;
    expect(asked).toBe(1);

    await invoke(ui, 'command:run', { id: 'window.newPrivate' });
    const windowUis = (): Page[] => app.windows().filter((each) => UI.test(each.url()));
    await expect.poll(() => windowUis().length).toBe(2);
    const privateUi = windowUis().find((each) => each !== ui);
    if (!privateUi) {
      throw new Error('The private window did not open.');
    }
    await privateUi.waitForSelector('ori-root [role="tab"]');
    expect((await extensionsOf(privateUi)).locked).toBe('private');

    await openExtensionsPage(privateUi);
    await expect(privateUi.getByText(PRIVATE, { exact: true })).toBeVisible();
    for (const { name } of [{ name: 'Claude' }, ...FIXTURES]) {
      await expect(toggleOf(privateUi, name)).toBeDisabled();
    }
    // A press on a disabled switch sends nothing, and so asks nothing.
    await toggleOf(privateUi, 'Flooder').click({ force: true });
    await expect(toggleOf(privateUi, 'Flooder')).not.toBeChecked();
    expect(await questionsAsked(app)).toHaveLength(asked);
    // The private window's toolbar shows no Extensions button, though one is on.
    await expect(extensionsButton(privateUi)).toHaveCount(0);

    // Main refuses the window's requests to change one, and asks nothing.
    await expect(
      invoke(privateUi, 'extensions:enable', { id: 'flooder', on: true }),
    ).rejects.toThrow(/refused/);
    await expect(
      invoke(privateUi, 'extensions:enable', { id: 'sample', on: false }),
    ).rejects.toThrow(/refused/);
    expect(await questionsAsked(app)).toHaveLength(asked);
    expect(await itemOf(ui, 'flooder')).toMatchObject({ enabled: false });
    expect(await itemOf(ui, 'sample')).toMatchObject({ enabled: true });
  });

  test('a flood ends the host, and "Start again" brings it back', async ({ app, ui }) => {
    await startWith(app, ui, 'flooder', 'flood');
    await brokenWith(app, ui, 'flooder', 'flood', FLOOD);
    await startAgainOf(ui, 'flooder').click();
    await expect(statusLineOf(ui, 'flooder')).toHaveText(IDLE);
    expect(await statusOf(ui, 'flooder')).toEqual({ kind: 'idle' });
    await mainLives(app, ui);
  });

  for (const [name, what] of [
    ['minus', 'a call numbered -1'],
    ['extra', 'a call with a key the shape does not name'],
    ['port', 'a message that carries a port'],
    ['twice', 'a call whose number repeats the last one'],
    ['done', 'a done for an event never sent'],
    ['huge', 'one message of more than 9,000,000 units'],
  ] as const) {
    test(`a shape no extension may send ends the host: ${what}`, async ({ app, ui }) => {
      await startWith(app, ui, 'unguarded', name);
      // The huge message is built, posted and measured: it may take a moment.
      await brokenWith(app, ui, 'unguarded', 'message', MESSAGE, 20_000);
      await mainLives(app, ui);
    });
  }

  test('a call that was not granted is answered, and the host lives', async ({ app, ui }) => {
    await startWith(app, ui, 'unpermitted', 'try');
    await expect
      .poll(() => viewLines(ui, 'unpermitted'))
      .toEqual([
        'automation.targets: permission',
        'nothing.there: unknown',
        'action.setView: arguments',
      ]);
    await expect(statusLineOf(ui, 'unpermitted')).toHaveText(RUNNING);
    expect(await statusOf(ui, 'unpermitted')).toEqual({ kind: 'running' });
    expect(await hostViews(app)).toBe(1);
  });

  test('a hang at start ends the host after 30 seconds', async ({ app, ui }) => {
    test.setTimeout(90_000);
    await enable(app, ui, 'stuck');
    await openExtensionsPage(ui);
    await expect(statusLineOf(ui, 'stuck')).toHaveText(IDLE);
    // The 30 seconds run from the first event, which starts the host: measured from just before it is sent.
    const started = Date.now();
    await command(ui, 'stuck', 'start');
    await expect(statusLineOf(ui, 'stuck')).toHaveText(STARTING);
    expect(await statusOf(ui, 'stuck')).toEqual({ kind: 'starting' });
    // Still starting a moment before the limit (`HOST_LIMITS.startMs`: no variable shortens it)...
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, started + 29_000 - Date.now())));
    expect(await statusOf(ui, 'stuck')).toEqual({ kind: 'starting' });
    await expect(statusLineOf(ui, 'stuck')).toHaveText(STARTING);
    expect(await hostViews(app)).toBe(1);
    // ...and broken soon after it.
    await brokenWith(app, ui, 'stuck', 'start', START, 15_000);
    expect(Date.now() - started).toBeGreaterThanOrEqual(30_000);
    await mainLives(app, ui);
  });

  test('a throw at start ends the host', async ({ app, ui }) => {
    await startWith(app, ui, 'thrower', 'start');
    await brokenWith(app, ui, 'thrower', 'script', SCRIPT);
    await mainLives(app, ui);
  });

  test('a host that runs out of memory is started again at the next event', async ({ app, ui }) => {
    // One death takes about a second on an M-series Mac, and its renderer about 3.7 GB before it ends: this test
    // holds one death, and the next one counts them by ending the renderer from main.
    test.setTimeout(90_000);
    await startWith(app, ui, 'crasher', 'crash');
    await expect(statusLineOf(ui, 'crasher')).toHaveText(WAITING, { timeout: 60_000 });
    expect(await statusOf(ui, 'crasher')).toEqual({ kind: 'waiting' });
    await expect.poll(() => hostViews(app)).toBe(0);
    await mainLives(app, ui);
    // After the first delay (1 second), the next event starts a new host, which runs.
    await expect.poll(() => statusOf(ui, 'crasher')).toEqual({ kind: 'idle' });
    await command(ui, 'crasher', 'ping');
    await expect.poll(() => viewLines(ui, 'crasher')).toEqual(['Alive.']);
    expect(await statusOf(ui, 'crasher')).toEqual({ kind: 'running' });
    expect(await hostViews(app)).toBe(1);
  });

  test('a host that dies four times in ten minutes is stopped until the person starts it again', async ({
    app,
    ui,
  }) => {
    // Delays of 1, 5 and 30 seconds between the deaths (`restartDelay` in `ai-policy.ts`).
    test.setTimeout(120_000);
    const DELAYS = [1_000, 5_000, 30_000];
    await enable(app, ui, 'crasher');
    await openExtensionsPage(ui);
    let diedAt = 0;
    for (let death = 1; death <= 4; death += 1) {
      await expect
        .poll(() => statusOf(ui, 'crasher'), { timeout: 40_000, intervals: [100] })
        .toEqual({ kind: 'idle' });
      const delay = DELAYS[death - 2];
      if (delay !== undefined) {
        // The delay ran its length from the death, and not much longer: main's timer starts once it has seen the
        // renderer go, after it was killed.
        const waited = Date.now() - diedAt;
        expect(waited, `the delay after death ${death - 1}`).toBeGreaterThanOrEqual(delay);
        expect(waited, `the delay after death ${death - 1}`).toBeLessThan(delay + 5_000);
      }
      await command(ui, 'crasher', 'ping');
      await expect.poll(() => statusOf(ui, 'crasher')).toEqual({ kind: 'running' });
      diedAt = Date.now();
      // The host's process is killed outright, as a system out of memory kills it (leave.spec.ts does the same).
      // A crash asked of the renderer (`forcefullyCrashRenderer`) is a crash by a signal on Linux, which a system
      // with a crash collector holds in its core dump: on the hosted Linux runner it was not reported gone ten
      // seconds later. A kill makes no core dump.
      await app.evaluate(({ webContents }, pattern) => {
        for (const each of webContents.getAllWebContents()) {
          if (!each.isDestroyed() && new RegExp(pattern).test(each.getURL())) {
            process.kill(each.getOSProcessId(), 'SIGKILL');
          }
        }
      }, HOST_VIEW.source);
      if (death < 4) {
        await expect
          .poll(() => statusOf(ui, 'crasher'), { intervals: [50] })
          .toEqual({ kind: 'waiting' });
        await expect(statusLineOf(ui, 'crasher')).toHaveText(WAITING);
        await expect.poll(() => hostViews(app)).toBe(0);
        if (death > 1) {
          // An event inside the delay (here 5 or 30 seconds) starts no host: main answers it busy.
          await command(ui, 'crasher', 'ping');
          await new Promise((resolve) => setTimeout(resolve, 500));
          expect(await hostViews(app)).toBe(0);
          expect(await statusOf(ui, 'crasher')).toEqual({ kind: 'waiting' });
        }
      }
      await expect.poll(() => hostViews(app)).toBe(0);
    }
    await expect.poll(() => statusOf(ui, 'crasher')).toEqual({ kind: 'stopped', deaths: 4 });
    await expect(statusLineOf(ui, 'crasher')).toHaveText('It stopped 4 times in 10 minutes.');
    await expect(startAgainOf(ui, 'crasher')).toBeVisible();

    // No host starts at the next event.
    await command(ui, 'crasher', 'ping');
    await new Promise((resolve) => setTimeout(resolve, 2_000));
    expect(await hostViews(app)).toBe(0);
    expect(await statusOf(ui, 'crasher')).toEqual({ kind: 'stopped', deaths: 4 });

    // "Start again" does.
    await startAgainOf(ui, 'crasher').click();
    await expect(statusLineOf(ui, 'crasher')).toHaveText(IDLE);
    await command(ui, 'crasher', 'ping');
    await expect.poll(() => statusOf(ui, 'crasher')).toEqual({ kind: 'running' });
    await mainLives(app, ui);
  });
});
