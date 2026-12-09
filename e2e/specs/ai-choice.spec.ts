import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { totalmem } from 'node:os';
import path from 'node:path';
import {
  AI,
  answer,
  ask,
  availability,
  available,
  conversation,
  hostPids,
  load,
  replaced,
  start,
  startAndAnswer,
  state,
  switchOn,
} from '../support/ai';
import { expect, invoke, launchApp, slice, test as base } from '../support/app';
import {
  catalogueFor,
  catalogueOfTwo,
  DOWNLOAD,
  MODEL_ID,
  newRun,
  runApp,
  SECOND_ID,
  SECOND_NOTE,
  statusOf,
} from '../support/model';

/**
 * A computer that is offered two models, and the person's choice between them (the setting `aiModel`). The
 * catalogue is the tests' own (`catalogueOfTwo`): its first entry is a model that only the person picks, its
 * second the one Oriel picks. The host runs the engine that answers by rule, which says on `/model` how the
 * model it was given writes its turns and how long its conversations may be: that tells the two apart.
 */

/** What the engine says of the model Oriel picks, and of the one that is the person's alone to pick. */
const PICKED = 'gemma4 2048';
const SECOND = 'plain 4096';

const test = base.extend({
  app: async ({ profile }, use) => {
    const app = await launchApp(profile, {
      ...(await catalogueOfTwo(profile, newRun(), { first: 'model.gguf', second: 'model.gguf' })),
      ORIEL_AI_ENGINE: 'scripted',
    });
    await use(app);
    await app.close();
  },
});

/** Fetches both models' files and switches the feature on. */
async function fetchBoth(ui: Page): Promise<void> {
  await invoke(ui, 'ai:download', { id: MODEL_ID });
  await invoke(ui, 'ai:download', { id: SECOND_ID });
  await expect.poll(() => statusOf(ui, MODEL_ID), DOWNLOAD).toEqual({ kind: 'ready' });
  await expect.poll(() => statusOf(ui, SECOND_ID), DOWNLOAD).toEqual({ kind: 'ready' });
  await invoke(ui, 'settings:set', { onDeviceAi: true });
}

/** Asks the conversation that is open which model answers it. */
async function modelOf(page: Page): Promise<string> {
  await ask(page, '/model');
  await expect(state(page)).toHaveText('answered');
  return (await answer(page).textContent()) ?? '';
}

/** Whose choice the model in use is, as the main process says it. */
async function inUse(ui: Page): Promise<{ chosen: string | null; active: string | null }> {
  const { chosen, active } = await slice(ui, 'ai');
  return { chosen, active };
}

test.describe('the choice of a model', () => {
  test('choosing another model ends every conversation, and the next one is with the model chosen', async ({
    app,
    ui,
  }) => {
    // Listed first, and still not the model in use: it is the person's alone to pick.
    const offered = await slice(ui, 'ai');
    expect(offered.models.map(({ model }) => model.id)).toEqual([SECOND_ID, MODEL_ID]);
    expect(offered.models[0]?.model).toMatchObject({ name: 'Fixture Second', note: SECOND_NOTE });
    expect(offered.models[1]?.model.note).toBeNull();
    expect(offered).toMatchObject({ chosen: null, picked: MODEL_ID, active: MODEL_ID });
    expect((await slice(ui, 'settings')).aiModel).toBe('');

    await fetchBoth(ui);
    const page = await load(app, ui, AI);
    await available(page);
    await startAndAnswer(ui, page, { allow: true, remember: true });
    await expect(conversation(page)).toHaveText('open');
    expect(await modelOf(page)).toBe(PICKED);
    const [first] = await hostPids(app);

    // The person chooses the other one.
    expect(await invoke(ui, 'settings:set', { aiModel: SECOND_ID })).toMatchObject({
      aiModel: SECOND_ID,
    });
    expect(await slice(ui, 'ai')).toMatchObject({
      chosen: SECOND_ID,
      picked: MODEL_ID,
      active: SECOND_ID,
    });
    // Another host takes the place of the one that held the first model, and what the page had went with it.
    await expect.poll(() => replaced(app, first)).toBe(true);
    await ask(page, '/model');
    await expect(state(page)).toHaveText(/^failed: /);

    // A new conversation is with the model that was chosen. The site was allowed, and still is.
    await available(page);
    await start(page);
    await expect(conversation(page)).toHaveText('open');
    expect(await modelOf(page)).toBe(SECOND);
    const [second] = await hostPids(app);

    // The choice is given back to Oriel: its pick is in use again.
    expect(await invoke(ui, 'settings:set', { aiModel: '' })).toMatchObject({ aiModel: '' });
    expect(await inUse(ui)).toEqual({ chosen: null, active: MODEL_ID });
    await expect.poll(() => replaced(app, second)).toBe(true);
    await available(page);
    await start(page);
    await expect(conversation(page)).toHaveText('open');
    expect(await modelOf(page)).toBe(PICKED);
  });

  test('a chosen model whose file is not there answers nobody, though another model is ready', async ({
    app,
    ui,
  }) => {
    // Only the file of the model Oriel picks is fetched.
    await switchOn(ui);
    const page = await load(app, ui, AI);
    await available(page);
    const [first] = await hostPids(app);

    await invoke(ui, 'settings:set', { aiModel: SECOND_ID });
    expect(await inUse(ui)).toEqual({ chosen: SECOND_ID, active: SECOND_ID });
    expect(await statusOf(ui, SECOND_ID)).toEqual({ kind: 'absent' });
    // The host that held the other model's file is replaced, and the new one is given no file: the page is
    // told that there is no model, and is told so still when the host has had time to hear of one.
    await expect.poll(() => replaced(app, first)).toBe(true);
    expect(await availability(page, 20_000)).toBe('unavailable');
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(await availability(page)).toBe('unavailable');

    // Its file is fetched and checked: now it answers.
    await invoke(ui, 'ai:download', { id: SECOND_ID });
    await expect.poll(() => statusOf(ui, SECOND_ID), DOWNLOAD).toEqual({ kind: 'ready' });
    await available(page);
    await startAndAnswer(ui, page, { allow: true, remember: false });
    await expect(conversation(page)).toHaveText('open');
    expect(await modelOf(page)).toBe(SECOND);
  });

  test('a choice that names no model here is set back, and so is the choice of a model whose file is removed', async ({
    app,
    ui,
  }) => {
    // No model of this computer has that name: the answer says what stands, and so does the slice.
    expect(await invoke(ui, 'settings:set', { aiModel: 'fixture-gone' })).toMatchObject({
      aiModel: '',
    });
    expect((await slice(ui, 'settings')).aiModel).toBe('');
    expect(await inUse(ui)).toEqual({ chosen: null, active: MODEL_ID });

    await fetchBoth(ui);
    await invoke(ui, 'settings:set', { aiModel: SECOND_ID });
    expect(await inUse(ui)).toEqual({ chosen: SECOND_ID, active: SECOND_ID });

    // Its file is removed: a model without a file answers nobody, so the computer goes back to Oriel's pick.
    await invoke(ui, 'ai:remove', { id: SECOND_ID });
    expect(await statusOf(ui, SECOND_ID)).toEqual({ kind: 'absent' });
    expect((await slice(ui, 'settings')).aiModel).toBe('');
    expect(await inUse(ui)).toEqual({ chosen: null, active: MODEL_ID });
    const page = await load(app, ui, AI);
    await available(page);
    await startAndAnswer(ui, page, { allow: true, remember: false });
    await expect(conversation(page)).toHaveText('open');
    expect(await modelOf(page)).toBe(PICKED);
  });

  test('the choice is kept for the next start, and set back by an Oriel that no longer offers the model', async ({
    profile,
  }) => {
    const run = newRun();
    const two = await catalogueOfTwo(profile, run, { first: 'model.gguf', second: 'model.gguf' });
    const saved = (): unknown =>
      (
        JSON.parse(
          readFileSync(path.join(profile, 'data', 'oriel', 'settings.json'), 'utf8'),
        ) as Readonly<Record<string, unknown>>
      )['aiModel'];

    await runApp(profile, two, async (_app, ui) => {
      await invoke(ui, 'settings:set', { aiModel: SECOND_ID });
      expect(await inUse(ui)).toEqual({ chosen: SECOND_ID, active: SECOND_ID });
    });
    expect(saved()).toBe(SECOND_ID);

    await runApp(profile, two, async (_app, ui) => {
      expect((await slice(ui, 'settings')).aiModel).toBe(SECOND_ID);
      expect(await inUse(ui)).toEqual({ chosen: SECOND_ID, active: SECOND_ID });
    });

    // The next Oriel offers the first model alone.
    const one = await catalogueFor(profile, run, 'model.gguf');
    await runApp(profile, one, async (_app, ui) => {
      expect((await slice(ui, 'settings')).aiModel).toBe('');
      expect(await slice(ui, 'ai')).toMatchObject({
        chosen: null,
        picked: MODEL_ID,
        active: MODEL_ID,
      });
    });
    expect(saved()).toBe('');
  });
});

/**
 * Oriel's own catalogue, which an Oriel that is given none of the tests' reads. Nothing is fetched here: no
 * download is asked for. Which of its models a computer is offered goes by the memory the system reports, and
 * the copy that somebody changed is as large as the model it was made from.
 */
const HERETIC = 'gemma-4-e4b-heretic';
const HERETIC_NOTE =
  'A changed copy of Google’s Gemma 4 E4B. The tool Heretic took out its refusals, so it answers what the original declines. Made by igorls, not by Google or by Oriel.';
const ROOM_FOR_E4B = 13 * 1024 ** 3;

test.describe('the models Oriel is built with', () => {
  test('list the copy that somebody changed after the model it was made from, say what it is, and leave it to the person', async ({
    profile,
  }) => {
    test.skip(
      totalmem() < ROOM_FOR_E4B,
      'A computer with less memory is offered neither of the two.',
    );

    await runApp(profile, { ORIEL_AI_ENGINE: 'scripted' }, async (_app, ui) => {
      const offered = await slice(ui, 'ai');
      expect(offered.models.map(({ model }) => model.id)).toEqual([
        'gemma-4-e4b',
        HERETIC,
        'gemma-4-e2b',
      ]);
      expect(offered.models.map(({ status }) => status.kind)).toEqual([
        'absent',
        'absent',
        'absent',
      ]);
      expect(offered.models[1]?.model).toEqual({
        id: HERETIC,
        name: 'E4B Heretic',
        publisher: 'igorls',
        licence: 'Apache License 2.0',
        sizeBytes: 5_154_939_200,
        origin: 'fetched',
        source: 'huggingface.co',
        note: HERETIC_NOTE,
      });
      // Oriel's pick is Google's own model, and nothing of the other is said for the two that are Google's.
      expect(offered).toMatchObject({ chosen: null, picked: 'gemma-4-e4b', active: 'gemma-4-e4b' });
      expect(offered.models[0]?.model.note).toBeNull();
      expect(offered.models[2]?.model.note).toBeNull();

      // Settings says with it what it is, where a screen reader hears it with the choice.
      await invoke(ui, 'settings:set', { onDeviceAi: true });
      await invoke(ui, 'tab:new', { url: 'oriel://settings/ai' });
      const section = ui.getByRole('group', { name: 'On-device AI', exact: true });
      const models = section.getByRole('radiogroup', { name: 'Model' });
      const radios = models.getByRole('radio');
      await expect(radios).toHaveCount(4);
      for (const [at, name] of [
        'Chosen by Oriel',
        'Gemma 4 E4B',
        'E4B Heretic',
        'Gemma 4 E2B',
      ].entries()) {
        await expect(radios.nth(at)).toHaveAccessibleName(name);
      }
      const changed = models.getByRole('radio', { name: 'E4B Heretic', exact: true });
      await expect(changed).not.toBeChecked();
      await expect(changed).toHaveAccessibleDescription(
        /A changed copy of Google’s Gemma 4 E4B\..*Made by igorls, not by Google or by Oriel\./,
      );
      await expect(models.getByRole('radio', { name: 'Chosen by Oriel' })).toBeChecked();
      await expect(section.getByText(HERETIC_NOTE)).toBeVisible();

      // It is in use once the person chooses it, and only then. Its file is not here: no site is answered.
      await changed.check();
      await expect.poll(() => inUse(ui)).toEqual({ chosen: HERETIC, active: HERETIC });
      expect((await slice(ui, 'settings')).aiModel).toBe(HERETIC);
      expect(await statusOf(ui, HERETIC)).toEqual({ kind: 'absent' });

      await models.getByRole('radio', { name: 'Chosen by Oriel' }).check();
      await expect.poll(() => inUse(ui)).toEqual({ chosen: null, active: 'gemma-4-e4b' });
    });
  });
});
