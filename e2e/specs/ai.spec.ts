import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import {
  AI,
  ask,
  availability,
  available,
  chunks,
  conversation,
  hostPids,
  keepConversations,
  killHost,
  load,
  onlyPrompt,
  prompts,
  start,
  startAndAnswer,
  state,
  switchOn,
  type Surface,
} from '../support/ai';
import {
  expect,
  invoke,
  launchApp,
  pageByUrl,
  SITE,
  slice,
  test as base,
  UI,
} from '../support/app';
import { catalogueFor, DOWNLOAD, modelStatus, newRun } from '../support/model';

/**
 * The language model as a page meets it: Chromium's own Prompt API (`LanguageModel`), answered by the AI host,
 * a utility process, and allowed or refused by the main process. The host runs the engine that answers by rule
 * (ORIEL_AI_ENGINE=scripted, which only an unpackaged Oriel takes), and the model's file is the fixture site's
 * small one: everything round the model is real, and nothing is downloaded from anywhere else.
 * `ai-engine.spec.ts` runs the engine that runs a model.
 */

/** The fixture site under its other name: another site. */
const OTHER_SITE = SITE.replace('127.0.0.1', 'localhost');
/** An answer of about ten seconds: long enough to be stopped in the middle of. */
const LONG = '/words 2000';

const test = base.extend({
  app: async ({ profile }, use) => {
    const app = await launchApp(profile, {
      ...(await catalogueFor(profile, newRun(), 'model.gguf')),
      ORIEL_AI_ENGINE: 'scripted',
    });
    await use(app);
    await app.close();
  },
});

/** Asks for a long answer and waits until some of it has arrived and more is on its way. */
async function askAtLength(page: Surface): Promise<void> {
  await ask(page, LONG);
  await expect.poll(() => chunks(page)).toBeGreaterThan(3);
  await expect(state(page)).toHaveText('answering');
}

test.describe('the language model', () => {
  test('a site is told that there is no model until the feature is on and the file is checked', async ({
    app,
    ui,
  }) => {
    const page = await load(app, ui, AI);
    // Off, and nothing fetched: no process runs for it either.
    expect(await availability(page)).toBe('unavailable');
    expect(await hostPids(app)).toEqual([]);

    // On, but the file is not there yet.
    await invoke(ui, 'settings:set', { onDeviceAi: true });
    await expect.poll(() => hostPids(app)).toHaveLength(1);
    expect(await availability(page)).toBe('unavailable');

    await invoke(ui, 'ai:download');
    await expect.poll(() => modelStatus(ui), DOWNLOAD).toEqual({ kind: 'ready' });
    await available(page);
    // Being told so asks the person nothing.
    expect(await prompts(ui)).toEqual([]);

    // The file is removed: there is no model again.
    await invoke(ui, 'ai:remove');
    await expect.poll(() => availability(page)).toBe('unavailable');
  });

  test('a site asks before its first conversation, and the answer holds for that page', async ({
    app,
    ui,
  }) => {
    await switchOn(ui);
    const page = await load(app, ui, AI);
    const { activeId } = await slice(ui, 'tabs');
    await available(page);

    await start(page);
    const prompt = await onlyPrompt(ui);
    expect(prompt).toEqual({
      kind: 'permission',
      id: prompt.id,
      tabId: activeId,
      origin: SITE,
      permission: 'language-model',
      rememberable: true,
    });
    await expect(conversation(page)).toHaveText('asking');
    await invoke(ui, 'prompt:permission', { id: prompt.id, allow: true, remember: false });
    await expect(conversation(page)).toHaveText('open');

    // The answer comes as it is written, piece by piece.
    await ask(page, 'Is the tide in?');
    await expect(state(page)).toHaveText('answered');
    await expect(page.locator('#answer')).toHaveText('Echo: Is the tide in?');
    expect(await chunks(page)).toBeGreaterThan(1);

    // The same page starts another conversation: nobody is asked again.
    await start(page);
    await expect(conversation(page)).toHaveText('open');
    expect(await prompts(ui)).toEqual([]);
    // Nothing was kept for the site.
    expect(await slice(ui, 'sitePermissions')).toEqual({ sites: [] });

    // Loaded again, the page is another one: it asks again, and this time the answer is no.
    await invoke(ui, 'nav:reload', { id: activeId ?? '' });
    await expect(conversation(page)).toHaveText('none');
    await startAndAnswer(ui, page, { allow: false, remember: false });
    await expect(conversation(page)).toHaveText(/^refused: /);
    // A page that was told no is told that there is no model.
    expect(await availability(page)).toBe('unavailable');
    expect(await slice(ui, 'sitePermissions')).toEqual({ sites: [] });
  });

  test('a kept answer is given without asking, and taking it back ends the conversation', async ({
    app,
    ui,
  }) => {
    await switchOn(ui);
    const page = await load(app, ui, AI);
    const { activeId } = await slice(ui, 'tabs');
    await available(page);
    await startAndAnswer(ui, page, { allow: true, remember: true });
    await expect(conversation(page)).toHaveText('open');
    expect(await slice(ui, 'sitePermissions')).toEqual({
      sites: [{ origin: SITE, grants: { 'language-model': 'allow' } }],
    });

    // Another page of the site is given the kept answer.
    await invoke(ui, 'nav:reload', { id: activeId ?? '' });
    await expect(conversation(page)).toHaveText('none');
    await start(page);
    await expect(conversation(page)).toHaveText('open');
    expect(await prompts(ui)).toEqual([]);

    // Blocked in the middle of an answer: the answer ends, and the site is told that there is no model.
    await askAtLength(page);
    await invoke(ui, 'permissions:set', {
      origin: SITE,
      permission: 'language-model',
      setting: 'block',
    });
    await expect(state(page)).toHaveText(/^failed: /);
    expect(await availability(page)).toBe('unavailable');

    // Forgotten: the site may ask again.
    await invoke(ui, 'permissions:set', {
      origin: SITE,
      permission: 'language-model',
      setting: 'ask',
    });
    expect(await availability(page)).toBe('available');
    await start(page);
    expect(await onlyPrompt(ui)).toMatchObject({ origin: SITE, permission: 'language-model' });
  });

  test('an answer stops when the page stops it, and ends with its conversation', async ({
    app,
    ui,
  }) => {
    await switchOn(ui);
    const page = await load(app, ui, AI);
    await available(page);
    await startAndAnswer(ui, page, { allow: true, remember: false });
    await expect(conversation(page)).toHaveText('open');

    await askAtLength(page);
    await page.getByRole('button', { name: 'Stop' }).click();
    await expect(state(page)).toHaveText('failed: AbortError');
    const stoppedAt = await chunks(page);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(await chunks(page)).toBe(stoppedAt);

    // The conversation is as it was before the answer that was stopped.
    await ask(page, 'Is the tide in?');
    await expect(state(page)).toHaveText('answered');
    await expect(page.locator('#answer')).toHaveText('Echo: Is the tide in?');

    // Ended in the middle of an answer: the answer ends with it.
    await askAtLength(page);
    await page.getByRole('button', { name: 'End the conversation' }).click();
    await expect(state(page)).toHaveText(/^failed: /);
  });

  test('a private window asks by itself, each page anew, and keeps nothing', async ({
    app,
    ui,
  }) => {
    await switchOn(ui);
    // The normal profile keeps a yes for the site.
    const page = await load(app, ui, AI);
    await available(page);
    await startAndAnswer(ui, page, { allow: true, remember: true });
    await expect(conversation(page)).toHaveText('open');

    await invoke(ui, 'command:run', { id: 'window.newPrivate' });
    const windowUis = (): Page[] => app.windows().filter((each) => UI.test(each.url()));
    await expect.poll(() => windowUis().length).toBe(2);
    const privateUi = windowUis().find((each) => each !== ui);
    if (!privateUi) {
      throw new Error('The private window did not open.');
    }
    await privateUi.waitForSelector('ori-root [role="tab"]');
    const privatePage = await load(app, privateUi, `${AI}?window=private`);
    const { activeId } = await slice(privateUi, 'tabs');
    await available(privatePage);

    // The yes kept in the normal profile is not this window's.
    await start(privatePage);
    const prompt = await onlyPrompt(privateUi);
    expect(prompt).toMatchObject({
      tabId: activeId,
      origin: SITE,
      permission: 'language-model',
      rememberable: false,
    });
    await invoke(privateUi, 'prompt:permission', { id: prompt.id, allow: true, remember: true });
    await expect(conversation(privatePage)).toHaveText('open');
    await ask(privatePage, 'Is the tide in?');
    await expect(privatePage.locator('#answer')).toHaveText('Echo: Is the tide in?');
    expect(await slice(privateUi, 'sitePermissions')).toEqual({ sites: [] });

    // The page loaded again asks again.
    await invoke(privateUi, 'nav:reload', { id: activeId ?? '' });
    await expect(conversation(privatePage)).toHaveText('none');
    await start(privatePage);
    expect((await onlyPrompt(privateUi)).id).not.toBe(prompt.id);
  });

  test('a host that dies ends the answer and comes back; a site it dies for twice is refused', async ({
    app,
    ui,
  }) => {
    test.setTimeout(120_000);
    await switchOn(ui);
    const page = await load(app, ui, AI);
    await available(page);
    await startAndAnswer(ui, page, { allow: true, remember: true });
    await expect(conversation(page)).toHaveText('open');
    const [first] = await hostPids(app);

    await askAtLength(page);
    await killHost(app);
    await expect(state(page)).toHaveText(/^failed: /);
    // The browser goes on, the model is still said to be ready, and another host takes the place of the first.
    expect(await modelStatus(ui)).toEqual({ kind: 'ready' });
    await available(page);
    const [second] = await hostPids(app);
    expect(second).not.toBe(first);

    // What the page had is gone with the host. A new conversation works.
    await start(page);
    await expect(conversation(page)).toHaveText('open');
    await ask(page, 'Is the tide in?');
    await expect(page.locator('#answer')).toHaveText('Echo: Is the tide in?');

    // It dies for the same site once more: that site is told that there is no model from then on.
    await askAtLength(page);
    await killHost(app);
    await expect(state(page)).toHaveText(/^failed: /);
    await expect.poll(async () => (await hostPids(app)).length, { timeout: 30_000 }).toBe(1);
    const other = await load(app, ui, `${OTHER_SITE}/ai`);
    await available(other);
    const back = await load(app, ui, AI);
    expect(await availability(back)).toBe('unavailable');
  });

  test('switching the feature off in the middle of an answer ends it, and the process', async ({
    app,
    ui,
  }) => {
    await switchOn(ui);
    const page = await load(app, ui, AI);
    await available(page);
    await startAndAnswer(ui, page, { allow: true, remember: false });
    await expect(conversation(page)).toHaveText('open');

    await askAtLength(page);
    await invoke(ui, 'settings:set', { onDeviceAi: false });
    await expect(state(page)).toHaveText(/^failed: /);
    await expect.poll(() => hostPids(app)).toEqual([]);
    expect(await availability(page)).toBe('unavailable');

    // On again: the model is there again, for a new conversation.
    await invoke(ui, 'settings:set', { onDeviceAi: true });
    await available(page);
    await start(page);
    await expect(conversation(page)).toHaveText('open');
    await ask(page, 'Is the tide in?');
    await expect(page.locator('#answer')).toHaveText('Echo: Is the tide in?');
  });

  test('a frame of another site is told that there is no model', async ({ app, ui }) => {
    await switchOn(ui);
    // The other site is allowed, for good measure: in a page of its own it has the model.
    await invoke(ui, 'permissions:set', {
      origin: OTHER_SITE,
      permission: 'language-model',
      setting: 'allow',
    });
    const own = await load(app, ui, `${OTHER_SITE}/ai`);
    await available(own);

    const embedding = await load(app, ui, `${SITE}/ai-embed`);
    const frame = embedding.frameLocator('iframe');
    expect(await availability(frame)).toBe('unavailable');
    await start(frame);
    await expect(conversation(frame)).toHaveText(/^refused: /);
    expect(await prompts(ui)).toEqual([]);
  });

  test('a file on this computer is told that there is no model, and nobody is asked', async ({
    app,
    ui,
  }, testInfo) => {
    await switchOn(ui);
    // The site's page has the model.
    const site = await load(app, ui, AI);
    await available(site);

    // The same page, saved. Every file on the computer is one origin to Chromium, so an answer for one of them
    // would be an answer for all of them: none is given, and none is asked for.
    const saved = testInfo.outputPath('saved-ai.html');
    await mkdir(path.dirname(saved), { recursive: true });
    await writeFile(saved, await (await fetch(AI)).text());
    const { activeId } = await slice(ui, 'tabs');
    await invoke(ui, 'nav:go', { id: activeId ?? '', url: pathToFileURL(saved).href });
    const page = await pageByUrl(app, /^file:.*\/saved-ai\.html$/);
    expect(await availability(page)).toBe('unavailable');
    await start(page);
    await expect(conversation(page)).toHaveText(/^refused: /);
    expect(await prompts(ui)).toEqual([]);
  });

  test('a page that is left gives back the conversations it never ended', async ({ app, ui }) => {
    test.setTimeout(120_000);
    await switchOn(ui);
    await invoke(ui, 'permissions:set', {
      origin: SITE,
      permission: 'language-model',
      setting: 'allow',
    });
    const page = await load(app, ui, AI);
    const { activeId } = await slice(ui, 'tabs');
    await available(page);

    // A page may have 8 conversations and a site 64. Nine pages of the site, one after the other in one tab,
    // start 72 between them and end none: each page's places come back when the page goes.
    const full = Array.from({ length: 8 }, () => 'open');
    for (let round = 1; round <= 9; round++) {
      const told = await keepConversations(page, 9);
      expect(told.slice(0, 8), `page ${round}`).toEqual(full);
      // The page holds them all: a ninth is one too many.
      expect(told[8], `page ${round}`).not.toBe('open');
      await invoke(ui, 'nav:reload', { id: activeId ?? '' });
      await expect(conversation(page)).toHaveText('none');
    }
    // And the page after them has room as well.
    await start(page);
    await expect(conversation(page)).toHaveText('open');
  });
});
