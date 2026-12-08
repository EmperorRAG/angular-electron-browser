import type { ElectronApplication, Locator, Page } from '@playwright/test';
import type { Prompt } from '@oriel/contract';
import { expect, invoke, pageByUrl, SITE, slice, test } from '../support/app';

const EXTERNAL = `${SITE}/external`;
const MAIL = 'mailto:crew@radio.example';

/** Loads the page in the tab on show and returns it. */
async function load(app: ElectronApplication, ui: Page): Promise<Page> {
  const { activeId } = await slice(ui, 'tabs');
  await invoke(ui, 'nav:go', { id: activeId ?? '', url: EXTERNAL });
  const page = await pageByUrl(app, EXTERNAL);
  await expect(page.locator('#state')).toHaveText('waiting');
  return page;
}

/**
 * Clicks as a mouse does. A navigation the browser cancels leaves Playwright waiting for it to finish, so a click
 * that starts one is made with the mouse alone, which does not wait, and the page is not asked anything after it.
 */
async function clickWithMouse(page: Page, target: Locator): Promise<void> {
  const box = await target.boundingBox();
  if (!box) {
    throw new Error('Nothing to click.');
  }
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

/** Waits for the one prompt there is, and returns it. */
async function onlyPrompt(ui: Page): Promise<Prompt> {
  await expect.poll(async () => (await slice(ui, 'prompts')).prompts.length).toBe(1);
  const [prompt] = (await slice(ui, 'prompts')).prompts;
  if (!prompt) {
    throw new Error('The prompt went away.');
  }
  return prompt;
}

/**
 * Checks that the tab is still on the page and that the page still runs. Electron is asked rather than Playwright,
 * which takes the cancelled navigation for one that has not finished yet.
 */
async function expectStillOnPage(app: ElectronApplication, ui: Page): Promise<void> {
  const { tabs } = await slice(ui, 'tabs');
  expect(tabs.map((tab) => tab.url)).toEqual([EXTERNAL]);
  const title = await app.evaluate(
    ({ webContents }, address) =>
      webContents
        .getAllWebContents()
        .find((each) => each.getURL() === address)
        ?.executeJavaScript('document.title') as Promise<unknown> | undefined,
    EXTERNAL,
  );
  expect(title).toBe('External link check');
}

/** Refuses the question; the tab stays where it was. */
async function refuse(app: ElectronApplication, ui: Page, prompt: Prompt): Promise<void> {
  await invoke(ui, 'prompt:external', { id: prompt.id, allow: false });
  await expect.poll(async () => (await slice(ui, 'prompts')).prompts).toEqual([]);
  await expectStillOnPage(app, ui);
}

// Every question here is answered no: a test never lets the system start a real app.
test.describe('addresses of other apps', () => {
  test('a link to another app asks first, and a no leaves the tab on its page', async ({
    app,
    ui,
  }) => {
    const page = await load(app, ui);
    const { activeId } = await slice(ui, 'tabs');

    await clickWithMouse(page, page.getByRole('link', { name: 'Write to the crew' }));
    const prompt = await onlyPrompt(ui);
    expect(prompt).toEqual({
      kind: 'external',
      id: prompt.id,
      tabId: activeId,
      origin: SITE,
      scheme: 'mailto',
      url: MAIL,
    });
    await refuse(app, ui, prompt);
  });

  test('a page may still ask a few seconds after the person acted in it', async ({ app, ui }) => {
    const page = await load(app, ui);

    await page.getByRole('button', { name: 'Write to the crew in 3 seconds' }).click();
    await expect(page.locator('#state')).toHaveText('counting down');
    expect((await slice(ui, 'prompts')).prompts).toEqual([]);

    // The page goes to the address 3 seconds after the click, within the 5 seconds a click allows.
    await expect
      .poll(async () => (await slice(ui, 'prompts')).prompts.length, { timeout: 8_000 })
      .toBe(1);
    const prompt = await onlyPrompt(ui);
    expect(prompt).toMatchObject({ kind: 'external', origin: SITE, scheme: 'mailto', url: MAIL });
    await refuse(app, ui, prompt);
  });

  test('a page the person has not acted in cannot ask', async ({ app, ui }) => {
    const page = await load(app, ui);

    // No click and no key: the page goes to the address on its own.
    await page.evaluate((address) => {
      location.href = address;
    }, MAIL);
    // Give a question every chance to arrive before saying none did.
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect((await slice(ui, 'prompts')).prompts).toEqual([]);
    await expectStillOnPage(app, ui);
  });
});
