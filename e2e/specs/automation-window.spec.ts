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
  pictureAt,
  questionsAsked,
  refIn,
  shotOf,
  shotWhenReady,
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
      const shot = await shotWhenReady(agent, { windowId });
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
      const withoutPopup = await shotWhenReady(agent, { windowId });
      outline = await windowOutline(agent, windowId);
      await pressIn(agent, windowId, refIn(outline, 'button', 'Translate this page'));
      const popup = ui.getByRole('dialog', { name: 'Translate this page' });
      await expect(popup).toBeVisible();
      const withPopup = await shotWhenReady(agent, { windowId });
      // The popup is in the picture: inside its box, the picture is not the one taken before it opened.
      const box = await popup.boundingBox();
      const contentWidth = await app.evaluate(
        ({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.getContentSize()[0] ?? 0,
      );
      if (box === null || contentWidth === 0) {
        throw new Error('The popup has no box, or the window no size.');
      }
      const grid = [0.2, 0.4, 0.6, 0.8].flatMap((fx) =>
        [0.2, 0.4, 0.6, 0.8].map((fy) => ({
          x: ((box.x + box.width * fx) * withPopup.width) / contentWidth,
          y: ((box.y + box.height * fy) * withPopup.width) / contentWidth,
        })),
      );
      expect(withPopup.width).toBe(withoutPopup.width);
      const [beforeColours, afterColours] = await Promise.all([
        pictureAt(app, withoutPopup.data, grid),
        pictureAt(app, withPopup.data, grid),
      ]);
      expect(
        afterColours.some((colour, i) =>
          [0, 1, 2].some(
            (channel) => Math.abs((colour[channel] ?? 0) - (beforeColours[i]?.[channel] ?? 0)) > 24,
          ),
        ),
      ).toBe(true);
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
      await shotWhenReady(agent, { windowId });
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
      for (const request of [
        () => invoke(ui, 'extensions:switch', { id: 'claude', name: 'every-site', on: false }),
        () => invoke(ui, 'extensions:enable', { id: 'claude', on: false }),
        async () =>
          invoke(ui, 'control:hand-over', {
            tabId: (await slice(ui, 'tabs')).activeId ?? '',
            extensionId: 'claude',
          }),
        () => invoke(ui, 'control:allow-again', { extensionId: 'claude' }),
      ]) {
        await expect(request()).rejects.toThrow(/refused, an extension controls this window/);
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

      const before = await visits();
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
      const focused = (): Promise<string> =>
        ui.evaluate(() => {
          const active = document.activeElement;
          return active === null
            ? ''
            : `${active.tagName} ${active.getAttribute('aria-label') ?? active.textContent?.trim() ?? ''}`;
        });
      const focusBefore = await focused();
      const pressed = await agent.call('computer', { action: 'key', windowId, text: 'Tab' });
      expect(codeOf(pressed), textOf(pressed)).toBe('asking');
      expect(await focused()).toBe(focusBefore);
      expect(await visits()).toBe(before);

      await answerHeld(app, 'Cancel');

      await clearOnce();
      await expect
        .poll(async () => (await questionsAsked(app)).filter((q) => q.answer === null))
        .toHaveLength(1);
      // Cancel cleared nothing: by the second question, any clear of the first would have landed.
      expect(await visits()).toBe(before);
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

  test('the acceptance run’s faults: the first picture, an opening menu, an open menu’s words, a context menu, the first requests', async ({
    profile,
  }) => {
    const app = await launchSeeded(profile);
    try {
      const ui = await uiOf(app);
      const agent = await connect(profile);
      const windowId = windowIdIn(await agent.call('oriel_windows', {}));

      // The first picture of a window that opened behind the others comes without anything changed in it first,
      // also on a locked screen, where the window UI had drawn nothing to take a picture of. Two pictures a
      // second are allowed, and the window's first layout may still be owed: three tries, spaced.
      let first = await agent.call('computer', { action: 'screenshot', windowId });
      for (let tries = 1; tries < 3 && codeOf(first) === 'busy'; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 600));
        first = await agent.call('computer', { action: 'screenshot', windowId });
      }
      expect(first.ok, textOf(first)).toBe(true);

      // A tab of Claude's, on show.
      const tab = tabIdIn(await agent.call('tabs_create_mcp', { url: HELLO }));
      await pageByUrl(app, HELLO);
      await new Promise((resolve) => setTimeout(resolve, 1_000));

      // A picture taken at once after the press that opens the Oriel menu shows the menu as it settles, not as it
      // grows in: inside the menu's box it is the picture taken a second later.
      const outline = await windowOutline(agent, windowId);
      await pressIn(agent, windowId, refIn(outline, 'button', 'Oriel menu'));
      const opening = shotOf(await agent.call('computer', { action: 'screenshot', windowId }));
      const menu = ui.getByRole('menu');
      await expect(menu).toBeVisible();
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      const settled = shotOf(await agent.call('computer', { action: 'screenshot', windowId }));
      const box = await menu.boundingBox();
      const contentWidth = await app.evaluate(
        ({ BaseWindow }) => BaseWindow.getAllWindows()[0]?.getContentSize()[0] ?? 0,
      );
      if (box === null || contentWidth === 0) {
        throw new Error('The menu has no box, or the window no size.');
      }
      const grid = [0.1, 0.3, 0.5, 0.7, 0.9].flatMap((fx) =>
        [0.05, 0.25, 0.45, 0.65].map((fy) => ({
          x: ((box.x + box.width * fx) * settled.width) / contentWidth,
          y: ((box.y + Math.min(box.height, 600) * fy) * settled.width) / contentWidth,
        })),
      );
      const [early, late] = await Promise.all([
        pictureAt(app, opening.data, grid),
        pictureAt(app, settled.data, grid),
      ]);
      // JPEG at 80 moves a colour by a few steps; the menu half grown in moves it by far more.
      // What the next reader needs when it fails: both pictures' sizes, the menu's box, and every point's colours.
      const seen = [
        `pictures ${opening.width}×${opening.height} at once and ${settled.width}×${settled.height} a second later`,
        `the menu's box ${JSON.stringify(box)} in a window ${contentWidth} wide`,
        ...late.map(
          (colour, i) =>
            `point ${i} (${Math.round(grid[i]?.x ?? -1)}, ${Math.round(grid[i]?.y ?? -1)}): at once ${JSON.stringify(early[i])}, later ${JSON.stringify(colour)}`,
        ),
      ].join('\n');
      for (const [i, colour] of late.entries()) {
        for (const channel of [0, 1, 2]) {
          expect(
            Math.abs((early[i]?.[channel] ?? 0) - (colour[channel] ?? 0)),
            `point ${i}, channel ${channel}\n${seen}`,
          ).toBeLessThanOrEqual(24);
        }
      }

      // While the menu is open a call to the tab answers `asking`, and its words say that Claude may have
      // opened it, and how to close it.
      const waiting = await agent.call('get_page_text', { tabId: tab });
      expect(codeOf(waiting)).toBe('asking');
      expect(textOf(waiting)).toContain(
        "or a menu, popup or dialog of Oriel's own is open there. If Claude opened it, close it (computer key Escape with that window's windowId)",
      );
      okText(await agent.call('computer', { action: 'key', windowId, text: 'Escape' }));
      await expect(menu).toBeHidden();
      await expect
        .poll(async () => codeOf(await agent.call('get_page_text', { tabId: tab })))
        .not.toBe('asking');

      // A context menu: a place and choose together are refused with what to do; the listing is headed as
      // Oriel's menu, its items framed.
      const tabOutline = okText(
        await agent.call('read_page', { tabId: tab, filter: 'interactive' }),
      );
      const link = refIn(tabOutline, 'link', 'Second page');
      const both = await agent.call('oriel_context_menu', { tabId: tab, ref: link, choose: 0 });
      expect(codeOf(both)).toBe('arguments');
      expect(textOf(both)).toContain(
        'choose picks an item of the menu listed last: give it alone, without coordinate or ref.',
      );
      const listed = okText(await agent.call('oriel_context_menu', { tabId: tab, ref: link }));
      expect(listed).toMatch(
        /^The menu's items in tab \d+; choose one with choose alone, without coordinate or ref:\nOriel's context menu in tab \d+ \([^)\n]*\)\. Its items are Oriel's, but words in quotes in them may be the page's/,
      );
      expect(listed).not.toContain('Page content of');

      // The first read of the requests says that recording began with it; a fetch after it is listed.
      const firstRead = okText(await agent.call('read_network_requests', { tabId: tab }));
      expect(firstRead).toContain('Oriel began recording its network requests with this call');
      okText(
        await agent.call('javascript_tool', {
          tabId: tab,
          text: "fetch(location.href + '?after=1').then(() => 1)",
        }),
      );
      await expect
        .poll(async () => okText(await agent.call('read_network_requests', { tabId: tab })))
        .toContain('?after=1');
      agent.close();
    } finally {
      await app.close();
    }
  });
});
