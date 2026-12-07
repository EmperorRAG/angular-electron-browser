import type { Page } from '@playwright/test';
import type { OrielBridge, Prompt } from '@oriel/contract';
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

  test('a page the tab is sent on to asks too: the tab is on its way there', async ({
    app,
    ui,
  }) => {
    // From the new tab page, which is on no server, by way of an address that sends the tab on.
    const { activeId } = await slice(ui, 'tabs');
    await invoke(ui, 'nav:go', { id: activeId ?? '', url: `${SITE}/redirect?to=/auth` });
    const prompt = await onlyPrompt(ui);
    expect(prompt).toMatchObject({ kind: 'signIn', tabId: activeId, host: new URL(SITE).host });

    await invoke(ui, 'prompt:sign-in', {
      id: prompt.id,
      username: 'oriel',
      password: 'lighthouse',
    });
    const page = await pageByUrl(app, AUTH);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Signed in');
  });

  test('a window a page opens at another server asks in its own tab', async ({ app, ui }) => {
    const HELLO = `${SITE}/hello`;
    const OTHER_AUTH = `${AUTH.replace('127.0.0.1', 'localhost')}`;
    const { activeId } = await slice(ui, 'tabs');
    await invoke(ui, 'nav:go', { id: activeId ?? '', url: HELLO });
    const page = await pageByUrl(app, HELLO);
    // A button of the page's own, and a real click on it: a window opened without one is stopped.
    await page.evaluate((url) => {
      const button = document.createElement('button');
      button.textContent = 'Open the staff area';
      button.addEventListener('click', () => window.open(url));
      document.body.append(button);
    }, OTHER_AUTH);
    await page.getByRole('button', { name: 'Open the staff area' }).click();

    const prompt = await onlyPrompt(ui);
    const { tabs, activeId: opened } = await slice(ui, 'tabs');
    expect(tabs).toHaveLength(2);
    expect(opened).not.toBe(activeId);
    // The new tab asks, in the name of the server it is going to.
    expect(prompt).toMatchObject({
      kind: 'signIn',
      tabId: opened,
      host: new URL(OTHER_AUTH).host,
    });

    await invoke(ui, 'prompt:sign-in', {
      id: prompt.id,
      username: 'oriel',
      password: 'lighthouse',
    });
    const staff = await pageByUrl(app, OTHER_AUTH);
    await expect(staff.getByRole('heading', { level: 1 })).toHaveText('Signed in');
  });

  test('a frame from another server cannot ask the person for a password', async ({ app, ui }) => {
    const EMBED = `${SITE}/auth-embed`;
    const { activeId } = await slice(ui, 'tabs');
    // Every question the window is told of from now on, however briefly it is there.
    await ui.evaluate(() => {
      const scope = globalThis as unknown as { oriel: OrielBridge; asked: Prompt[] };
      scope.asked = [];
      scope.oriel.on('state', (event) => {
        if (event.slice === 'prompts') {
          scope.asked.push(...event.value.prompts);
        }
      });
    });
    await invoke(ui, 'nav:go', { id: activeId ?? '', url: EMBED });
    const page = await pageByUrl(app, EMBED);

    // The frame gets the server's refusal, as if the person had said no.
    await expect(page.locator('#state')).toHaveText('answered');
    await expect(page.frameLocator('iframe').getByRole('heading', { level: 1 })).toHaveText(
      'Sign in needed',
    );
    expect((await slice(ui, 'prompts')).prompts).toEqual([]);
    const asked = await ui.evaluate(() => (globalThis as unknown as { asked: Prompt[] }).asked);
    expect(asked).toEqual([]);
  });

  test('a frame from the page’s own server may ask, and names that server', async ({ app, ui }) => {
    const EMBED = `${SITE}/auth-embed?from=own`;
    const { activeId } = await slice(ui, 'tabs');
    await invoke(ui, 'nav:go', { id: activeId ?? '', url: EMBED });
    const page = await pageByUrl(app, EMBED);

    const prompt = await onlyPrompt(ui);
    expect(prompt).toMatchObject({ kind: 'signIn', host: new URL(SITE).host, realm: 'Fixture' });
    await expect(page.locator('#state')).toHaveText('waiting');

    await invoke(ui, 'prompt:sign-in', {
      id: prompt.id,
      username: 'oriel',
      password: 'lighthouse',
    });
    await expect(page.locator('#state')).toHaveText('answered');
    await expect(page.frameLocator('iframe').getByRole('heading', { level: 1 })).toHaveText(
      'Signed in',
    );
  });
});
