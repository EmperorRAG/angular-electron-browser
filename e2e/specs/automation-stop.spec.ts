import type { ElectronApplication, Page } from '@playwright/test';
import {
  chooseMenuItem,
  expect,
  invoke,
  pageByUrl,
  pressKey,
  SITE,
  slice,
  test,
  UI,
  uiOf,
} from '../support/app';
import {
  type AgentClient,
  answerQuestions,
  closePopup,
  codeOf,
  connect,
  controlOf,
  debuggerAttached,
  grantClaude,
  launchPerson,
  launchSeeded,
  okText,
  questionsAsked,
  refIn,
  shotOf,
  shotWhenReady,
  tabIdIn,
  textOf,
  windowIdIn,
} from '../support/automation';

/**
 * Stop, the person's way out of every extension's control: from the band, the application menu, Shift+Escape and
 * the band of Oriel's own window, in A.7's order, and "Let Claude continue" afterwards. And a tab the person hands
 * over, and takes back.
 */

const HELLO = `${SITE}/hello`;
const KEYS = `${SITE}/keys`;

const band = (ui: Page) => ui.locator('ori-control-band');

/** Opens a tab of Claude's at `url` and answers its number. */
async function openTab(agent: AgentClient, url: string): Promise<number> {
  const opened = await agent.call('tabs_create_mcp', { url });
  okText(opened);
  return tabIdIn(opened);
}

/**
 * Where no application menu is shown (Windows, Linux), Stop's item is in the menu unseen, for its shortcut alone
 * (`unseen('control.stop')` in `electron/main/commands/menu-template.ts`): finds the one unseen item of that label,
 * holds it to Shift+Escape, and chooses it as its shortcut does.
 */
async function chooseUnseenStop(app: ElectronApplication): Promise<void> {
  const found = await app.evaluate(({ BaseWindow, Menu }) => {
    const items: Electron.MenuItem[] = [];
    const walk = (menu: Electron.Menu | null | undefined): void => {
      for (const item of menu?.items ?? []) {
        if (item.label === 'Stop extensions’ control') {
          items.push(item);
        }
        walk(item.submenu);
      }
    };
    walk(Menu.getApplicationMenu());
    const [item] = items;
    if (items.length === 1 && item && !item.visible) {
      (item.click as (event: object, window: unknown) => void)(
        { triggeredByAccelerator: true },
        BaseWindow.getAllWindows()[0],
      );
    }
    return items.map((each) => ({ visible: each.visible, accelerator: each.accelerator }));
  });
  expect(found).toEqual([{ visible: false, accelerator: 'Shift+Escape' }]);
}

/** Holds the test until Claude is on the window's stopped list, and holds nothing else. */
async function untilStopped(ui: Page): Promise<void> {
  await expect
    .poll(async () => (await controlOf(ui)).stopped.map((each) => each.name))
    .toEqual(['Claude']);
  const control = await controlOf(ui);
  expect(control.tabs).toEqual({});
  expect(control.window).toBeNull();
}

/** Lets Claude continue from the toolbar's popup, as the person does; main asks first, and is answered yes. */
async function letContinue(app: ElectronApplication, ui: Page): Promise<void> {
  await answerQuestions(app, [{ message: 'Let Claude continue?', answer: { button: 'Let it' } }]);
  const asked = (await questionsAsked(app)).length;
  await ui.locator('ori-extensions-action button').first().click();
  const popup = ui.getByRole('dialog', { name: 'Extensions' });
  await expect(popup).toBeVisible();
  await expect(popup).toContainText('Claude was stopped.');
  await popup.getByRole('button', { name: 'Let Claude continue' }).click();
  await expect.poll(async () => (await questionsAsked(app)).length).toBe(asked + 1);
  const question = (await questionsAsked(app)).at(-1);
  expect(question).toMatchObject({
    message: 'Let Claude continue?',
    buttons: ['Let it', 'Cancel'],
    defaultId: 1,
    parent: true,
    answer: 'Let it',
  });
  await expect.poll(async () => (await controlOf(ui)).stopped).toEqual([]);
  await closePopup(app, ui);
}

test.describe('Stop', () => {
  test('Stop in the band ends a call in flight, and everything else, in order', async ({
    profile,
  }) => {
    const app = await launchSeeded(profile);
    try {
      const ui = await uiOf(app);
      const agent = await connect(profile);
      const tab = await openTab(agent, HELLO);
      await pageByUrl(app, HELLO);
      await expect(band(ui)).toContainText('Claude is controlling this tab.');

      const hanging = agent.start(
        'javascript_tool',
        { tabId: tab, text: 'new Promise(() => {})' },
        { timeoutMs: 25_000 },
      );
      await expect
        .poll(async () => Object.values((await controlOf(ui)).tabs).some((each) => each.acting))
        .toBe(true);
      expect(await debuggerAttached(app, HELLO)).toBe(true);

      const pressed = Date.now();
      await band(ui).getByRole('button', { name: 'Stop' }).click();
      const answer = await hanging.answer;
      expect(codeOf(answer), textOf(answer)).toBe('stopped');
      expect(Date.now() - pressed).toBeLessThan(2_000);

      await untilStopped(ui);
      await expect(band(ui).getByRole('button')).toHaveCount(0);
      await expect(band(ui)).not.toContainText('Claude');
      expect(await debuggerAttached(app, HELLO)).toBe(false);
      for (const [tool, args] of [
        ['tabs_context_mcp', {}],
        ['get_page_text', { tabId: tab }],
        ['tabs_create_mcp', { url: HELLO }],
      ] as const) {
        expect(codeOf(await agent.call(tool, args)), tool).toBe('stopped');
      }

      await letContinue(app, ui);
      okText(await agent.call('tabs_create_mcp', { url: `${SITE}/second` }));
      agent.close();
    } finally {
      await app.close();
    }
  });

  test('Shift+Escape stops from inside a page that keeps every key', async ({ profile }) => {
    const app = await launchSeeded(profile);
    try {
      const ui = await uiOf(app);
      const agent = await connect(profile);
      const tab = await openTab(agent, KEYS);
      const page = await pageByUrl(app, KEYS);
      shotOf(await agent.call('computer', { action: 'screenshot', tabId: tab }));
      await expect(band(ui)).toContainText('Claude is controlling this tab.');

      // A control: an ordinary key pressed the same way reaches the page, which shows it.
      await pressKey(app, KEYS, 'A');
      await expect(page.locator('#key')).toHaveText('key:a');
      expect(await controlOf(ui)).toMatchObject({ stopped: [] });

      await pressKey(app, KEYS, 'Escape', 'shift');
      await untilStopped(ui);
      expect(await debuggerAttached(app, KEYS)).toBe(false);
      // The page did not get Shift+Escape: it still shows the key before it.
      await expect(page.locator('#key')).toHaveText('key:a');
      expect(codeOf(await agent.call('get_page_text', { tabId: tab }))).toBe('stopped');
      agent.close();
    } finally {
      await app.close();
    }
  });

  test('Stop from the application menu', async ({ profile }) => {
    const app = await launchSeeded(profile);
    try {
      const ui = await uiOf(app);
      const agent = await connect(profile);
      const tab = await openTab(agent, HELLO);
      await pageByUrl(app, HELLO);
      await expect(band(ui)).toContainText('Claude is controlling this tab.');
      if (process.platform === 'darwin') {
        // On the Mac, an item on show in the application menu.
        const label = await app.evaluate(
          ({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('control.stop')?.label,
        );
        expect(label).toBe('Stop extensions’ control');
        await chooseMenuItem(app, 'control.stop');
      } else {
        // Windows and Linux show no application menu: the item is there unseen, for Shift+Escape alone.
        await chooseUnseenStop(app);
      }
      await untilStopped(ui);
      expect(await debuggerAttached(app, HELLO)).toBe(false);
      expect(codeOf(await agent.call('get_page_text', { tabId: tab }))).toBe('stopped');
      agent.close();
    } finally {
      await app.close();
    }
  });

  test('Stop in Oriel’s own window, by the person or by Claude itself', async ({ profile }) => {
    const app = await launchSeeded(profile);
    try {
      const ui = await uiOf(app);
      const agent = await connect(profile);
      const windowId = windowIdIn(await agent.call('oriel_windows', {}));
      await shotWhenReady(agent, { windowId });
      okText(await agent.call('read_page', { windowId, filter: 'interactive' }));
      await expect.poll(async () => (await controlOf(ui)).window?.name).toBe('Claude');
      await expect(band(ui)).toContainText('Claude is controlling this window.');
      expect(await debuggerAttached(app, UI)).toBe(true);

      await band(ui).getByRole('button', { name: 'Stop' }).click();
      await untilStopped(ui);
      expect(await debuggerAttached(app, UI)).toBe(false);
      expect(codeOf(await agent.call('computer', { action: 'screenshot', windowId }))).toBe(
        'stopped',
      );

      // Claude pressing the band's Stop itself: not refused (`control:stop` is free), and it stops Claude.
      await letContinue(app, ui);
      await shotWhenReady(agent, { windowId });
      await expect(band(ui)).toContainText('Claude is controlling this window.');
      const outline = okText(await agent.call('read_page', { windowId, filter: 'interactive' }));
      const stop = refIn(outline, 'button', 'Stop');
      const pressed = await agent.call('computer', { action: 'left_click', windowId, ref: stop });
      expect(pressed.ok, textOf(pressed)).toBe(true);
      await untilStopped(ui);
      expect(await debuggerAttached(app, UI)).toBe(false);
      agent.close();
    } finally {
      await app.close();
    }
  });

  test('a tab the person hands over, and takes back', async ({ profile }) => {
    const app = await launchPerson(profile);
    try {
      const ui = await uiOf(app);
      // Every site on, so that reading the handed tab asks nothing more.
      await grantClaude(app, ui, { everySite: true }, [
        { message: 'Let a program use', answer: { button: 'Allow' } },
        { message: 'Let Claude use this tab?', answer: { button: 'Let it' } },
      ]);
      const { activeId } = await slice(ui, 'tabs');
      await invoke(ui, 'nav:go', { id: activeId ?? '', url: HELLO });
      await pageByUrl(app, HELLO);

      const asked = (await questionsAsked(app)).length;
      await ui.locator('ori-extensions-action button').first().click();
      const popup = ui.getByRole('dialog', { name: 'Extensions' });
      await popup.getByRole('button', { name: 'Let Claude use this tab' }).click();
      await expect
        .poll(async () => Object.values((await controlOf(ui)).tabs).map((each) => each.how))
        .toEqual(['handed']);
      const question = (await questionsAsked(app))[asked];
      expect(question).toMatchObject({
        message: 'Let Claude use this tab?',
        buttons: ['Let it', 'Cancel'],
        defaultId: 1,
        parent: true,
        answer: 'Let it',
      });
      await closePopup(app, ui);
      await expect(band(ui)).toContainText('You let Claude use this tab.');
      await expect(band(ui).getByRole('button', { name: 'Take back' })).toBeVisible();

      const agent = await connect(profile);
      const tab = tabIdIn(await agent.call('tabs_context_mcp', {}));
      expect(okText(await agent.call('get_page_text', { tabId: tab }))).toContain('A plain page.');

      await band(ui).getByRole('button', { name: 'Take back' }).click();
      await expect.poll(async () => (await controlOf(ui)).tabs).toEqual({});
      await expect(band(ui).getByRole('button')).toHaveCount(0);
      expect(await debuggerAttached(app, HELLO)).toBe(false);
      const after = await agent.call('get_page_text', { tabId: tab });
      expect(['not-yours', 'gone']).toContain(codeOf(after));
      agent.close();
    } finally {
      await app.close();
    }
  });
});
