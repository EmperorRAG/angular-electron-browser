import {
  AI,
  answer,
  ask,
  availability,
  available,
  chunks,
  conversation,
  costOfEach,
  hostPids,
  load,
  start,
  startAndAnswer,
  state,
  switchOn,
} from '../support/ai';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { expect, invoke, launchApp, test as base } from '../support/app';
import {
  catalogueFor,
  MODEL_FILE,
  MODEL_ID,
  modelStatus,
  newRun,
  runApp,
  tinyCatalogueFor,
} from '../support/model';

/**
 * The engine that runs a model: llama.cpp in the AI host, as a packaged Oriel runs it, with nothing answered by
 * rule. The model is the tests' real one, 1.2 MB that write children's stories
 * (`e2e/fixtures/models/NOTICE.txt`), fetched from the fixture site and checked like any model. It was taught
 * no turns of its own and never ends an answer by itself, so an answer here is stopped by the page or held to
 * a schema. What a page may and may not do is `ai.spec.ts`; this is that the words come from a model.
 */

/**
 * How long the engine may take to start and to put the model in memory. Where the system looks native files
 * over the first time they are loaded, or sets up the graphics for them, that alone is half a minute: GitHub's
 * macOS runner takes 25 seconds over the engine's first start.
 */
const ENGINE = 90_000;

const test = base.extend({
  app: async ({ profile }, use) => {
    const app = await launchApp(profile, tinyCatalogueFor(profile, newRun()));
    await use(app);
    await app.close();
  },
});

test.describe('the engine', () => {
  test.describe.configure({ timeout: 240_000 });

  test('a model that was fetched and checked answers a site in its own words', async ({
    app,
    ui,
  }) => {
    await switchOn(ui);
    const page = await load(app, ui, AI);
    await available(page, ENGINE);
    await startAndAnswer(ui, page, { allow: true, remember: false });
    // The conversation opens once the model is in memory.
    await expect(conversation(page)).toHaveText('open', { timeout: ENGINE });

    // The model writes on and on: the page takes twelve pieces of the story and stops it.
    await ask(page, 'Once upon a time', { stopAfter: 12 });
    await expect(state(page)).toHaveText('failed: AbortError', { timeout: ENGINE });
    expect(await chunks(page)).toBe(12);
    const story = (await answer(page).textContent()) ?? '';
    expect(story.trim()).not.toBe('');
    // Not what the engine that answers by rule would have said.
    expect(story).not.toContain('Echo:');

    // The conversation goes on. Held to a schema, the answer is JSON that follows it, and it ends by itself.
    await ask(page, 'Tell me about your pet.', {
      schema: {
        type: 'object',
        properties: {
          kind: { enum: ['dog', 'cat'] },
          happy: { type: 'boolean' },
          friends: { type: 'array', items: { enum: [1, 2, 3] }, maxItems: 3 },
        },
        required: ['kind', 'happy', 'friends'],
        additionalProperties: false,
      },
    });
    await expect(state(page)).toHaveText('answered', { timeout: ENGINE });
    const said = JSON.parse((await answer(page).textContent()) ?? '') as Record<string, unknown>;
    expect(Object.keys(said).sort()).toEqual(['friends', 'happy', 'kind']);
    expect(['dog', 'cat']).toContain(said['kind']);
    expect(typeof said['happy']).toBe('boolean');
    const friends = said['friends'] as unknown[];
    expect(Array.isArray(friends)).toBe(true);
    expect(friends.length).toBeLessThanOrEqual(3);
    expect(friends.every((friend) => [1, 2, 3].includes(friend as number))).toBe(true);

    // A second conversation of the page has the same model in memory: it opens at once.
    await start(page);
    await expect(conversation(page)).toHaveText('open');
    await ask(page, 'The little dog', { stopAfter: 5 });
    await expect(state(page)).toHaveText('failed: AbortError', { timeout: ENGINE });
    expect(await chunks(page)).toBe(5);

    // A page that spells the model's own markers has them counted as the text they are: four tokens for each
    // "</s>" and three for each "<s>". Read as the markers, each would be one token, and end or begin a text.
    expect(await costOfEach(page, '</s>')).toBe(4);
    expect(await costOfEach(page, '<s>')).toBe(3);
    // Ordinary words cost what they cost: the measure is the model's own.
    expect(await costOfEach(page, ' dog')).toBeGreaterThanOrEqual(1);

    // The engine ran where it belongs, and is still there.
    expect(await hostPids(app)).toHaveLength(1);
    expect(await modelStatus(ui)).toEqual({ kind: 'ready' });
  });

  test('a model that is removed right after it answered is gone from the disk, and stays gone', async ({
    app,
    ui,
    profile,
  }) => {
    await switchOn(ui);
    const page = await load(app, ui, AI);
    await available(page, ENGINE);
    await startAndAnswer(ui, page, { allow: true, remember: false });
    await expect(conversation(page)).toHaveText('open', { timeout: ENGINE });
    await ask(page, 'Once upon a time', { stopAfter: 3 });
    await expect(state(page)).toHaveText('failed: AbortError', { timeout: ENGINE });
    const [host] = await hostPids(app);
    expect(host).toBeDefined();
    const file = path.join(profile, 'data', 'oriel', 'models', MODEL_FILE);
    expect(existsSync(file)).toBe(true);

    // The engine has the file open, and where an open file cannot be deleted (on Windows) a deletion made now
    // would fail. The person is told at once that the model is gone; the file goes when the host has said
    // that its engine let go of it.
    await invoke(ui, 'ai:remove', { id: MODEL_ID });
    expect(await modelStatus(ui)).toEqual({ kind: 'absent' });
    await expect.poll(() => existsSync(file), { timeout: 30_000 }).toBe(false);
    // And it stays gone: a file that could not be deleted would be the model's again a moment later.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(existsSync(file)).toBe(false);
    expect(await modelStatus(ui)).toEqual({ kind: 'absent' });
    expect(await availability(page)).toBe('unavailable');
    // Nobody ended the host for it: its engine let go of the file by itself.
    expect(await hostPids(app)).toEqual([host]);
  });
});

test.describe('the engine and a file that is no model', () => {
  test.describe.configure({ timeout: 240_000 });

  test('a checked file the engine cannot read answers nobody, until the person asks again', async ({
    profile,
  }) => {
    // The fixture's made bytes: the right size and the right hash, and no model at all.
    const made = await catalogueFor(profile, newRun(), 'model.gguf');
    await runApp(profile, made, async (app, ui) => {
      await switchOn(ui);
      const page = await load(app, ui, AI);
      await available(page, ENGINE);
      await startAndAnswer(ui, page, { allow: true, remember: false });
      await expect(conversation(page)).toHaveText(/^refused: /, { timeout: ENGINE });
      // From then on the site is told that there is no model. Settings says that the model stopped working,
      // and nothing runs for it.
      await expect.poll(() => modelStatus(ui)).toEqual({ kind: 'stopped' });
      await expect.poll(() => hostPids(app)).toEqual([]);
      expect(await availability(page)).toBe('unavailable');

      // The person tries again in Settings: the host is back, with the same file.
      await invoke(ui, 'ai:restart', { id: MODEL_ID });
      await expect.poll(() => modelStatus(ui)).toEqual({ kind: 'ready' });
      await expect.poll(() => hostPids(app)).toHaveLength(1);
      await available(page, ENGINE);
    });
  });
});

test.describe('the engine and a model without the markers its turns are written with', () => {
  test.describe.configure({ timeout: 240_000 });

  for (const format of ['chatml', 'gemma4'] as const) {
    test(`a model that is said to read ${format} turns, and has no such markers, answers nobody`, async ({
      profile,
    }) => {
      // The real small model, fetched and checked: the right bytes. Its catalogue says a way of writing turns
      // of it that it was never taught, so that way's markers are words like any others to its tokenizer, and
      // a page could write them. The engine looks before it answers with a model, whoever named the format.
      const named = tinyCatalogueFor(profile, newRun(), format);
      await runApp(profile, named, async (app, ui) => {
        await switchOn(ui);
        const page = await load(app, ui, AI);
        await available(page, ENGINE);
        await startAndAnswer(ui, page, { allow: true, remember: false });
        await expect(conversation(page)).toHaveText(/^refused: /, { timeout: ENGINE });
        // As with a file the engine cannot read: the site is told that there is no model, Settings says that
        // the model stopped working, and nothing runs for it.
        await expect.poll(() => modelStatus(ui)).toEqual({ kind: 'stopped' });
        await expect.poll(() => hostPids(app)).toEqual([]);
        expect(await availability(page)).toBe('unavailable');
      });
    });
  }
});
