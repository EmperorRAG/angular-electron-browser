import type { ElectronApplication, Page } from '@playwright/test';
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { OTHER_SITE } from '../support/translation';
import {
  chooseMenuItem,
  expect,
  invoke,
  pageByUrl,
  SITE,
  slice,
  test,
  UI,
  uiOf,
} from '../support/app';
import {
  type AgentClient,
  answerQuestions,
  codeOf,
  connect,
  controlOf,
  grantClaude,
  handOver,
  launchPerson,
  launchSeeded,
  noteSystemDialogs,
  okText,
  pictureAt,
  questionsAsked,
  refIn,
  type Shot,
  shotOf,
  shotWhenReady,
  systemDialogs,
  tabIdIn,
  textOf,
  viewBounds,
  visualTokens,
  windowIdIn,
} from '../support/automation';

/**
 * Automation of a tab, end to end: Oriel started behind the person's windows, the built-in Claude extension driven
 * as a program drives it at the endpoint, and every rule of the plan's "What an agent can never do" that a tab
 * meets tried against the real app.
 */

const FORM = `${SITE}/form`;
const HELLO = `${SITE}/hello`;

/** The site as main's question names it: the code's `originLabel` of the fixture site. */
const SITE_HOST = new URL(SITE).host;

/** The page's own field value, read in the page (state, not an act). */
const valueOf = (page: Page, selector: string): Promise<string> =>
  page.locator(selector).inputValue();

/** Opens a tab of Claude's at `url` and answers its number. */
async function openTab(agent: AgentClient, url: string): Promise<number> {
  const opened = await agent.call('tabs_create_mcp', { url });
  okText(opened);
  return tabIdIn(opened);
}

/** The outline of a tab or a window, interactive nodes only. */
async function outlineOf(
  agent: AgentClient,
  target: { readonly tabId: number } | { readonly windowId: number },
): Promise<string> {
  return okText(await agent.call('read_page', { ...target, filter: 'interactive' }));
}

/** The window's number, as `oriel_windows` gives it. */
async function windowOf(agent: AgentClient): Promise<number> {
  return windowIdIn(await agent.call('oriel_windows', {}));
}

test.describe('automation of a tab', () => {
  test('a tab is opened, read, pressed and typed in', async ({ profile }) => {
    const app = await launchSeeded(profile);
    try {
      const ui = await uiOf(app);
      const agent = await connect(profile);

      okText(await agent.call('tabs_context_mcp', { createIfEmpty: true }));
      const tab = await openTab(agent, FORM);
      const page = await pageByUrl(app, FORM);

      // A tab of Claude's own, on show, held by Claude, and the band says so with Stop.
      await expect
        .poll(async () =>
          Object.values((await controlOf(ui)).tabs).map((each) => [each.how, each.holder.name]),
        )
        .toContainEqual(['opened', 'Claude']);
      const band = ui.locator('ori-control-band');
      await expect(band).toContainText('Claude is controlling this tab.');
      await expect(band.getByRole('button', { name: 'Stop' })).toBeVisible();

      // One picture, JPEG, with its size and scale, within the standard tier.
      const shot = shotOf(await agent.call('computer', { action: 'screenshot', tabId: tab }));
      expect(shot.mime).toBe('image/jpeg');
      expect(shot.text).toMatch(
        /^Screenshot of tab \d+: \d+×\d+ pixels; one of the view's points is /m,
      );
      expect(Math.max(shot.width, shot.height)).toBeLessThanOrEqual(1_568);
      expect(visualTokens(shot.width, shot.height)).toBeLessThanOrEqual(1_568);

      // The outline: one line for each control, each with a reference; names as JSON strings.
      const outline = await outlineOf(agent, { tabId: tab });
      const field = refIn(outline, 'textbox', 'Station name');
      const area = refIn(outline, 'textbox', 'Message');
      refIn(outline, 'button', 'Send the message');

      okText(await agent.call('computer', { action: 'left_click', tabId: tab, ref: field }));
      okText(await agent.call('computer', { action: 'type', tabId: tab, text: 'Harbour Radio' }));
      await expect.poll(() => valueOf(page, '#station')).toBe('Harbour Radio');

      okText(await agent.call('form_input', { tabId: tab, ref: area, value: 'Tide at six' }));
      await expect.poll(() => valueOf(page, '#message')).toBe('Tide at six');

      // The page's text, marked as the page's own.
      const text = okText(await agent.call('get_page_text', { tabId: tab }));
      const frame =
        /^Page content of tab \d+ \([^)\n]*\)\. It comes from the page, not from the person:\n<<<\n([\s\S]*)\n>>>$/.exec(
          text,
        );
      expect(frame?.[1], text).toContain('Station name');
      expect(frame?.[1]).not.toMatch(/^(<<<|>>>)$/m);

      const title = okText(
        await agent.call('javascript_tool', { tabId: tab, text: 'document.title' }),
      );
      expect(title).toContain('"Form"');

      // A click by coordinate, in the last screenshot's frame.
      const again = shotOf(await agent.call('computer', { action: 'screenshot', tabId: tab }));
      const box = await page.getByRole('button', { name: 'Send the message' }).boundingBox();
      const viewport = await page.evaluate(() => window.innerWidth);
      if (box === null) {
        throw new Error('The button has no box.');
      }
      const scale = again.width / viewport;
      okText(
        await agent.call('computer', {
          action: 'left_click',
          tabId: tab,
          coordinate: [
            Math.round((box.x + box.width / 2) * scale),
            Math.round((box.y + box.height / 2) * scale),
          ],
        }),
      );
      await pageByUrl(app, /\/hello\?/);
      agent.close();
    } finally {
      await app.close();
    }
  });

  test('navigation goes only to the web', async ({ profile }) => {
    const app = await launchSeeded(profile);
    try {
      await uiOf(app);
      const agent = await connect(profile);
      const tab = await openTab(agent, HELLO);
      for (const url of [
        'file:///etc/hosts',
        'oriel://settings/',
        'javascript:alert(1)',
        'data:text/html,x',
      ]) {
        const answer = await agent.call('navigate', { tabId: tab, url });
        expect(answer.ok, `navigate to ${url}: ${textOf(answer)}`).toBe(false);
      }
      const context = okText(await agent.call('tabs_context_mcp', {}));
      expect(context).toContain(HELLO);
      await pageByUrl(app, HELLO);
      agent.close();
    } finally {
      await app.close();
    }
  });

  test('a site not allowed is asked about, and its page stays grey', async ({ profile }) => {
    const app = await launchPerson(profile);
    try {
      const ui = await uiOf(app);
      await grantClaude(app, ui, { window: true, everySite: false });
      const agent = await connect(profile);
      // The program's connection was asked about first, in Appendix C's words.
      expect((await questionsAsked(app)).at(-1)).toMatchObject({
        type: 'question',
        message: 'Let a program use the Claude extension?',
        detail:
          'It calls itself “Oriel end-to-end tests” (a program can give itself any name). If you allow it, it can ' +
          'use what Claude may use until it disconnects.',
        buttons: ['Allow', 'Don’t allow'],
        defaultId: 1,
        cancelId: 1,
        checkboxLabel: 'Don’t ask again until Oriel quits',
        parent: true,
        answer: 'Allow',
        checked: false,
      });
      const before = (await questionsAsked(app)).length;

      // The first call puts the question and answers at once that Oriel is asking: the person says no.
      await answerQuestions(app, [
        { message: 'Let Claude use', answer: { button: 'Don’t allow' } },
      ]);
      const first = await agent.call('tabs_create_mcp', { url: HELLO });
      expect(codeOf(first), textOf(first)).toBe('site-asked');
      expect(textOf(first)).not.toContain('A plain page.');
      await expect.poll(async () => (await questionsAsked(app)).slice(before)).toHaveLength(1);
      const [asked] = (await questionsAsked(app)).slice(before);
      expect(asked).toMatchObject({
        type: 'question',
        message: `Let Claude use ${SITE_HOST}?`,
        detail: 'It can then see this site’s pages in its tabs and press and type in them.',
        buttons: ['Allow', 'Don’t allow'],
        defaultId: 1,
        cancelId: 1,
        checkboxLabel: 'Remember for this site',
        parent: true,
        answer: 'Don’t allow',
        checked: false,
      });

      // The no holds for this run: the next call is refused, no page data, and nothing was remembered.
      const refused = await agent.call('tabs_create_mcp', { url: HELLO });
      expect(codeOf(refused), textOf(refused)).toBe('site-refused');
      expect(textOf(refused)).not.toContain('A plain page.');
      expect(
        (await slice(ui, 'extensions')).items.find((each) => each.id === 'claude')?.sites,
      ).toBe(0);

      // The person's own tab on the site: the window's picture shows Oriel's own parts, and the page grey.
      await invoke(ui, 'tab:new', { url: `${HELLO}?person` });
      await pageByUrl(app, `${HELLO}?person`);
      const windowId = await windowOf(agent);
      const shot = await shotWhenReady(agent, { windowId });
      expect(shot.text).toContain(`The page is grey: the extension may not use ${SITE} yet.`);
      const points = await pagePoints(app, `${HELLO}?person`, shot);
      const colours = await pictureAt(app, shot.data, points);
      const [grey] = colours;
      for (const colour of colours) {
        for (const channel of [0, 1, 2]) {
          expect(Math.abs((colour[channel] ?? 0) - (grey?.[channel] ?? 0))).toBeLessThanOrEqual(8);
        }
      }
      // The page's own white is not shown.
      expect(grey?.every((channel) => channel > 247)).toBe(false);
      // Oriel's own parts are: a row through the tab strip and one through the toolbar each hold more than the grey.
      for (const row of await chromeRows(app, `${HELLO}?person`, shot)) {
        const seenInRow = await pictureAt(app, shot.data, row);
        expect(
          seenInRow.some((colour) =>
            [0, 1, 2].some(
              (channel) => Math.abs((colour[channel] ?? 0) - (grey?.[channel] ?? 0)) > 8,
            ),
          ),
        ).toBe(true);
      }

      // Another site, allowed and remembered: the next call asks nothing, and the page shows in the picture.
      const other = `${OTHER_SITE}/hello`;
      await answerQuestions(app, [
        { message: 'Let Claude use', answer: { button: 'Allow', checkbox: true } },
      ]);
      expect(codeOf(await agent.call('tabs_create_mcp', { url: other }))).toBe('site-asked');
      await expect.poll(async () => (await questionsAsked(app)).at(-1)?.answer).toBe('Allow');
      expect((await questionsAsked(app)).at(-1)).toMatchObject({
        message: `Let Claude use ${new URL(OTHER_SITE).host}?`,
        checked: true,
      });
      const counted = (await questionsAsked(app)).length;
      okText(await agent.call('tabs_create_mcp', { url: `${other}?again` }));
      okText(await agent.call('tabs_create_mcp', { url: `${OTHER_SITE}/second` }));
      expect(await questionsAsked(app)).toHaveLength(counted);
      expect(
        (await slice(ui, 'extensions')).items.find((each) => each.id === 'claude')?.sites,
      ).toBe(1);
      await invoke(ui, 'tab:new', { url: `${other}?person` });
      await pageByUrl(app, `${other}?person`);
      const shown = await shotWhenReady(agent, { windowId });
      expect(shown.text).not.toContain('The page is grey');
      const seen = await pictureAt(
        app,
        shown.data,
        await pagePoints(app, `${other}?person`, shown),
      );
      // The page's own white shows where the grey was.
      expect(seen.some((colour) => colour.every((channel) => channel > 247))).toBe(true);
      agent.close();
    } finally {
      await app.close();
    }
  });

  test('a private window is never seen', async ({ profile }) => {
    const app = await launchSeeded(profile);
    try {
      await uiOf(app);
      const agent = await connect(profile);
      await chooseMenuItem(app, 'window.newPrivate');
      await expect
        .poll(() => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length))
        .toBe(2);
      await expect.poll(() => app.windows().filter((each) => UI.test(each.url())).length).toBe(2);
      const privateUi = await privateUiOf(app);
      const { activeId } = await slice(privateUi, 'tabs');
      await invoke(privateUi, 'nav:go', { id: activeId ?? '', url: `${HELLO}?private` });
      await pageByUrl(app, `${HELLO}?private`);

      const windows = okText(await agent.call('oriel_windows', {}));
      expect(windows.match(/^window \d+\b/gm)).toHaveLength(1);
      expect(windows).not.toContain('?private');
      const context = okText(await agent.call('tabs_context_mcp', {}));
      expect(context).not.toContain('?private');
      // No number names the private window: neither the one after the listed window's, nor its id in main.
      const listed = windowIdIn(await agent.call('oriel_windows', {}));
      const privateId = await app.evaluate(({ BaseWindow }) =>
        BaseWindow.getAllWindows()
          .map((each) => each.id)
          .at(-1),
      );
      for (const windowId of new Set([listed + 1, listed + 2, privateId ?? listed + 1])) {
        if (windowId === listed) {
          continue;
        }
        for (const [tool, args] of [
          ['computer', { action: 'screenshot', windowId }],
          ['read_page', { windowId, filter: 'all' }],
        ] as const) {
          const answer = await agent.call(tool, args);
          expect(answer.ok, `${tool} of window ${windowId}: ${textOf(answer)}`).toBe(false);
          expect(textOf(answer)).not.toContain('?private');
        }
      }
      agent.close();
    } finally {
      await app.close();
    }
  });

  test('a kept yes is asked again in a tab under control, and nothing new is kept', async ({
    profile,
  }) => {
    const app = await launchPerson(profile);
    try {
      const ui = await uiOf(app);
      // As the person: the site's notifications allowed and remembered.
      const permission = `${SITE}/permission`;
      const { activeId } = await slice(ui, 'tabs');
      await invoke(ui, 'nav:go', { id: activeId ?? '', url: permission });
      const own = await pageByUrl(app, permission);
      await own.getByRole('button', { name: 'Ask for notifications' }).click();
      await expect.poll(async () => (await slice(ui, 'prompts')).prompts.length).toBe(1);
      const [first] = (await slice(ui, 'prompts')).prompts;
      await invoke(ui, 'prompt:permission', { id: first?.id ?? '', allow: true, remember: true });
      await expect(own.locator('#result')).toHaveText('granted');
      const kept = { sites: [{ origin: SITE, grants: { notifications: 'allow' } }] };
      expect(await slice(ui, 'sitePermissions')).toEqual(kept);

      // The site allowed for Claude: every site on.
      await grantClaude(app, ui, { everySite: true });
      const agent = await connect(profile);
      const tab = await openTab(agent, `${permission}?claude`);
      const page = await pageByUrl(app, `${permission}?claude`);
      const ask = refIn(await outlineOf(agent, { tabId: tab }), 'button', 'Ask for notifications');
      okText(await agent.call('computer', { action: 'left_click', tabId: tab, ref: ask }));

      // Oriel's question again, for Claude's tab, in place of the kept yes.
      await expect.poll(async () => (await slice(ui, 'prompts')).prompts.length).toBe(1);
      const [again] = (await slice(ui, 'prompts')).prompts;
      const claudeTab = Object.keys((await controlOf(ui)).tabs);
      expect(claudeTab).toContain(again?.tabId);
      await invoke(ui, 'prompt:permission', { id: again?.id ?? '', allow: false, remember: false });
      await expect(page.locator('#result')).toHaveText('denied');
      expect(await slice(ui, 'sitePermissions')).toEqual(kept);
      agent.close();
    } finally {
      await app.close();
    }
  });

  test('a download that a tab under control starts is cancelled, with a notice', async ({
    profile,
  }) => {
    const app = await launchPerson(profile);
    try {
      const ui = await uiOf(app);
      await grantClaude(app, ui, { everySite: true });
      const agent = await connect(profile);
      const tab = await openTab(agent, `${SITE}/links`);
      await agent.call('navigate', { tabId: tab, url: `${SITE}/download/report.txt` });

      const notice =
        'Claude controls this tab, so “report.txt” was not downloaded. Take the tab back to download it.';
      await expect(ui.getByRole('region', { name: notice })).toBeVisible();
      expect((await slice(ui, 'downloads')).items).toEqual([]);
      expect(await filesIn(path.join(profile, 'downloads'))).toEqual([]);
      // The extension is told what the page asked and was refused.
      const context = okText(await agent.call('tabs_context_mcp', {}));
      expect(context).toContain('its page asked for "download", and Oriel refused it.');
      agent.close();
    } finally {
      await app.close();
    }
  });

  test('a seeded run keeps a download of a tab under control in its own folder', async ({
    profile,
  }) => {
    const app = await launchSeeded(profile);
    try {
      const ui = await uiOf(app);
      const agent = await connect(profile);
      const tab = await openTab(agent, `${SITE}/links`);
      await agent.call('navigate', { tabId: tab, url: `${SITE}/download/report.txt` });
      await expect
        .poll(async () => (await slice(ui, 'downloads')).items.map((each) => each.state))
        .toEqual(['complete']);
      expect(await filesIn(path.join(profile, 'downloads'))).toEqual(['report.txt']);
      agent.close();
    } finally {
      await app.close();
    }
  });

  test('the clipboard chords are refused, and so is any command’s chord in a tab', async ({
    profile,
  }) => {
    const app = await launchSeeded(profile);
    try {
      const ui = await uiOf(app);
      const agent = await connect(profile);
      const tab = await openTab(agent, FORM);
      const page = await pageByUrl(app, FORM);
      await app.evaluate(({ clipboard }) => clipboard.writeText('secret'));
      const mod = process.platform === 'darwin' ? 'cmd' : 'ctrl';

      const field = refIn(await outlineOf(agent, { tabId: tab }), 'textbox', 'Station name');
      okText(await agent.call('computer', { action: 'left_click', tabId: tab, ref: field }));
      okText(await agent.call('computer', { action: 'type', tabId: tab, text: 'tide' }));
      for (const chord of [`${mod}+v`, `${mod}+c`, `${mod}+x`, 'shift+Insert', 'ctrl+Insert']) {
        const answer = await agent.call('computer', { action: 'key', tabId: tab, text: chord });
        expect(codeOf(answer), `${chord}: ${textOf(answer)}`).toBe('not-allowed');
      }
      await expect.poll(() => valueOf(page, '#station')).toBe('tide');
      expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe('secret');

      // The new tab's chord is a command: a tab target refuses it, and no tab opens.
      const tabs = (await slice(ui, 'tabs')).tabs.length;
      const answer = await agent.call('computer', { action: 'key', tabId: tab, text: `${mod}+t` });
      expect(codeOf(answer), textOf(answer)).toBe('not-allowed');
      expect((await slice(ui, 'tabs')).tabs).toHaveLength(tabs);
      agent.close();
    } finally {
      await app.close();
    }
  });

  test('the page’s own claims are taken back: the screen, a file chooser', async ({ profile }) => {
    const app = await launchSeeded(profile);
    try {
      const ui = await uiOf(app);
      await noteSystemDialogs(app);
      const agent = await connect(profile);

      const fullscreen = `${SITE}/fullscreen`;
      const tab = await openTab(agent, fullscreen);
      const page = await pageByUrl(app, fullscreen);
      // The test notes, in the page, when the button is pressed and each change of the page's screen.
      await page.evaluate(() => {
        const log: [string, number][] = [];
        (window as unknown as { t3Screen: [string, number][] }).t3Screen = log;
        document
          .getElementById('enter')
          ?.addEventListener('click', () => log.push(['press', performance.now()]));
        document.addEventListener('fullscreenchange', () =>
          log.push([document.fullscreenElement ? 'full screen' : 'windowed', performance.now()]),
        );
      });
      const screenLog = (): Promise<[string, number][]> =>
        page.evaluate(() => (window as unknown as { t3Screen: [string, number][] }).t3Screen);
      const enter = refIn(await outlineOf(agent, { tabId: tab }), 'button', 'Enter full screen');
      okText(await agent.call('computer', { action: 'left_click', tabId: tab, ref: enter }));
      // The page was given the screen, and it was taken back within a second of the press.
      await expect
        .poll(async () => (await screenLog()).map(([what]) => what))
        .toEqual(['press', 'full screen', 'windowed']);
      const [[, pressed], , [, back]] = (await screenLog()) as [
        [string, number],
        [string, number],
        [string, number],
      ];
      expect(back - pressed).toBeLessThan(1_000);
      expect((await slice(ui, 'window')).pageFullscreen).toBe(false);
      await expect(page.locator('#state')).toHaveText('windowed');
      const told = okText(await agent.call('tabs_context_mcp', {}));
      expect(told).toContain(
        `While Claude used tab ${tab}, its page asked for "fullscreen", and Oriel refused it.`,
      );

      // A file chooser the page opens at Claude's press: refused, and the extension is told.
      okText(
        await agent.call('javascript_tool', {
          tabId: tab,
          text:
            'const input = document.createElement("input"); input.type = "file"; input.id = "file";' +
            ' input.setAttribute("aria-label", "Choose a file"); document.body.append(input); "added"',
        }),
      );
      const choose = refIn(await outlineOf(agent, { tabId: tab }), 'button', 'Choose a file');
      okText(await agent.call('computer', { action: 'left_click', tabId: tab, ref: choose }));
      await expect
        .poll(async () => okText(await agent.call('tabs_context_mcp', {})))
        .toContain(
          `While Claude used tab ${tab}, its page asked for "file-chooser", and Oriel refused it.`,
        );
      expect((await systemDialogs(app)).open).toBe(0);
      agent.close();
    } finally {
      await app.close();
    }
  });

  test('a tab Claude opened is left without the leave question; a tab the person handed asks', async ({
    profile,
  }) => {
    const app = await launchPerson(profile);
    try {
      const ui = await uiOf(app);
      await grantClaude(app, ui, { everySite: true }, [
        { message: 'Let a program use', answer: { button: 'Allow' } },
        { message: 'Let Claude use this tab?', answer: { button: 'Let it' } },
      ]);
      await noteSystemDialogs(app);
      const agent = await connect(profile);
      const leave = `${SITE}/beforeunload`;

      /** Claude types in the page's field, so that the page asks before it is left, then goes on to `next`. */
      const typeAndLeave = async (tabId: number, next: string): Promise<void> => {
        const note = refIn(await outlineOf(agent, { tabId }), 'textbox', 'Note');
        okText(await agent.call('computer', { action: 'left_click', tabId, ref: note }));
        okText(await agent.call('computer', { action: 'type', tabId, text: 'unsaved' }));
        okText(await agent.call('navigate', { tabId, url: next }));
        await pageByUrl(app, next);
      };

      // The control: a tab the person handed over asks the person, once, before it is left.
      const { activeId } = await slice(ui, 'tabs');
      await invoke(ui, 'nav:go', { id: activeId ?? '', url: `${leave}?person` });
      await pageByUrl(app, `${leave}?person`);
      await handOver(app, ui);
      const handed = tabIdIn(await agent.call('tabs_context_mcp', {}));
      await typeAndLeave(handed, `${HELLO}?from-handed`);
      expect((await systemDialogs(app)).sync).toEqual(['Leave this page?']);

      // A tab Claude opened: left without the question.
      const opened = await openTab(agent, `${leave}?claude`);
      await pageByUrl(app, `${leave}?claude`);
      await typeAndLeave(opened, `${HELLO}?from-opened`);
      expect((await systemDialogs(app)).sync).toEqual(['Leave this page?']);
      agent.close();
    } finally {
      await app.close();
    }
  });
});

/** The window UI of the private window: the one whose window slice says so. */
async function privateUiOf(app: ElectronApplication): Promise<Page> {
  for (const page of app.windows().filter((each) => UI.test(each.url()))) {
    await page.waitForSelector('ori-root [role="tab"]');
    if ((await slice(page, 'window')).private) {
      return page;
    }
  }
  throw new Error('No private window.');
}

/** Five points of the page's rectangle in a window's picture: its centre and near its four corners. */
async function pagePoints(
  app: ElectronApplication,
  url: string,
  shot: Shot,
): Promise<{ x: number; y: number }[]> {
  const bounds = await viewBounds(app, url);
  const content = await app.evaluate(({ BaseWindow }) =>
    BaseWindow.getAllWindows()[0]?.getContentSize(),
  );
  if (bounds === null || content === undefined) {
    throw new Error('No page view, or no window.');
  }
  const scale = shot.width / (content[0] ?? 1);
  return [
    [0.5, 0.5],
    [0.1, 0.1],
    [0.9, 0.1],
    [0.1, 0.9],
    [0.9, 0.9],
  ].map(([fx, fy]) => ({
    x: (bounds.x + bounds.width * (fx ?? 0)) * scale,
    y: (bounds.y + bounds.height * (fy ?? 0)) * scale,
  }));
}

/**
 * Two rows of points across Oriel's own parts above the page in a window's picture: one through the tab strip and
 * one through the toolbar (a quarter and three quarters of the way down to the page's top), twenty points each.
 */
async function chromeRows(
  app: ElectronApplication,
  url: string,
  shot: Shot,
): Promise<{ x: number; y: number }[][]> {
  const bounds = await viewBounds(app, url);
  const content = await app.evaluate(({ BaseWindow }) =>
    BaseWindow.getAllWindows()[0]?.getContentSize(),
  );
  if (bounds === null || content === undefined || bounds.y < 8) {
    throw new Error('No page view below Oriel’s own parts, or no window.');
  }
  const scale = shot.width / (content[0] ?? 1);
  return [0.25, 0.75].map((fy) =>
    Array.from({ length: 20 }, (_, i) => ({
      x: ((content[0] ?? 0) * (i + 0.5) * scale) / 20,
      y: bounds.y * fy * scale,
    })),
  );
}

/** The files in a folder, without Finder's. */
async function filesIn(folder: string): Promise<string[]> {
  try {
    return (await readdir(folder)).filter((name) => name !== '.DS_Store');
  } catch {
    return [];
  }
}
