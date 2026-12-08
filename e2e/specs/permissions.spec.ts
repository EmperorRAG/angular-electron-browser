import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ElectronApplication, Page } from '@playwright/test';
import type { Prompt } from '@oriel/contract';
import { expect, invoke, pageByUrl, pressKey, SITE, slice, test } from '../support/app';

const PERMISSION = `${SITE}/permission`;

/** Loads a page in the tab on show and returns it. */
async function load(app: ElectronApplication, ui: Page, url: string): Promise<Page> {
  const { activeId } = await slice(ui, 'tabs');
  await invoke(ui, 'nav:go', { id: activeId ?? '', url });
  return pageByUrl(app, url);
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

/** Asks for notifications as the person would, with a click in the page, and waits for the page to ask. */
async function askForNotifications(page: Page): Promise<void> {
  // The page shows "asking" while it waits; clearing the last outcome first means no stale one is read.
  await page.locator('#result').evaluate((result) => {
    result.textContent = '';
  });
  await page.getByRole('button', { name: 'Ask for notifications' }).click();
}

test.describe('site permissions', () => {
  test('a question steps aside when the person tabs on in the page under it', async ({
    app,
    ui,
  }) => {
    const page = await load(app, ui, PERMISSION);
    await askForNotifications(page);
    const prompt = await onlyPrompt(ui);
    const question = ui.locator('ori-permission-prompt');
    await expect(question).toBeVisible();

    // Other keys are the page's own business: the question stays.
    await pressKey(app, PERMISSION, 'A');
    await pressKey(app, PERMISSION, 'Tab', 'control');
    await expect(question).toBeVisible();

    await pressKey(app, PERMISSION, 'Tab');

    // Out of the way of what the person tabs to, unanswered, and one press away in the toolbar.
    await expect(question).toHaveCount(0);
    expect((await slice(ui, 'prompts')).prompts.map((each) => each.id)).toEqual([prompt.id]);
    await expect(page.locator('#result')).toHaveText('asking');
    await ui.getByRole('button', { name: 'Show the request from this site' }).click();
    await expect(question).toBeVisible();
  });

  test('a site asks, and the person’s answer reaches the page', async ({ app, ui }) => {
    const page = await load(app, ui, PERMISSION);
    const { activeId } = await slice(ui, 'tabs');

    await askForNotifications(page);
    const prompt = await onlyPrompt(ui);
    expect(prompt).toEqual({
      kind: 'permission',
      id: prompt.id,
      tabId: activeId,
      origin: SITE,
      permission: 'notifications',
      rememberable: true,
    });
    await expect(page.locator('#result')).toHaveText('asking');

    await invoke(ui, 'prompt:permission', { id: prompt.id, allow: true, remember: false });
    await expect(page.locator('#result')).toHaveText('granted');
    expect((await slice(ui, 'prompts')).prompts).toEqual([]);

    // Nothing was kept, so the next request asks again; this time the answer is no.
    await askForNotifications(page);
    const again = await onlyPrompt(ui);
    expect(again.id).not.toBe(prompt.id);
    await invoke(ui, 'prompt:permission', { id: again.id, allow: false, remember: false });
    await expect(page.locator('#result')).toHaveText('denied');
    expect(await slice(ui, 'sitePermissions')).toEqual({ sites: [] });
  });

  test('a remembered answer is given without asking, until it is forgotten', async ({
    app,
    ui,
  }) => {
    const page = await load(app, ui, PERMISSION);

    await askForNotifications(page);
    const prompt = await onlyPrompt(ui);
    await invoke(ui, 'prompt:permission', { id: prompt.id, allow: true, remember: true });
    await expect(page.locator('#result')).toHaveText('granted');
    expect(await slice(ui, 'sitePermissions')).toEqual({
      sites: [{ origin: SITE, grants: { notifications: 'allow' } }],
    });

    // Asked again, the site gets the kept answer and nobody is asked.
    await askForNotifications(page);
    await expect(page.locator('#result')).toHaveText('granted');
    expect((await slice(ui, 'prompts')).prompts).toEqual([]);

    // Forgotten in the settings: the site has to ask again.
    await invoke(ui, 'permissions:set', {
      origin: SITE,
      permission: 'notifications',
      setting: 'ask',
    });
    expect(await slice(ui, 'sitePermissions')).toEqual({ sites: [] });
    await askForNotifications(page);
    const again = await onlyPrompt(ui);
    expect(again).toMatchObject({ kind: 'permission', origin: SITE, permission: 'notifications' });
    await expect(page.locator('#result')).toHaveText('asking');
    await invoke(ui, 'prompt:permission', { id: again.id, allow: false, remember: false });
    await expect(page.locator('#result')).toHaveText('denied');
  });

  test('a page opened from a file is asked each time, and no answer is kept for it', async ({
    app,
    ui,
  }, testInfo) => {
    // The fixture's page, saved. Every file on the computer is one origin to Chromium, so an answer kept for
    // this file would be an answer for all of them, the next download included.
    const saved = testInfo.outputPath('saved-permission.html');
    await mkdir(path.dirname(saved), { recursive: true });
    await writeFile(saved, await (await fetch(PERMISSION)).text());
    const { activeId } = await slice(ui, 'tabs');
    await invoke(ui, 'nav:go', { id: activeId ?? '', url: pathToFileURL(saved).href });
    const page = await pageByUrl(app, /^file:.*\/saved-permission\.html$/);

    await askForNotifications(page);
    const prompt = await onlyPrompt(ui);
    expect(prompt).toEqual({
      kind: 'permission',
      id: prompt.id,
      tabId: activeId,
      origin: 'file://',
      permission: 'notifications',
      rememberable: false,
    });
    // The question names no host, and offers nothing to remember.
    const question = ui.locator('ori-permission-prompt');
    await expect(question.getByRole('heading')).toHaveText('This file wants to');
    await expect(question.getByRole('button', { name: 'Allow' })).toBeVisible();
    await expect(question.getByRole('checkbox')).toHaveCount(0);

    // A window that says "remember" anyway is not obeyed.
    await invoke(ui, 'prompt:permission', { id: prompt.id, allow: true, remember: true });
    await expect(page.locator('#result')).toHaveText('granted');
    expect(await slice(ui, 'sitePermissions')).toEqual({ sites: [] });

    // Nor is an answer kept for a file from Settings or from the site information.
    await invoke(ui, 'permissions:set', {
      origin: 'file://',
      permission: 'notifications',
      setting: 'allow',
    });
    expect(await slice(ui, 'sitePermissions')).toEqual({ sites: [] });

    // So the next request asks again, and a no is not kept either.
    await askForNotifications(page);
    const again = await onlyPrompt(ui);
    expect(again.id).not.toBe(prompt.id);
    expect(again).toMatchObject({ origin: 'file://', rememberable: false });
    await invoke(ui, 'prompt:permission', { id: again.id, allow: false, remember: true });
    await expect(page.locator('#result')).toHaveText('denied');
    expect(await slice(ui, 'sitePermissions')).toEqual({ sites: [] });

    await askForNotifications(page);
    const third = await onlyPrompt(ui);
    await expect(page.locator('#result')).toHaveText('asking');
    await invoke(ui, 'prompt:permission', { id: third.id, allow: false, remember: false });
    await expect(page.locator('#result')).toHaveText('denied');

    // The site information says why there is no answer to change.
    await ui.getByRole('button', { name: /view site information/i }).click();
    const info = ui.getByRole('dialog', { name: 'This file' });
    await expect(info).toContainText('Oriel asks each time a file wants a permission.');
    await expect(info.getByRole('radiogroup')).toHaveCount(0);
  });

  test('leaving the page ends the question it was waiting on', async ({ app, ui }) => {
    const page = await load(app, ui, PERMISSION);
    await askForNotifications(page);
    const prompt = await onlyPrompt(ui);

    await load(app, ui, `${SITE}/hello`);
    // The question is withdrawn and refused, and nothing is kept for the site.
    await expect.poll(async () => (await slice(ui, 'prompts')).prompts).toEqual([]);
    expect(await slice(ui, 'sitePermissions')).toEqual({ sites: [] });
    // An answer that arrives late reaches nobody.
    await invoke(ui, 'prompt:permission', { id: prompt.id, allow: true, remember: true });
    expect(await slice(ui, 'sitePermissions')).toEqual({ sites: [] });

    // Nothing is left waiting on the old question: back on the page, a new request asks afresh.
    const back = await load(app, ui, PERMISSION);
    await askForNotifications(back);
    const fresh = await onlyPrompt(ui);
    expect(fresh.id).not.toBe(prompt.id);
    await invoke(ui, 'prompt:permission', { id: fresh.id, allow: true, remember: false });
    await expect(back.locator('#result')).toHaveText('granted');
  });
});
