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
      // The fixture site is plain http: what is typed would travel unprotected, and the card says so.
      insecure: true,
      retry: false,
      username: '',
    });
    await expect(ui.locator('ori-sign-in-prompt')).toContainText(
      'The connection to this site is not secure.',
    );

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
    // It says that the answer was refused, and starts from the name that was tried. Never the password.
    expect(second).toMatchObject({ kind: 'signIn', retry: true, username: 'oriel' });
    expect(JSON.stringify(second)).not.toContain('harbour');
    const card = ui.locator('ori-sign-in-prompt');
    await expect(card).toContainText('That user name and password were not accepted. Try again.');
    await expect(card.getByLabel('User name')).toHaveValue('oriel');
    await expect(card.getByLabel('Password')).toHaveValue('');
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
