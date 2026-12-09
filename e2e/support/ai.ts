import type { ElectronApplication, FrameLocator, Page } from '@playwright/test';
import type { Prompt } from '@oriel/contract';
import { expect, invoke, pageByUrl, SITE, slice } from './app';
import { DOWNLOAD, MODEL_ID, modelStatus } from './model';

/**
 * The fixture site's page that uses the language model (`/ai`), as the tests work it: by its buttons, as a
 * person would, and by the main process's slices for what the person is asked.
 */

/** The fixture site's page that uses the model. */
export const AI = `${SITE}/ai`;

/** Loads a page in the tab on show of a window and returns it. */
export async function load(app: ElectronApplication, ui: Page, url: string): Promise<Page> {
  const { activeId } = await slice(ui, 'tabs');
  await invoke(ui, 'nav:go', { id: activeId ?? '', url });
  return pageByUrl(app, url);
}

/** Fetches the model's file and switches the feature on, as the person does in Settings. */
export async function switchOn(ui: Page): Promise<void> {
  await invoke(ui, 'ai:download', { id: MODEL_ID });
  await expect.poll(() => modelStatus(ui), DOWNLOAD).toEqual({ kind: 'ready' });
  await invoke(ui, 'settings:set', { onDeviceAi: true });
}

/** A page, or a frame in one. */
export type Surface = Page | FrameLocator;

/**
 * Asks the page whether the model is there, and returns what it was told. `timeout`: how long the answer may
 * take, where the usual time is too short.
 */
export async function availability(page: Surface, timeout?: number): Promise<string> {
  const told = page.locator('#model');
  await told.evaluate((output) => {
    output.textContent = '';
  });
  await page.getByRole('button', { name: 'Check the model' }).click();
  await expect(told).not.toHaveText(/^(checking)?$/, timeout === undefined ? {} : { timeout });
  return (await told.textContent()) ?? '';
}

/**
 * Waits until the page is told that the model is there. The host takes a moment to start. While it loads the
 * engine's native files it answers nobody, so the page's first question waits for as long as that takes: a
 * blink as a rule, half a minute where the system looks the files over first or has to set up the graphics.
 * Each question is therefore given the whole time.
 */
export async function available(page: Surface, timeout = 20_000): Promise<void> {
  await expect.poll(() => availability(page, timeout), { timeout }).toBe('available');
}

export const conversation = (page: Surface) => page.locator('#conversation');
export const state = (page: Surface) => page.locator('#state');
export const answer = (page: Surface) => page.locator('#answer');
export const chunks = async (page: Surface): Promise<number> =>
  Number(await page.locator('#chunks').textContent());

export async function start(page: Surface): Promise<void> {
  await conversation(page).evaluate((output) => {
    output.textContent = '';
  });
  await page.getByRole('button', { name: 'Start a conversation' }).click();
}

/**
 * Asks `text`. With a `schema`, the answer is to be JSON that follows it. With `stopAfter`, the page stops the
 * answer itself once that many pieces of it have come.
 */
export async function ask(
  page: Surface,
  text: string,
  how: { readonly schema?: object; readonly stopAfter?: number } = {},
): Promise<void> {
  await page.getByLabel('Prompt').fill(text);
  await page.getByLabel('Schema').fill(how.schema ? JSON.stringify(how.schema) : '');
  await page.getByLabel('Stop after').fill(how.stopAfter ? String(how.stopAfter) : '');
  await page.getByRole('button', { name: 'Ask', exact: true }).click();
}

/**
 * Starts `count` conversations from the page's own script, one after the other, and keeps every one of them
 * where the page's script keeps things: none ends because the page let go of it. Returns what became of each,
 * `open` or the name of the error, and writes `kept` where the page says how its conversation stands.
 */
export function keepConversations(page: Page, count: number): Promise<string[]> {
  return page.evaluate(async (wanted) => {
    const scope = globalThis as unknown as {
      LanguageModel: { create(): Promise<unknown> };
      kept?: unknown[];
    };
    scope.kept ??= [];
    const told: string[] = [];
    for (let each = 0; each < wanted; each++) {
      try {
        scope.kept.push(await scope.LanguageModel.create());
        told.push('open');
      } catch (error) {
        told.push(error instanceof Error ? error.name : 'refused');
      }
    }
    const output = document.getElementById('conversation');
    if (output) {
      output.textContent = 'kept';
    }
    return told;
  }, count);
}

/**
 * Asks for a conversation and takes the request back, `count` times over, from the page's own script. Each
 * request is with the main process before it is taken back. To that end the page asks twice whether the model
 * is there, and waits for each answer. Chromium asks that by itself before it passes a request on, and the
 * host answers a page with the answer that is under way, so the page's first answer can come before the
 * request has gone; its second question goes the same way behind the request. Returns how many of the requests
 * ended as taken back: the ones that still waited for the person then. A request that the main process
 * refuses is told so before the page takes it back, and is not one of them.
 */
export function askAndTakeBack(page: Page, count: number): Promise<number> {
  return page.evaluate(async (wanted) => {
    const { LanguageModel } = globalThis as unknown as {
      LanguageModel: {
        create(options: { readonly signal: AbortSignal }): Promise<unknown>;
        availability(): Promise<string>;
      };
    };
    let takenBack = 0;
    for (let each = 0; each < wanted; each++) {
      const stop = new AbortController();
      const made = LanguageModel.create({ signal: stop.signal }).then(
        () => 'open',
        (error: unknown) => (error instanceof Error ? error.name : 'refused'),
      );
      await LanguageModel.availability();
      await LanguageModel.availability();
      stop.abort();
      if ((await made) === 'AbortError') {
        takenBack += 1;
      }
    }
    return takenBack;
  }, count);
}

/**
 * What one more of `text` costs in tokens, as a conversation of the page's own script measures a message:
 * sixteen of them in a row against eight, by eight. Whatever a message costs besides its text is in both.
 */
export function costOfEach(page: Page, text: string): Promise<number> {
  return page.evaluate(async (each) => {
    const { LanguageModel } = globalThis as unknown as {
      LanguageModel: {
        create(): Promise<{
          measureContextUsage(input: string): Promise<number>;
          destroy(): void;
        }>;
      };
    };
    const conversation = await LanguageModel.create();
    try {
      const sixteen = await conversation.measureContextUsage(each.repeat(16));
      const eight = await conversation.measureContextUsage(each.repeat(8));
      return (sixteen - eight) / 8;
    } finally {
      conversation.destroy();
    }
  }, text);
}

/** What the page's own script was given at each step of `talkItThrough`. */
export interface TalkedThrough {
  /** The most tokens a conversation may hold. */
  readonly window: number;
  /** What a message was said to take, before it was added. */
  readonly measured: number;
  /** The tokens the conversation held: as it began, with the message added, and after its first answer. */
  readonly usage: readonly number[];
  /** The answer to `/turns`, asked of the conversation with the message added. */
  readonly turns: string;
  /** The copy: what it held as it was made, and its answers to `/turns` and `/system`. */
  readonly copy: { readonly usage: number; readonly turns: string; readonly system: string };
  /** The answer to `/turns` from the conversation that was copied, after the copy had been asked twice. */
  readonly turnsBesideCopy: string;
  /** What asking the copy gave once it had been ended: an error's name. */
  readonly copyEnded: string;
  /** The answer to `/turns` after two more messages were added, one of the page's and one of the model's. */
  readonly turnsAfterTwo: string;
  /** An answer that goes on from words the page gave, and the tokens that asking for it added. */
  readonly goesOn: { readonly answer: string; readonly added: number };
  /** What asking gave once the conversation itself had been ended: an error's name. */
  readonly ended: string;
}

/**
 * Holds a conversation from the page's own script, through the calls that the page's buttons do not make: it
 * measures a message and adds it without asking, copies the conversation and ends the copy, adds messages of
 * both sides, and asks for an answer that goes on from given words. `system` is the conversation's system
 * prompt.
 */
export function talkItThrough(page: Page, system: string): Promise<TalkedThrough> {
  return page.evaluate(async (systemPrompt) => {
    interface Conversation {
      readonly contextUsage: number;
      readonly contextWindow: number;
      append(input: unknown): Promise<void>;
      clone(): Promise<Conversation>;
      prompt(input: unknown): Promise<string>;
      measureContextUsage(input: unknown): Promise<number>;
      destroy(): void;
    }
    const { LanguageModel } = globalThis as unknown as {
      LanguageModel: { create(options: object): Promise<Conversation> };
    };
    const nameOf = (error: unknown): string => (error instanceof Error ? error.name : 'refused');

    const conversation = await LanguageModel.create({
      initialPrompts: [{ role: 'system', content: systemPrompt }],
    });
    const window = conversation.contextWindow;
    const began = conversation.contextUsage;
    const measured = await conversation.measureContextUsage('The tide is in.');
    await conversation.append('The tide is in.');
    const added = conversation.contextUsage;
    const turns = await conversation.prompt('/turns');
    const answered = conversation.contextUsage;

    const copy = await conversation.clone();
    const copied = {
      usage: copy.contextUsage,
      turns: await copy.prompt('/turns'),
      system: await copy.prompt('/system'),
    };
    const turnsBesideCopy = await conversation.prompt('/turns');
    copy.destroy();
    const copyEnded = await copy.prompt('/turns').catch(nameOf);

    await conversation.append([
      { role: 'user', content: 'Is it high?' },
      { role: 'assistant', content: 'It is.' },
    ]);
    const turnsAfterTwo = await conversation.prompt('/turns');
    const before = conversation.contextUsage;
    const answer = await conversation.prompt([
      { role: 'user', content: '/words 3' },
      { role: 'assistant', content: 'So: ', prefix: true },
    ]);
    const goesOn = { answer, added: conversation.contextUsage - before };
    conversation.destroy();
    const ended = await conversation.prompt('/turns').catch(nameOf);

    return {
      window,
      measured,
      usage: [began, added, answered],
      turns,
      copy: copied,
      turnsBesideCopy,
      copyEnded,
      turnsAfterTwo,
      goesOn,
      ended,
    };
  }, system);
}

export const prompts = async (ui: Page): Promise<readonly Prompt[]> =>
  (await slice(ui, 'prompts')).prompts;

/** Waits for the one question there is about a site, among those of every tab, and returns it. */
export async function promptOf(ui: Page, origin: string): Promise<Prompt> {
  const about = async (): Promise<readonly Prompt[]> =>
    (await prompts(ui)).filter(
      (prompt) => prompt.kind === 'permission' && prompt.origin === origin,
    );
  await expect.poll(async () => (await about()).length).toBe(1);
  const [prompt] = await about();
  if (!prompt) {
    throw new Error('The question went away.');
  }
  return prompt;
}

/** Waits for the one question there is, and returns it. */
export async function onlyPrompt(ui: Page): Promise<Prompt> {
  await expect.poll(async () => (await prompts(ui)).length).toBe(1);
  const [prompt] = await prompts(ui);
  if (!prompt) {
    throw new Error('The question went away.');
  }
  return prompt;
}

/**
 * Presses Allow in the window's own question about a site, as a person does, and waits until the question has
 * gone. A yes counts only once the question has been on show for half a second (sooner, nobody can have read
 * it), so a press that came too soon is made again.
 */
export async function pressAllow(ui: Page): Promise<void> {
  const question = ui.locator('ori-permission-prompt');
  const allow = question.getByRole('button', { name: 'Allow' });
  await expect(async () => {
    if (await allow.count()) {
      // The question may go between the look and the press: the look after it says which.
      await allow.click({ timeout: 1_000 }).catch(() => undefined);
    }
    await expect(question).toHaveCount(0, { timeout: 250 });
  }).toPass();
}

/** Starts a conversation and answers the question it brings. */
export async function startAndAnswer(
  ui: Page,
  page: Surface,
  answer: { readonly allow: boolean; readonly remember: boolean },
): Promise<Prompt> {
  await start(page);
  const prompt = await onlyPrompt(ui);
  await invoke(ui, 'prompt:permission', { id: prompt.id, ...answer });
  return prompt;
}

/** The process ids of the AI host: one while it runs. */
export function hostPids(app: ElectronApplication): Promise<number[]> {
  return app.evaluate(({ app: electron }) =>
    electron
      .getAppMetrics()
      .filter((metric) => metric.type === 'Utility' && metric.name === 'Oriel AI')
      .map((metric) => metric.pid),
  );
}

/** Whether the host with process id `old` is gone and one other host runs in its place. */
export async function replaced(
  app: ElectronApplication,
  old: number | undefined,
): Promise<boolean> {
  const pids = await hostPids(app);
  return pids.length === 1 && pids[0] !== old;
}

/** Ends the AI host as a crash would: at once, with nothing said. */
export async function killHost(app: ElectronApplication): Promise<void> {
  const [pid] = await hostPids(app);
  expect(pid, 'the AI host runs').toBeDefined();
  await app.evaluate((_electron, id) => {
    process.kill(id, 'SIGKILL');
  }, pid ?? 0);
}
