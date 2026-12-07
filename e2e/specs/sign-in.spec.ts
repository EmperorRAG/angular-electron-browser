import type { Page } from '@playwright/test';
import type { Prompt } from '@oriel/contract';
import { expect, invoke, pageByUrl, SITE, slice, test } from '../support/app';

const AUTH = `${SITE}/auth`;

/** Sends the tab on show to the page that wants a name and a password. Nothing commits until it is answered. */
async function goToAuth(ui: Page): Promise<string> {
  const { activeId } = await slice(ui, 'tabs');
  await invoke(ui, 'nav:go', { id: activeId ?? '', url: AUTH });
  return activeId ?? '';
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

test.describe('sign-in challenges', () => {
  test('a server that wants a name and a password asks the person, and the right ones open the page', async ({
    app,
    ui,
  }) => {
    const tabId = await goToAuth(ui);
    const prompt = await onlyPrompt(ui);
    expect(prompt).toEqual({
      kind: 'signIn',
      id: prompt.id,
      tabId,
      host: new URL(SITE).host,
      realm: 'Fixture',
      proxy: false,
    });

    await invoke(ui, 'prompt:sign-in', {
      id: prompt.id,
      username: 'oriel',
      password: 'lighthouse',
    });
    const page = await pageByUrl(app, AUTH);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Signed in');
    expect((await slice(ui, 'prompts')).prompts).toEqual([]);
  });

  test('a wrong password is asked about again', async ({ app, ui }) => {
    await goToAuth(ui);
    const first = await onlyPrompt(ui);
    await invoke(ui, 'prompt:sign-in', { id: first.id, username: 'oriel', password: 'harbour' });

    // The server refuses what was typed and asks again: a new question.
    await expect
      .poll(async () => (await slice(ui, 'prompts')).prompts.map((prompt) => prompt.id))
      .toEqual([expect.not.stringMatching(`^${first.id}$`)]);
    const second = await onlyPrompt(ui);
    await invoke(ui, 'prompt:sign-in', {
      id: second.id,
      username: 'oriel',
      password: 'lighthouse',
    });
    const page = await pageByUrl(app, AUTH);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Signed in');
  });

  test('a cancelled question leaves the server’s refusal on show', async ({ app, ui }) => {
    await goToAuth(ui);
    const prompt = await onlyPrompt(ui);

    await invoke(ui, 'prompt:cancel', { id: prompt.id });
    const page = await pageByUrl(app, AUTH);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sign in needed');
    expect((await slice(ui, 'prompts')).prompts).toEqual([]);
  });
});
