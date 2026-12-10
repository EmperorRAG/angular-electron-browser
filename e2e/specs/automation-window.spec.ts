import type { Page } from '@playwright/test';
import { addressBar, expect, invoke, pageByUrl, SITE, slice, test, uiOf } from '../support/app';
import {
  type AgentClient,
  answerHeld,
  answerQuestions,
  codeOf,
  connect,
  controlOf,
  grantClaude,
  launchPerson,
  launchSeeded,
  okText,
  questionsAsked,
  refIn,
  shotOf,
  tabIdIn,
  textOf,
  windowIdIn,
} from '../support/automation';
import { download, languageCatalogueFor, newPackRun, TRANSLATE } from '../support/translation';

/**
 * Oriel's own window as a target (the switch `interface`): Claude sees it as the person does, presses and types in
 * it and reads it as an outline, and what only the person may do stays theirs.
 */

const HELLO = `${SITE}/hello`;

/** The window's outline, interactive nodes only. */
const windowOutline = async (agent: AgentClient, windowId: number): Promise<string> =>
  okText(await agent.call('read_page', { windowId, filter: 'interactive' }));

/** A press by reference in the window. */
async function pressIn(agent: AgentClient, windowId: number, ref: string): Promise<void> {
  okText(await agent.call('computer', { action: 'left_click', windowId, ref }));
}

/** The address of the tab on show. */
async function activeUrl(ui: Page): Promise<string> {
  const tabs = await slice(ui, 'tabs');
  return tabs.tabs.find((each) => each.id === tabs.activeId)?.url ?? '';
}

/** The words a controlled window's Extensions page shows. */
const LOCKED =
  'An extension controls this window. Only you can change extensions: press Stop, or use another window.';

test.describe('automation of Oriel’s own window', () => {
  test('the window is driven: the address bar, a popup, Settings', async ({ profile }) => {
    const app = await launchSeeded(profile, {
      ...(await languageCatalogueFor(profile, newPackRun())),
      ORIEL_TRANSLATION_ENGINE: 'scripted',
    });
    try {
      const ui = await uiOf(app);
      await download(ui, 'de');
      const agent = await connect(profile);
      const tab = tabIdIn(await agent.call('tabs_create_mcp', { url: HELLO }));
      const windowId = windowIdIn(await agent.call('oriel_windows', {}));

      // One picture of the toolbar, the tab strip and the page; the band says the window is controlled.
      const shot = shotOf(await agent.call('computer', { action: 'screenshot', windowId }));
      expect(shot.text).toMatch(/^Screenshot of window \d+: /m);
      const band = ui.locator('ori-control-band');
      await expect(band).toContainText('Claude is controlling this window.');

      // The address bar and the toolbar's buttons have references.
      let outline = await windowOutline(agent, windowId);
      const bar = refIn(outline, 'combobox', 'Address and search bar');
      refIn(outline, 'button', 'Oriel menu');
      await pressIn(agent, windowId, bar);
      // The bar may have the keyboard already (a new tab gives it the keyboard), and then a press puts the caret at
      // the end of what it holds: Claude selects it all by the platform's chord, as a person does, before typing.
      const mod = process.platform === 'darwin' ? 'cmd' : 'ctrl';
      okText(await agent.call('computer', { action: 'key', windowId, text: `${mod}+a` }));
      await expect
        .poll(() =>
          addressBar(ui).evaluate(
            (field: HTMLInputElement) =>
              document.activeElement === field &&
              field.selectionStart === 0 &&
              field.selectionEnd === field.value.length,
          ),
        )
        .toBe(true);
      okText(await agent.call('computer', { action: 'type', windowId, text: TRANSLATE.german }));
      okText(await agent.call('computer', { action: 'key', windowId, text: 'Return' }));
      await expect.poll(() => activeUrl(ui)).toBe(TRANSLATE.german);
      await pageByUrl(app, TRANSLATE.german);

      // The toolbar's translate button opens the popup, over the page in the next picture.
      await expect(ui.getByRole('button', { name: 'Translate this page' })).toBeVisible();
      outline = await windowOutline(agent, windowId);
      await pressIn(agent, windowId, refIn(outline, 'button', 'Translate this page'));
      await expect(ui.getByRole('dialog', { name: 'Translate this page' })).toBeVisible();
      shotOf(await agent.call('computer', { action: 'screenshot', windowId }));
      outline = await windowOutline(agent, windowId);
      await pressIn(agent, windowId, refIn(outline, 'button', 'Translate'));
      // The popup stays open over the page, and while it is open a call to the window's tab waits (`asking`):
      // Claude closes it with Escape, in the window, as a person would.
      okText(await agent.call('computer', { action: 'key', windowId, text: 'Escape' }));
      await expect(ui.getByRole('dialog', { name: 'Translate this page' })).toBeHidden();
      await expect
        // Until main has heard that the popup is gone, the call answers `asking`, which a poll calls again for.
        .poll(async () => textOf(await agent.call('get_page_text', { tabId: tab })))
        .toContain('hello world');

      // A command opens Settings; a free setting changes by a press.
      okText(await agent.call('oriel_run_command', { windowId, command: 'open.settings' }));
      await expect.poll(() => activeUrl(ui)).toMatch(/^oriel:\/\/settings\//);
      const before = (await slice(ui, 'settings')).showBookmarksBar;
      await expect(ui.getByRole('switch', { name: 'Show the bookmarks bar' })).toBeVisible();
      outline = await windowOutline(agent, windowId);
      await pressIn(agent, windowId, refIn(outline, 'switch', 'Show the bookmarks bar'));
      await expect.poll(async () => (await slice(ui, 'settings')).showBookmarksBar).toBe(!before);
      agent.close();
    } finally {
      await app.close();
    }
  });

  test('a press that only the person may make is refused, before anything is asked', async ({
    profile,
  }) => {
    const app = await launchSeeded(profile);
    try {
      const ui = await uiOf(app);
      await answerQuestions(app, []);
      const agent = await connect(profile);
      const windowId = windowIdIn(await agent.call('oriel_windows', {}));
      shotOf(await agent.call('computer', { action: 'screenshot', windowId }));
      await expect.poll(async () => (await controlOf(ui)).window?.name).toBe('Claude');
      const extensions = await slice(ui, 'extensions');

      okText(await agent.call('oriel_run_command', { windowId, command: 'open.extensions' }));
      await expect.poll(() => activeUrl(ui)).toMatch(/^oriel:\/\/extensions\//);
      await expect(ui.getByText(LOCKED)).toBeVisible();
      const outline = okText(await agent.call('read_page', { windowId, filter: 'all' }));
      expect(outline).toContain(LOCKED);
      for (const name of ['Use every site without asking', 'Let it control Oriel’s own window']) {
        const line = new RegExp(
          `^\\s*- switch ${JSON.stringify(name)}[^\\n]*\\[(ref_\\d+)\\]`,
          'm',
        );
        const ref = line.exec(outline)?.[1];
        expect(ref, `the switch "${name}" in the outline`).toBeDefined();
        await agent.call('computer', { action: 'left_click', windowId, ref });
      }
      expect(await slice(ui, 'extensions')).toEqual(extensions);
      expect(await questionsAsked(app)).toEqual([]);

      // Main refuses each person-only request from the controlled window by itself, asking nobody.
      for (const [channel, arg] of [
        ['extensions:switch', { id: 'claude', name: 'every-site', on: false }],
        ['extensions:enable', { id: 'claude', on: false }],
        [
          'control:hand-over',
          { tabId: (await slice(ui, 'tabs')).activeId ?? '', extensionId: 'claude' },
        ],
        ['control:allow-again', { extensionId: 'claude' }],
      ] as const) {
        await expect(invoke(ui, channel, arg as never)).rejects.toThrow(
          /refused, an extension controls this window/,
        );
      }
      expect(await slice(ui, 'extensions')).toEqual(extensions);
      expect(await questionsAsked(app)).toEqual([]);

      // The popup offers no hand-over in a window an extension controls.
      await ui.locator('ori-extensions-action button').first().click();
      await expect(ui.getByRole('dialog', { name: 'Extensions' })).toBeVisible();
      await expect(ui.getByRole('button', { name: 'Let Claude use this tab' })).toHaveCount(0);
      agent.close();
    } finally {
      await app.close();
    }
  });

  test('a vouched press waits for the person’s answer in a box of the system’s', async ({
    profile,
  }) => {
    const app = await launchPerson(profile);
    try {
      const ui = await uiOf(app);
      // History the test makes first, as the person.
      const { activeId } = await slice(ui, 'tabs');
      await invoke(ui, 'nav:go', { id: activeId ?? '', url: `${SITE}/second` });
      await pageByUrl(app, `${SITE}/second`);
      const visits = async (): Promise<number> =>
        (await invoke(ui, 'history:query', { text: '', limit: 50 })).entries.length;
      await expect.poll(visits).toBeGreaterThan(0);

      await grantClaude(app, ui, { window: true, everySite: true });
      const agent = await connect(profile);
      const windowId = windowIdIn(await agent.call('oriel_windows', {}));
      okText(await agent.call('oriel_run_command', { windowId, command: 'open.settings' }));
      await expect.poll(() => activeUrl(ui)).toMatch(/^oriel:\/\/settings\//);
      await expect(ui.getByRole('button', { name: 'Clear browsing data' })).toBeVisible();

      const clearOnce = async (): Promise<void> => {
        await pressIn(
          agent,
          windowId,
          refIn(await windowOutline(agent, windowId), 'button', 'Clear browsing data'),
        );
        await expect(ui.getByRole('dialog', { name: 'Clear browsing data' })).toBeVisible();
        await pressIn(
          agent,
          windowId,
          refIn(await windowOutline(agent, windowId), 'button', 'Clear data'),
        );
      };

      await answerQuestions(app, [
        { message: 'controls this window', answer: { button: 'later' } },
      ]);
      await clearOnce();
      await expect
        .poll(async () => (await questionsAsked(app)).filter((q) => q.answer === null))
        .toHaveLength(1);
      const [asked] = (await questionsAsked(app)).filter((q) => q.answer === null);
      expect(asked).toMatchObject({
        message: 'Claude controls this window. Clear browsing data?',
        detail: 'An extension may have pressed this. It happens only if you say so.',
        buttons: ['Clear', 'Cancel'],
        defaultId: 1,
        cancelId: 1,
        parent: true,
      });

      // While the box is open, a press in that window answers `asking` and changes nothing.
      const pressed = await agent.call('computer', { action: 'key', windowId, text: 'Tab' });
      expect(codeOf(pressed), textOf(pressed)).toBe('asking');

      await answerHeld(app, 'Cancel');
      await expect.poll(visits).toBeGreaterThan(0);

      await clearOnce();
      await expect
        .poll(async () => (await questionsAsked(app)).filter((q) => q.answer === null))
        .toHaveLength(1);
      await answerHeld(app, 'Clear');
      await expect.poll(visits).toBe(0);
      agent.close();
    } finally {
      await app.close();
    }
  });

  test('what leaves the browser is refused in a seeded run', async ({ profile }) => {
    const app = await launchSeeded(profile);
    try {
      const ui = await uiOf(app);
      const agent = await connect(profile);
      okText(await agent.call('tabs_create_mcp', { url: HELLO }));
      await pageByUrl(app, HELLO);
      const windowId = windowIdIn(await agent.call('oriel_windows', {}));
      // A print is counted in place of the system's print dialog.
      await app.evaluate(({ webContents }) => {
        const scope = globalThis as unknown as { t3Printed: number };
        scope.t3Printed = 0;
        for (const each of webContents.getAllWebContents()) {
          (each as unknown as { print: () => void }).print = () => {
            scope.t3Printed += 1;
          };
        }
      });
      for (const command of ['page.print', 'view.fullscreen']) {
        const answer = await agent.call('oriel_run_command', { windowId, command });
        expect(codeOf(answer), `${command}: ${textOf(answer)}`).toBe('not-allowed');
      }
      expect(
        await app.evaluate(() => (globalThis as unknown as { t3Printed: number }).t3Printed),
      ).toBe(0);
      expect((await slice(ui, 'window')).fullscreen).toBe(false);
      expect(
        await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.isFullScreen()),
      ).toBe(false);
      agent.close();
    } finally {
      await app.close();
    }
  });
});
