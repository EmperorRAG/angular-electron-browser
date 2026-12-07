import type { ElectronApplication, Page } from '@playwright/test';
import { expect, invoke, pageByUrl, SITE, slice, test } from '../support/app';

const NOTES = `${SITE}/beforeunload`;
const HELLO = `${SITE}/hello`;
const LEAVE = 0;
const STAY = 1;

/**
 * The leave question is the browser's one native dialog, and a test cannot press its buttons. This stands in
 * for it: it notes what was asked and answers with the button the test chose.
 */
async function answerWith(
  app: ElectronApplication,
  button: typeof LEAVE | typeof STAY,
): Promise<void> {
  await app.evaluate(({ dialog }, answer) => {
    const scope = globalThis as unknown as { leaveAsked?: string[] };
    const asked = (scope.leaveAsked ??= []);
    (
      dialog as unknown as { showMessageBoxSync: (...args: unknown[]) => number }
    ).showMessageBoxSync = (...args) => {
      const options = args.at(-1) as {
        readonly message: string;
        readonly detail: string;
        readonly buttons: readonly string[];
      };
      asked.push(`${options.message} ${options.detail} [${options.buttons.join(' | ')}]`);
      return answer;
    };
  }, button);
}

function asked(app: ElectronApplication): Promise<string[]> {
  return app.evaluate(() => [
    ...((globalThis as unknown as { leaveAsked?: string[] }).leaveAsked ?? []),
  ]);
}

const addresses = async (ui: Page): Promise<string[]> =>
  (await slice(ui, 'tabs')).tabs.map((tab) => tab.url);

/** Shows the notes page in the first tab and types in it: from then on the page asks before it is left. */
async function writeNote(app: ElectronApplication, ui: Page): Promise<{ page: Page; id: string }> {
  const id = (await slice(ui, 'tabs')).activeId ?? '';
  await invoke(ui, 'nav:go', { id, url: NOTES });
  const page = await pageByUrl(app, NOTES);
  await page.getByLabel('Note').fill('kelp');
  return { page, id };
}

test.describe('a page with work that is not saved', () => {
  test('is reloaded or left only when the person says so', async ({ app, ui }) => {
    const { page, id } = await writeNote(app, ui);

    await answerWith(app, STAY);
    await invoke(ui, 'nav:reload', { id });
    await expect
      .poll(() => asked(app))
      .toEqual([
        'Leave this page? Changes you made on “Leave check” may not be saved. [Leave page | Stay on page]',
      ]);
    await expect(page.getByLabel('Note')).toHaveValue('kelp');

    await invoke(ui, 'nav:go', { id, url: HELLO });
    await expect.poll(() => asked(app)).toHaveLength(2);
    expect(await addresses(ui)).toEqual([NOTES]);
    await expect(page.getByLabel('Note')).toHaveValue('kelp');
    // Nothing is left over from the journey that was called off.
    await expect.poll(async () => (await slice(ui, 'tabs')).tabs[0]?.pendingUrl).toBeNull();

    await answerWith(app, LEAVE);
    await invoke(ui, 'nav:go', { id, url: HELLO });
    await expect.poll(() => addresses(ui)).toEqual([HELLO]);
    expect(await asked(app)).toHaveLength(3);
  });

  test('keeps its tab open, or lets it close, as the person says', async ({ app, ui }) => {
    const { id } = await writeNote(app, ui);
    await invoke(ui, 'tab:new', { url: HELLO, background: true });

    await answerWith(app, STAY);
    await invoke(ui, 'tab:close', { id });
    await expect
      .poll(() => asked(app))
      .toEqual([
        'Close this tab? Changes you made on “Leave check” may not be saved. [Close tab | Keep tab open]',
      ]);
    expect(await addresses(ui)).toEqual([NOTES, HELLO]);

    await answerWith(app, LEAVE);
    await invoke(ui, 'tab:close', { id });
    await expect.poll(() => addresses(ui)).toEqual([HELLO]);
    expect(await asked(app)).toHaveLength(2);

    // A tab closed this way comes back like any other, where it was.
    await invoke(ui, 'tab:reopen');
    await expect.poll(() => addresses(ui)).toEqual([NOTES, HELLO]);
  });

  test('is brought to the front when the question is about a tab in the background', async ({
    app,
    ui,
  }) => {
    const { id } = await writeNote(app, ui);
    const other = await invoke(ui, 'tab:new', { url: HELLO });
    await expect.poll(async () => (await slice(ui, 'tabs')).activeId).toBe(other);

    await answerWith(app, STAY);
    await invoke(ui, 'tab:close', { id });

    await expect.poll(() => asked(app)).toHaveLength(1);
    await expect.poll(async () => (await slice(ui, 'tabs')).activeId).toBe(id);
  });
});

test.describe('closing a tab', () => {
  test('asks nothing of a page with nothing to lose, or of one that crashed', async ({
    app,
    ui,
  }) => {
    await answerWith(app, STAY);
    const first = (await slice(ui, 'tabs')).activeId ?? '';
    await invoke(ui, 'nav:go', { id: first, url: HELLO });
    await pageByUrl(app, HELLO);
    const second = await invoke(ui, 'tab:new', { url: `${SITE}/second` });
    const third = await invoke(ui, 'tab:new', { url: NOTES });
    await pageByUrl(app, NOTES);

    await invoke(ui, 'tab:close', { id: third });
    await expect.poll(async () => (await slice(ui, 'tabs')).tabs.length).toBe(2);

    // The page's process is killed outright, as a system that runs out of memory kills it. A crash asked of
    // the page itself (`forcefullyCrashRenderer`) can be slow to show: on the hosted Linux runner the page was
    // not reported gone ten seconds later.
    await app.evaluate(({ webContents }, address) => {
      const page = webContents.getAllWebContents().find((each) => each.getURL() === address);
      if (page) {
        process.kill(page.getOSProcessId(), 'SIGKILL');
      }
    }, HELLO);
    await expect.poll(async () => (await slice(ui, 'tabs')).tabs[0]?.crashed).toBe(true);
    await invoke(ui, 'tab:close', { id: first });

    await expect
      .poll(async () => (await slice(ui, 'tabs')).tabs.map((tab) => tab.id))
      .toEqual([second]);
    expect(await asked(app)).toEqual([]);
  });
});
