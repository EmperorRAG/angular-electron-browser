import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import { NEVER_LOADS } from '../../electron/ai-host/engine-scripted';
import { MAX_ASKS } from '../../electron/ai-host/protocol';
import {
  AI,
  ask,
  askAndTakeBack,
  availability,
  available,
  chunks,
  conversation,
  hostPids,
  keepConversations,
  killHost,
  load,
  onlyPrompt,
  pressAllow,
  promptOf,
  prompts,
  replaced,
  start,
  startAndAnswer,
  state,
  switchOn,
  talkItThrough,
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
import { catalogueFor, DOWNLOAD, MODEL_ID, modelStatus, newRun, runApp } from '../support/model';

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

const test = base.extend<{ watchEveryMs: number | null }>({
  /**
   * The time between two of the main process's questions to a host at work, whether it is there
   * (ORIEL_AI_PING_MS, which only an unpackaged Oriel takes). `null`: the usual ten seconds.
   */
  watchEveryMs: [null, { option: true }],
  app: async ({ profile, watchEveryMs }, use) => {
    const app = await launchApp(profile, {
      ...(await catalogueFor(profile, newRun(), 'model.gguf')),
      ORIEL_AI_ENGINE: 'scripted',
      ...(watchEveryMs === null ? {} : { ORIEL_AI_PING_MS: String(watchEveryMs) }),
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

    await invoke(ui, 'ai:download', { id: MODEL_ID });
    await expect.poll(() => modelStatus(ui), DOWNLOAD).toEqual({ kind: 'ready' });
    await available(page);
    // Being told so asks the person nothing.
    expect(await prompts(ui)).toEqual([]);

    // The file is removed: there is no model again.
    await invoke(ui, 'ai:remove', { id: MODEL_ID });
    await expect.poll(() => availability(page)).toBe('unavailable');
  });

  test('in Settings the person switches it on and fetches the model, allows a site that asks, and removes the model', async ({
    app,
    ui,
  }) => {
    const settings = await invoke(ui, 'tab:new', { url: 'oriel://settings/' });
    const section = ui.getByRole('group', { name: 'On-device AI', exact: true });
    // The one model this computer is offered is a choice all the same: a file of the person’s own could be
    // added beside it. Its row describes its radio button.
    const model = section.getByRole('radio', { name: 'Fixture Small' });
    // Off, and nothing on the disk: no model is offered yet.
    await expect(section).toBeVisible();
    await expect(model).toHaveCount(0);

    await section
      .getByRole('switch', { name: 'Let sites use an AI model on this computer' })
      .click();
    await expect(model).toHaveAccessibleDescription(
      /Not downloaded\. The file comes from 127\.0\.0\.1/,
    );
    await expect.poll(async () => (await slice(ui, 'settings')).onDeviceAi).toBe(true);

    await section.getByRole('button', { name: 'Download Fixture Small' }).click();
    await expect(section.getByRole('button', { name: 'Remove Fixture Small' })).toBeVisible(
      DOWNLOAD,
    );
    await expect(model).toHaveAccessibleDescription(/Ready/);
    expect(await modelStatus(ui)).toEqual({ kind: 'ready' });

    // A site asks: the question is the window's own, and so are its buttons.
    const tab = await invoke(ui, 'tab:new', { url: AI });
    const page = await pageByUrl(app, AI);
    await available(page);
    await start(page);
    const question = ui.locator('ori-permission-prompt');
    await expect(question).toContainText('127.0.0.1');
    await expect(question).toContainText('Use the AI model on this computer');
    await question.getByRole('checkbox', { name: 'Remember this decision' }).check();
    await pressAllow(ui);
    await expect(conversation(page)).toHaveText('open');
    await ask(page, 'Is the tide in?');
    await expect(page.locator('#answer')).toHaveText('Echo: Is the tide in?');

    // The answer was kept, and Settings shows it with the site.
    await invoke(ui, 'tab:activate', { id: settings });
    await expect(ui.getByRole('combobox', { name: /^On-device AI 127\.0\.0\.1/ })).toHaveText(
      'Allow',
    );

    // Removing the file asks first, and then the site has no model.
    await section.getByRole('button', { name: 'Remove Fixture Small' }).click();
    const sure = ui.getByRole('alertdialog', { name: 'Remove Fixture Small?' });
    await expect(sure).toContainText('Sites cannot use on-device AI until it is downloaded again.');
    await sure.getByRole('button', { name: 'Remove' }).click();
    await expect(model).toHaveAccessibleDescription(/Not downloaded\./);
    expect(await modelStatus(ui)).toEqual({ kind: 'absent' });
    await invoke(ui, 'tab:activate', { id: tab });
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

  test('a site that asks and takes back, over and over, keeps no other site from being asked', async ({
    app,
    ui,
  }) => {
    test.setTimeout(120_000);
    await switchOn(ui);
    const page = await load(app, ui, AI);
    const { activeId: first } = await slice(ui, 'tabs');
    await available(page);

    // More requests than the main process lets wait at a time, each taken back before the person has answered.
    // Every one of them waits for the person until then. (When the main process counted each of them until
    // the person answered, as it once did, the last 64 were refused, and so was the other site below.)
    const requests = MAX_ASKS + 64;
    expect(await askAndTakeBack(page, requests)).toBe(requests);
    // The person has one question from all of them.
    const asked = await onlyPrompt(ui);
    expect(asked).toMatchObject({ tabId: first, origin: SITE, permission: 'language-model' });

    // Another site in another tab is asked about as any site is, and gets its conversation.
    await invoke(ui, 'tab:new', { url: `${OTHER_SITE}/ai` });
    const other = await pageByUrl(app, `${OTHER_SITE}/ai`);
    await available(other);
    await start(other);
    const question = await promptOf(ui, OTHER_SITE);
    await invoke(ui, 'prompt:permission', { id: question.id, allow: true, remember: false });
    await expect(conversation(other)).toHaveText('open');
    await ask(other, 'Is the tide in?');
    await expect(other.locator('#answer')).toHaveText('Echo: Is the tide in?');

    // The first site's question is still the one it was, and the person's yes holds for the page that asked.
    expect(await promptOf(ui, SITE)).toEqual(asked);
    await invoke(ui, 'prompt:permission', { id: asked.id, allow: true, remember: false });
    await invoke(ui, 'tab:activate', { id: first ?? '' });
    await start(page);
    await expect(conversation(page)).toHaveText('open');
    expect(await prompts(ui)).toEqual([]);
  });

  test('a conversation is measured, added to and copied, and the copy goes its own way', async ({
    app,
    ui,
  }) => {
    await switchOn(ui);
    const page = await load(app, ui, AI);
    await available(page);
    await startAndAnswer(ui, page, { allow: true, remember: false });
    await expect(conversation(page)).toHaveText('open');
    const [pid] = await hostPids(app);

    // The engine that answers by rule counts a word as a token, two more for a turn and one more for a
    // conversation, and answers `/turns` with the number of turns it was given.
    expect(await talkItThrough(page, 'Answer in one line.')).toEqual({
      // What the catalogue says of the model.
      window: 2048,
      // A message by itself is counted as a conversation of one turn: one more than it adds to another.
      measured: 7,
      // The system prompt; then the message; then the question for the turns and its answer.
      usage: [7, 13, 19],
      // The system prompt, the message that was added, and the question.
      turns: '3',
      // The copy holds what the conversation held, the system prompt too, and is asked by itself.
      copy: { usage: 19, turns: '5', system: 'Answer in one line.' },
      // What the copy was asked and answered is no part of the conversation it was made from.
      turnsBesideCopy: '5',
      copyEnded: 'InvalidStateError',
      // The end of the copy is not the end of the conversation it came from: that one holds its six turns,
      // the two that were added, and this question.
      turnsAfterTwo: '9',
      // The page is given the words that follow its own; the conversation holds both, as one turn.
      goesOn: { answer: 'word 1 word 2 word 3', added: 13 },
      ended: 'InvalidStateError',
    });
    // None of it was more than the host could take.
    expect(await hostPids(app)).toEqual([pid]);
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

  test.describe('a host that hangs', () => {
    // The main process gives a host at work half a minute of silence, and its engine ten minutes without
    // getting further. It asks far more often here, and counts as ever, so that these tests take seconds.
    test.use({ watchEveryMs: 200 });

    test('one that hears nothing more is ended and replaced; a site it hangs for twice is refused', async ({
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

      // The engine takes the one thread of its process and never gives it back.
      await ask(page, '/hang');
      await expect(state(page)).toHaveText(/^failed: /, { timeout: 30_000 });
      // That process is ended, not left to spin beside the one that takes its place.
      await expect.poll(() => replaced(app, first), { timeout: 30_000 }).toBe(true);
      expect(await modelStatus(ui)).toEqual({ kind: 'ready' });

      // Once is no reason to refuse the site: its next conversation works.
      await available(page);
      await start(page);
      await expect(conversation(page)).toHaveText('open');
      await ask(page, 'Is the tide in?');
      await expect(page.locator('#answer')).toHaveText('Echo: Is the tide in?');
      const [second] = await hostPids(app);

      // It hangs for the same site once more: from then on that site is told that there is no model.
      await ask(page, '/hang');
      await expect(state(page)).toHaveText(/^failed: /, { timeout: 30_000 });
      await expect.poll(() => replaced(app, second), { timeout: 30_000 }).toBe(true);
      const other = await load(app, ui, `${OTHER_SITE}/ai`);
      await available(other);
      const back = await load(app, ui, AI);
      expect(await availability(back)).toBe('unavailable');
    });

    test('one whose engine gets no further is ended, though it still answers', async ({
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

      await ask(page, '/stall');
      await expect(state(page)).toHaveText('answering');
      // The host hears and answers all the while. For seconds, which is far longer than a silent host is
      // given here, the same process tells the page that the model is there.
      for (let second = 0; second < 3; second += 1) {
        expect(await availability(page)).toBe('available');
        expect(await hostPids(app)).toEqual([first]);
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      // Not a word has come, and none would: the host is ended for it, and another takes its place.
      await expect(state(page)).toHaveText(/^failed: /, { timeout: 60_000 });
      await expect.poll(() => replaced(app, first), { timeout: 30_000 }).toBe(true);
      expect(await chunks(page)).toBe(0);
      // The site goes on with the host that came after.
      await available(page);
      await start(page);
      await expect(conversation(page)).toHaveText('open');
    });
  });

  test('a load that never ends is ended, and the model is said to have stopped until the person asks again', async ({
    profile,
  }) => {
    test.setTimeout(120_000);
    const env = {
      // The engine that answers by rule never comes back from a file of this name.
      ...(await catalogueFor(profile, newRun(), 'model.gguf', `fixture-${NEVER_LOADS}`)),
      ORIEL_AI_ENGINE: 'scripted',
      // The main process gives a load ten minutes. It gives half a second here, so that this takes seconds
      // (ORIEL_AI_LOAD_LIMIT_MS, which only an unpackaged Oriel takes).
      ORIEL_AI_LOAD_LIMIT_MS: '500',
    };
    await runApp(profile, env, async (app, ui) => {
      await switchOn(ui);
      const page = await load(app, ui, AI);
      // The engine runs, and the file is the checked one: nothing has read it yet.
      await available(page);
      const [first] = await hostPids(app);
      expect(first).toBeDefined();

      // The first conversation has the engine read the file, which it never finishes. Nobody asks a host
      // whether it is there while it works for no site: the time a load may take is what ends this one.
      await startAndAnswer(ui, page, { allow: true, remember: true });
      await expect(conversation(page)).toHaveText(/^refused: /, { timeout: 30_000 });
      await expect.poll(() => modelStatus(ui)).toEqual({ kind: 'stopped' });
      // No host is started in its place: it would set about the same file.
      await expect.poll(() => hostPids(app)).toEqual([]);
      await new Promise((resolve) => setTimeout(resolve, 1500));
      expect(await hostPids(app)).toEqual([]);
      expect(await availability(page)).toBe('unavailable');

      // The person asks again, as Settings offers: another host starts, and is ready until it reads the file.
      await invoke(ui, 'ai:restart', { id: MODEL_ID });
      await expect.poll(() => modelStatus(ui)).toEqual({ kind: 'ready' });
      await expect.poll(() => replaced(app, first)).toBe(true);
      await available(page);
    });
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

  test('a private window that is closed gives back the conversations of its pages', async ({
    app,
    ui,
  }) => {
    test.setTimeout(180_000);
    await switchOn(ui);
    const windowUis = (): Page[] => app.windows().filter((each) => UI.test(each.url()));

    // A page may have 8 conversations and a site 64. Nine private windows, one after the other, each with a
    // page of the site that starts its 8 and ends none: 72 between them. The places of each come back when
    // its window goes, or the ninth window finds no room.
    const full = Array.from({ length: 7 }, () => 'open');
    for (let round = 1; round <= 9; round++) {
      await invoke(ui, 'command:run', { id: 'window.newPrivate' });
      await expect.poll(() => windowUis().length).toBe(2);
      const privateUi = windowUis().find((each) => each !== ui);
      if (!privateUi) {
        throw new Error('The private window did not open.');
      }
      await privateUi.waitForSelector('ori-root [role="tab"]');
      const page = await load(app, privateUi, `${AI}?window=private-${round}`);
      await available(page);
      // A private window asks for each page, and the answer holds for that page.
      await startAndAnswer(privateUi, page, { allow: true, remember: false });
      await expect(conversation(page), `window ${round}`).toHaveText('open');
      // Seven more make the page's eight; a ninth is one too many.
      const told = await keepConversations(page, 8);
      expect(told.slice(0, 7), `window ${round}`).toEqual(full);
      expect(told[7], `window ${round}`).not.toBe('open');

      // The window may be gone before it has answered.
      await invoke(privateUi, 'command:run', { id: 'window.close' }).catch(() => undefined);
      await expect.poll(() => windowUis().length).toBe(1);
    }

    // The window that stayed has room for the site as well.
    const page = await load(app, ui, AI);
    await available(page);
    await startAndAnswer(ui, page, { allow: true, remember: false });
    await expect(conversation(page)).toHaveText('open');
  });
});
