import type { ElectronApplication, Locator, Page } from '@playwright/test';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { TURN_MARKERS } from '../../electron/ai-host/turn-markers';
import { withMarkers } from '../../electron/testing/gguf';
import {
  AI,
  answer,
  ask,
  availability,
  available,
  chunks,
  conversation,
  hostPids,
  load,
  replaced,
  start,
  startAndAnswer,
  state,
} from '../support/ai';
import { expect, invoke, launchApp, pageByUrl, slice, test as base } from '../support/app';
import { catalogueFor, MODEL_ID, newRun, runApp, statusOf } from '../support/model';

/**
 * A model file of the person's own, added in Settings ("Add a model file…"). The main process shows two dialogs
 * of the system's for it, which a test cannot press: `answerAddWith` stands in for the person there. The files
 * are the tests' real model of 1.2 MB (`e2e/fixtures/models/`), copies of it that say more of themselves, and a
 * file that is no model; each lies in a folder of the test's own, as a person's file lies in theirs.
 *
 * The computer is offered one model besides, which no test here fetches: whatever answers a site is the file
 * that was added. Except in the last test the host runs the engine that answers by rule, which says on `/model`
 * how the model it was given writes its turns and how long its conversations may be.
 */

/** The tests' real model. */
const STORIES = path.resolve(__dirname, '../fixtures/models/stories260K.gguf');

/** A template as files have them, shortened: Oriel looks for ChatML's mark in it and runs none of it. */
const CHATML_TEMPLATE =
  "{% for message in messages %}{{ '<|im_start|>' + message.role + '\\n' + message.content + '<|im_end|>\\n' }}" +
  "{% endfor %}{{ '<|im_start|>assistant\\n' }}";

/** The real model as it is: it names no way of writing turns. */
const plainModel = (): Uint8Array => readFileSync(STORIES);
/** A copy of it that says it was taught ChatML's turns: two of its tokens are that way's markers. */
const chatmlModel = (): Uint8Array =>
  withMarkers(readFileSync(STORIES), {
    markers: TURN_MARKERS.chatml,
    places: [510, 511],
    template: CHATML_TEMPLATE,
  });

/**
 * A copy like that one with more of its words renamed: every beginning of ChatML's first marker is a word of
 * its vocabulary ("<|", "<|i", "<|im" and so on). Its header is as much in order: both markers are control
 * tokens. What only a tokenizer shows is that this one joins a text that spells the marker into the marker's
 * own token.
 */
const ledModel = (): Uint8Array => {
  const [first] = TURN_MARKERS.chatml;
  return withMarkers(readFileSync(STORIES), {
    markers: TURN_MARKERS.chatml,
    places: [510, 511],
    template: CHATML_TEMPLATE,
    pieces: Array.from({ length: first.length - 2 }, (_, index) => [
      500 + index,
      first.slice(0, index + 2),
    ]),
  });
};

/** Where the browser keeps models in a test's profile (`ORIEL_USER_DATA_DIR` is `<profile>/data`). */
const modelsOf = (profile: string): string => path.join(profile, 'data', 'oriel', 'models');
const filesIn = (folder: string): string[] =>
  existsSync(folder) ? readdirSync(folder).sort() : [];
const sha256Of = (file: string): string =>
  createHash('sha256').update(readFileSync(file)).digest('hex');

/** Puts a file of the person's own into a folder of theirs, beside the profile's data, and returns its path. */
function mine(profile: string, name: string, bytes: Uint8Array | string): string {
  const folder = path.join(profile, 'my models');
  mkdirSync(folder, { recursive: true });
  const file = path.join(folder, name);
  writeFileSync(file, bytes);
  return file;
}

/** What tells whether a file is still as the person left it: its bytes and when they were last written. */
const asLeft = (file: string): { readonly sha256: string; readonly mtimeMs: number } => ({
  sha256: sha256Of(file),
  mtimeMs: statSync(file).mtimeMs,
});

/** What the document `ai` lists of added files, or `null` while it lists none. */
function addedIn(profile: string): unknown {
  const file = path.join(profile, 'data', 'oriel', 'ai.json');
  if (!existsSync(file)) {
    return null;
  }
  const saved = JSON.parse(readFileSync(file, 'utf8')) as { readonly added?: unknown };
  return saved.added ?? null;
}

/** The buttons of the question, by their place. */
const ADD = 0;
const CANCEL = 1;

/** What the main process keeps of the dialogs it was to show. */
interface AddScope {
  addPicks?: { readonly dialog: string; readonly window: unknown }[];
  addAsked?: { readonly question: string; readonly window: unknown }[];
}

/**
 * Stands in for the two dialogs of the system's own that adding a file shows: the one a file is picked in, and
 * the question about what Oriel found in the file. It notes what each was to show, and on which window, and
 * answers as the test says: `file` is what the person picks (`null`: they close the dialog), `button` what they
 * press in the question.
 */
async function answerAddWith(
  app: ElectronApplication,
  file: string | null,
  button: typeof ADD | typeof CANCEL,
): Promise<void> {
  await app.evaluate(
    ({ dialog }, [picked, pressed]) => {
      const scope = globalThis as unknown as AddScope;
      const picks = (scope.addPicks ??= []);
      const asked = (scope.addAsked ??= []);
      const windowOf = (args: readonly unknown[]): unknown =>
        args.length === 2 ? (args[0] as { readonly id?: unknown }).id : undefined;
      const system = dialog as unknown as {
        showOpenDialog: (...args: unknown[]) => Promise<unknown>;
        showMessageBox: (...args: unknown[]) => Promise<unknown>;
      };
      system.showOpenDialog = (...args) => {
        const options = args.at(-1) as {
          readonly title: string;
          readonly message: string;
          readonly buttonLabel: string;
          readonly filters: readonly {
            readonly name: string;
            readonly extensions: readonly string[];
          }[];
          readonly properties: readonly string[];
        };
        const kinds = options.filters.map((each) => `${each.name}: ${each.extensions.join(' ')}`);
        picks.push({
          dialog:
            `${options.title} / ${options.message} / ${options.buttonLabel} / ${kinds.join('; ')} /` +
            ` ${options.properties.join(' ')}`,
          window: windowOf(args),
        });
        return Promise.resolve(
          picked === null
            ? { canceled: true, filePaths: [] }
            : { canceled: false, filePaths: [picked] },
        );
      };
      system.showMessageBox = (...args) => {
        const options = args.at(-1) as {
          readonly type: string;
          readonly message: string;
          readonly detail: string;
          readonly buttons: readonly string[];
          readonly defaultId: number;
          readonly cancelId: number;
        };
        const { buttons } = options;
        asked.push({
          question:
            `${options.type}: ${options.message}\n${options.detail}\n[${buttons.join(' | ')}],` +
            ` Enter: ${buttons[options.defaultId]}, Escape: ${buttons[options.cancelId]}`,
          window: windowOf(args),
        });
        return Promise.resolve({ response: pressed, checkboxChecked: false });
      };
    },
    [file, button] as const,
  );
}

/** The dialogs a file was to be picked in so far, in order: what each said, and the window it was put on. */
const picksShown = (app: ElectronApplication): Promise<NonNullable<AddScope['addPicks']>> =>
  app.evaluate(() => (globalThis as unknown as AddScope).addPicks ?? []);

/** The questions put so far, in order: their words, and the window each was put on. */
const questionsAsked = (app: ElectronApplication): Promise<NonNullable<AddScope['addAsked']>> =>
  app.evaluate(() => (globalThis as unknown as AddScope).addAsked ?? []);

/** The number Electron gave the one window. */
const windowId = (app: ElectronApplication): Promise<number | undefined> =>
  app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.id);

/** What the question says after its first paragraph, whatever the file. */
const QUESTION_END =
  '\n\nOriel makes a copy of the file in its own folder. Your file stays as it is.' +
  '\n\nA model file is read by the part of Oriel that runs models, which works outside the browser’s sandbox. Add only a file from a source you trust.' +
  '\n[Add | Cancel], Enter: Cancel, Escape: Cancel';

/** The files that were added, as the main process lists them now: after the models Oriel offers. */
async function addedModels(ui: Page): Promise<string[]> {
  return (await slice(ui, 'ai')).models
    .filter(({ model }) => model.origin === 'added')
    .map(({ model }) => model.id);
}

/** Switches the feature on and opens Settings at its on-device AI section, which it returns. */
async function openSection(ui: Page): Promise<Locator> {
  await invoke(ui, 'settings:set', { onDeviceAi: true });
  await invoke(ui, 'tab:new', { url: 'oriel://settings/ai' });
  const section = ui.getByRole('group', { name: 'On-device AI', exact: true });
  await expect(section.getByRole('radiogroup', { name: 'Model' })).toBeVisible();
  return section;
}

/** Adds a file as the window UI's button does, with the dialogs answered, and returns the id it is listed under. */
async function add(app: ElectronApplication, ui: Page, file: string): Promise<string> {
  await answerAddWith(app, file, ADD);
  const result = await invoke(ui, 'ai:add-file');
  if (result.kind !== 'added') {
    throw new Error(`The file was not added: ${JSON.stringify(result)}`);
  }
  await expect.poll(() => statusOf(ui, result.id)).toEqual({ kind: 'ready' });
  return result.id;
}

/** Asks the conversation that is open which model answers it. */
async function modelOf(page: Page): Promise<string> {
  await ask(page, '/model');
  await expect(state(page)).toHaveText('answered');
  return (await answer(page).textContent()) ?? '';
}

/** The catalogue of the one model nobody fetches here, and the engine that answers by rule. */
async function scripted(profile: string): Promise<Record<string, string>> {
  return { ...(await catalogueFor(profile, newRun(), 'model.gguf')), ORIEL_AI_ENGINE: 'scripted' };
}

const test = base.extend({
  app: async ({ profile }, use) => {
    const app = await launchApp(profile, await scripted(profile));
    await use(app);
    await app.close();
  },
});

test.describe('a model file of the person’s own', () => {
  test('is added in Settings through the system’s dialogs, chosen, used by a site, and removed again', async ({
    app,
    ui,
    profile,
  }) => {
    const original = mine(profile, 'Tiny Stories.gguf', chatmlModel());
    const left = asLeft(original);
    const sizeBytes = statSync(original).size;
    await answerAddWith(app, original, ADD);
    const section = await openSection(ui);
    const settings = (await slice(ui, 'tabs')).activeId ?? '';

    await section.getByRole('button', { name: 'Add a model file…' }).click();

    // It is listed under its file's name, copied and checked.
    const entry = section.getByRole('radio', { name: 'Tiny Stories.gguf' });
    await expect(entry).toBeVisible();
    await expect.poll(() => addedModels(ui)).toHaveLength(1);
    const [id = ''] = await addedModels(ui);
    expect(id).toMatch(/^own-[0-9a-f]{8}$/);
    await expect.poll(() => statusOf(ui, id)).toEqual({ kind: 'ready' });
    await expect(section.getByRole('button', { name: 'Remove Tiny Stories.gguf' })).toBeVisible();

    // Both dialogs were the system's own, on the window that asked. The first takes one model file and keeps
    // it out of the system's list of recent documents.
    const window = await windowId(app);
    expect(await picksShown(app)).toEqual([
      {
        dialog:
          'Add a model file / Choose a model file to add / Choose / Model files: gguf / openFile dontAddToRecent',
        window,
      },
    ]);
    // The question names the file, says what Oriel read in it and what adding does, and adds nothing on Enter.
    expect(await questionsAsked(app)).toEqual([
      {
        question:
          'warning: Add “Tiny Stories.gguf” as a model?' +
          '\nBy its header, this file holds a model of the Llama kind (1.2 MB). Oriel will write conversations for it in ChatML, as its template asks.' +
          QUESTION_END,
        window,
      },
    ]);

    // What the window UI is told of it: no more than this, and nothing of where either file is.
    const listed = (await slice(ui, 'ai')).models.find(({ model }) => model.id === id);
    expect(listed).toEqual({
      model: {
        id,
        name: 'Tiny Stories.gguf',
        publisher: '',
        licence: '',
        sizeBytes,
        origin: 'added',
        source: null,
        note: null,
      },
      status: { kind: 'ready' },
    });
    const told = JSON.stringify(await invoke(ui, 'state:get'));
    expect(told).not.toContain('my models');
    expect(told).not.toContain(path.basename(profile));

    // Oriel has a copy of its own, under a name of Oriel's, for the person who runs the browser alone. The
    // document pins the model to what that copy hashed to.
    const copy = path.join(modelsOf(profile), `${id}.gguf`);
    expect(filesIn(modelsOf(profile))).toEqual([`${id}.gguf`]);
    expect(sha256Of(copy)).toBe(left.sha256);
    if (process.platform !== 'win32') {
      expect(statSync(copy).mode & 0o777).toBe(0o600);
    }
    await expect
      .poll(() => addedIn(profile))
      .toEqual([
        {
          id,
          name: 'Tiny Stories.gguf',
          sizeBytes,
          sha256: left.sha256,
          format: 'chatml',
          contextTokens: 2048,
        },
      ]);

    // Oriel picks no file of a person's by itself: the model in use is still the one it offers, which has no
    // file here, and a site is told that there is no model.
    expect(await slice(ui, 'ai')).toMatchObject({
      chosen: null,
      picked: MODEL_ID,
      active: MODEL_ID,
    });
    const tab = await invoke(ui, 'tab:new', { url: AI });
    const page = await pageByUrl(app, AI);
    expect(await availability(page)).toBe('unavailable');

    // The person chooses it, and a site that they allow is answered by it: its turns are written as the file's
    // header said.
    await invoke(ui, 'tab:activate', { id: settings });
    await entry.check();
    await expect.poll(async () => (await slice(ui, 'settings')).aiModel).toBe(id);
    expect(await slice(ui, 'ai')).toMatchObject({ chosen: id, active: id });
    await invoke(ui, 'tab:activate', { id: tab });
    await available(page);
    await startAndAnswer(ui, page, { allow: true, remember: false });
    await expect(conversation(page)).toHaveText('open');
    expect(await modelOf(page)).toBe('chatml 2048');

    // Remove asks first, in the window's own words, and deletes Oriel's copy alone.
    await invoke(ui, 'tab:activate', { id: settings });
    await section.getByRole('button', { name: 'Remove Tiny Stories.gguf' }).click();
    const sure = ui.getByRole('alertdialog', { name: 'Remove Tiny Stories.gguf?' });
    await expect(sure).toContainText(
      'This deletes Oriel’s copy of the model (1.2 MB) from this computer. The file you added it from stays as it is. Your choice of model goes back to “Chosen by Oriel”.',
    );
    await sure.getByRole('button', { name: 'Remove' }).click();
    // The main process first: while the question is still closing, the page behind it shows nothing to a test.
    await expect.poll(() => addedModels(ui)).toEqual([]);
    await expect(sure).toHaveCount(0);
    await expect(entry).toHaveCount(0);
    await expect(section.getByRole('radio', { name: 'Fixture Small' })).toBeVisible();
    expect((await slice(ui, 'settings')).aiModel).toBe('');
    expect(await slice(ui, 'ai')).toMatchObject({
      chosen: null,
      picked: MODEL_ID,
      active: MODEL_ID,
    });
    await expect.poll(() => filesIn(modelsOf(profile))).toEqual([]);
    await expect.poll(() => addedIn(profile)).toBeNull();
    await invoke(ui, 'tab:activate', { id: tab });
    await expect.poll(() => availability(page)).toBe('unavailable');

    // The person's own file was read, and nothing else: it is as they left it.
    expect(asLeft(original)).toEqual(left);
    expect(filesIn(path.dirname(original))).toEqual(['Tiny Stories.gguf']);
  });

  test('a file that is no model is refused before anything is asked or copied', async ({
    app,
    ui,
    profile,
  }) => {
    // A model's name, and none of a model inside.
    const original = mine(profile, 'notes.gguf', 'These are my notes on tides.\n'.repeat(4096));
    const left = asLeft(original);
    await answerAddWith(app, original, ADD);
    const section = await openSection(ui);
    const before = await slice(ui, 'ai');

    await section.getByRole('button', { name: 'Add a model file…' }).click();

    // The button says why, in words that stay.
    await expect(section).toContainText(
      'The file was not added. It is not a model file that Oriel can read, or it is damaged.',
    );
    expect(await picksShown(app)).toHaveLength(1);
    expect(await questionsAsked(app)).toEqual([]);
    expect(await slice(ui, 'ai')).toEqual(before);
    expect(filesIn(modelsOf(profile))).toEqual([]);
    expect(addedIn(profile)).toBeNull();
    expect(asLeft(original)).toEqual(left);

    // Another can be added right away.
    expect(await invoke(ui, 'ai:add-file')).toEqual({ kind: 'refused', reason: 'not-a-model' });
    const id = await add(app, ui, mine(profile, 'stories.gguf', plainModel()));
    await expect(section.getByRole('radio', { name: 'stories.gguf' })).toBeVisible();
    expect(await addedModels(ui)).toEqual([id]);
  });

  test('a no to the question, or to the dialog before it, adds nothing', async ({
    app,
    ui,
    profile,
  }) => {
    const original = mine(profile, 'stories.gguf', plainModel());
    const left = asLeft(original);
    await invoke(ui, 'settings:set', { onDeviceAi: true });
    const before = await slice(ui, 'ai');
    expect(before.canAdd).toBe(true);

    // The person closes the dialog a file is picked in: nothing is asked.
    await answerAddWith(app, null, ADD);
    expect(await invoke(ui, 'ai:add-file')).toEqual({ kind: 'cancelled' });
    expect(await picksShown(app)).toHaveLength(1);
    expect(await questionsAsked(app)).toEqual([]);

    // They pick the file and say no to the question. It was read by then, and what the question says of it is
    // what its header says: a model that names no way of writing turns.
    await answerAddWith(app, original, CANCEL);
    expect(await invoke(ui, 'ai:add-file')).toEqual({ kind: 'cancelled' });
    expect((await questionsAsked(app)).map((each) => each.question)).toEqual([
      'warning: Add “stories.gguf” as a model?' +
        '\nBy its header, this file holds a model of the Llama kind (1.2 MB). It names no way of writing conversations that Oriel knows, so what a site sends reaches it as plain text, and its answers may be poor.' +
        QUESTION_END,
    ]);

    expect(await slice(ui, 'ai')).toEqual(before);
    expect(filesIn(modelsOf(profile))).toEqual([]);
    expect(addedIn(profile)).toBeNull();
    expect(asLeft(original)).toEqual(left);
  });

  test('two files of one name are told apart, and each is the model its own header says', async ({
    app,
    ui,
    profile,
  }) => {
    await invoke(ui, 'settings:set', { onDeviceAi: true });
    const plain = await add(app, ui, mine(profile, 'stories.gguf', plainModel()));
    const folder = path.join(profile, 'my models', 'taught');
    mkdirSync(folder, { recursive: true });
    const second = path.join(folder, 'Stories.gguf');
    writeFileSync(second, chatmlModel());
    const taught = await add(app, ui, second);

    expect(taught).not.toBe(plain);
    const names = (await slice(ui, 'ai')).models.map(({ model }) => model.name);
    expect(names).toEqual(['Fixture Small', 'stories.gguf', 'Stories.gguf (2)']);
    expect(filesIn(modelsOf(profile))).toEqual([`${plain}.gguf`, `${taught}.gguf`].sort());

    const page = await load(app, ui, AI);
    expect(await invoke(ui, 'settings:set', { aiModel: plain })).toMatchObject({ aiModel: plain });
    await available(page);
    await startAndAnswer(ui, page, { allow: true, remember: false });
    await expect(conversation(page)).toHaveText('open');
    expect(await modelOf(page)).toBe('plain 2048');

    // The other one is chosen: what the page had ends, and its next conversation is with that model. The
    // person's yes was for the page, whichever model answers it.
    const [first] = await hostPids(app);
    expect(await invoke(ui, 'settings:set', { aiModel: taught })).toMatchObject({
      aiModel: taught,
    });
    await expect.poll(() => replaced(app, first)).toBe(true);
    await available(page);
    await start(page);
    await expect(conversation(page)).toHaveText('open');
    expect(await modelOf(page)).toBe('chatml 2048');
  });
});

test.describe('a model file of the person’s own, from one start to the next', () => {
  test('is there again with the person’s choice, and is not used once its copy was changed', async ({
    profile,
  }) => {
    const env = await scripted(profile);
    const original = mine(profile, 'stories.gguf', plainModel());
    let id = '';

    await runApp(profile, env, async (app, ui) => {
      await invoke(ui, 'settings:set', { onDeviceAi: true });
      id = await add(app, ui, original);
      expect(await invoke(ui, 'settings:set', { aiModel: id })).toMatchObject({ aiModel: id });
    });
    const copy = path.join(modelsOf(profile), `${id}.gguf`);
    expect(sha256Of(copy)).toBe(sha256Of(original));

    // The next start: listed, chosen, and its copy is the one that was hashed, so it answers.
    await runApp(profile, env, async (app, ui) => {
      expect(await addedModels(ui)).toEqual([id]);
      expect(await slice(ui, 'ai')).toMatchObject({ chosen: id, active: id });
      await expect.poll(() => statusOf(ui, id)).toEqual({ kind: 'ready' });
      const page = await load(app, ui, AI);
      await available(page);
      await startAndAnswer(ui, page, { allow: true, remember: false });
      await expect(conversation(page)).toHaveText('open');
      expect(await modelOf(page)).toBe('plain 2048');
    });

    // While Oriel is closed, something writes into its copy: one bit, and the file is as long as before.
    const bytes = readFileSync(copy);
    bytes[bytes.length - 1] = (bytes.at(-1) ?? 0) ^ 1;
    writeFileSync(copy, bytes);

    // The copy is hashed again before anybody may use it, is not the file that was added, and is deleted. The
    // model stays listed and chosen, answers nobody, and Settings says what to do about it.
    await runApp(profile, env, async (app, ui) => {
      await expect.poll(() => statusOf(ui, id)).toEqual({ kind: 'absent' });
      expect(await slice(ui, 'ai')).toMatchObject({ chosen: id, active: id });
      expect(filesIn(modelsOf(profile))).toEqual([]);
      const page = await load(app, ui, AI);
      expect(await availability(page, 20_000)).toBe('unavailable');

      await invoke(ui, 'tab:new', { url: 'oriel://settings/ai' });
      const section = ui.getByRole('group', { name: 'On-device AI', exact: true });
      await expect(section).toContainText(
        'Oriel’s copy of this file is gone or was changed. To use the model again, remove it and add the file again.',
      );
      // The file it was added from is where it was, and can be added again.
      await section.getByRole('button', { name: 'Remove stories.gguf' }).click();
      await ui
        .getByRole('alertdialog', { name: 'Remove stories.gguf?' })
        .getByRole('button', { name: 'Remove' })
        .click();
      await expect.poll(() => addedModels(ui)).toEqual([]);
      const again = await add(app, ui, original);
      expect(again).not.toBe(id);
      expect(sha256Of(path.join(modelsOf(profile), `${again}.gguf`))).toBe(sha256Of(original));
    });
  });

  test('a copy that the document lists, and whose header Oriel never read, is judged before it is used', async ({
    profile,
  }) => {
    const env = await scripted(profile);
    // Whoever can write the profile lists a model with the hash of a file of theirs for its pin, and puts that
    // file in Oriel's folder under the copy's name. It is no model, and nothing of Oriel's ever read it.
    const id = 'own-0a1b2c3d';
    const copy = path.join(modelsOf(profile), `${id}.gguf`);
    const planted = new Uint8Array(4096).fill(0x41);
    mkdirSync(modelsOf(profile), { recursive: true });
    writeFileSync(copy, planted);
    writeFileSync(
      path.join(profile, 'data', 'oriel', 'ai.json'),
      JSON.stringify({
        added: [
          {
            id,
            name: 'planted.gguf',
            sizeBytes: planted.length,
            sha256: sha256Of(copy),
            format: 'plain',
            contextTokens: 2048,
          },
        ],
      }),
    );

    // Its header is read before it is hashed: it is no model, so it is deleted, and the model is listed
    // without a copy.
    await runApp(profile, env, async (_app, ui) => {
      expect(await addedModels(ui)).toEqual([id]);
      await expect.poll(() => statusOf(ui, id)).toEqual({ kind: 'absent' });
      expect(filesIn(modelsOf(profile))).toEqual([]);
    });
    // And it does not come back.
    await runApp(profile, env, async (_app, ui) => {
      expect(await addedModels(ui)).toEqual([id]);
      expect(await statusOf(ui, id)).toEqual({ kind: 'absent' });
      expect(filesIn(modelsOf(profile))).toEqual([]);
    });
  });
});

/**
 * How long the engine may take to start and to put the model in memory, as in `ai-engine.spec.ts`: where the
 * system looks native files over the first time they are loaded, that alone is half a minute.
 */
const ENGINE = 90_000;

test.describe('a model file of the person’s own and the engine', () => {
  test.describe.configure({ timeout: 240_000 });

  test('the file that was added answers a site in its own words', async ({ profile }) => {
    // llama.cpp itself, with nothing answered by rule: the tests' real model, added from a file.
    const env = await catalogueFor(profile, newRun(), 'model.gguf');
    const original = mine(profile, 'stories260K.gguf', plainModel());
    const left = asLeft(original);

    await runApp(profile, env, async (app, ui) => {
      await invoke(ui, 'settings:set', { onDeviceAi: true });
      const id = await add(app, ui, original);
      expect(await invoke(ui, 'settings:set', { aiModel: id })).toMatchObject({ aiModel: id });

      const page = await load(app, ui, AI);
      await available(page, ENGINE);
      await startAndAnswer(ui, page, { allow: true, remember: false });
      // The conversation opens once the model is in memory: the engine has read Oriel's copy by then.
      await expect(conversation(page)).toHaveText('open', { timeout: ENGINE });

      // The model writes on and on: the page takes twelve pieces of the story and stops it.
      await ask(page, 'Once upon a time', { stopAfter: 12 });
      await expect(state(page)).toHaveText('failed: AbortError', { timeout: ENGINE });
      expect(await chunks(page)).toBe(12);
      const story = (await answer(page).textContent()) ?? '';
      expect(story.trim()).not.toBe('');
      // Not what the engine that answers by rule would have said.
      expect(story).not.toContain('Echo:');
      expect(await statusOf(ui, id)).toEqual({ kind: 'ready' });
    });

    expect(asLeft(original)).toEqual(left);
  });

  test('a file whose own words lead a page’s text to a marker is added by its header, and answers nobody', async ({
    profile,
  }) => {
    // By its header this is a model that Oriel runs: ChatML by its template, and both of ChatML's markers
    // control tokens of its vocabulary. So it is added. The engine asks the model's own tokenizer before it
    // answers with any model, and this one reads a text that spells a marker as the marker: a page could end
    // its turn with it and write another speaker's.
    const env = await catalogueFor(profile, newRun(), 'model.gguf');
    const original = mine(profile, 'led.gguf', ledModel());

    await runApp(profile, env, async (app, ui) => {
      await invoke(ui, 'settings:set', { onDeviceAi: true });
      const id = await add(app, ui, original);
      await expect.poll(() => addedIn(profile)).toMatchObject([{ id, format: 'chatml' }]);
      expect(await invoke(ui, 'settings:set', { aiModel: id })).toMatchObject({ aiModel: id });

      const page = await load(app, ui, AI);
      await available(page, ENGINE);
      await startAndAnswer(ui, page, { allow: true, remember: false });
      await expect(conversation(page)).toHaveText(/^refused: /, { timeout: ENGINE });
      // As with any file the engine cannot use: Settings says that the model stopped working, nothing runs
      // for it, and a site is told that there is no model.
      await expect.poll(() => statusOf(ui, id)).toEqual({ kind: 'stopped' });
      await expect.poll(() => hostPids(app)).toEqual([]);
      expect(await availability(page)).toBe('unavailable');
    });
  });
});
