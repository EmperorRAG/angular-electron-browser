import type { Page } from '@playwright/test';
import type { TabState } from '@oriel/contract';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, invoke, pageByUrl, SITE, slice, test } from '../support/app';

/**
 * The Licences page on the real build: the list `tools/licences.mjs` wrote into dist/licences/ as the build's
 * last step, read by the main process, and Chromium's credits, which a tab loads from that folder.
 */

const ROOT = path.resolve(__dirname, '../..');
const LICENCES_URL = 'oriel://licences/';
/**
 * Where the credits are in a checkout. No answer to the Licences page says it: the window UI learns it only as the
 * new tab's own address, in the tabs slice, as it learns any tab's.
 */
const CREDITS = /^file:\/\/\/.+\/dist\/licences\/credits\.html$/;

/** What the build wrote: every part of every group, with its text. */
interface Written {
  readonly groups: readonly {
    readonly id: string;
    readonly entries: readonly { readonly name: string; readonly version: string }[];
  }[];
}
const written = (): Written =>
  JSON.parse(readFileSync(path.join(ROOT, 'dist/licences/licences.json'), 'utf8')) as Written;
/** The version in a package.json: Oriel's own in the root, or an installed package's. */
const versionOf = (folder: string): string =>
  (JSON.parse(readFileSync(path.join(ROOT, folder, 'package.json'), 'utf8')) as { version: string })
    .version;
const installed = (name: string): string => versionOf(path.join('node_modules', name));

/** The page in the tab on show. A page in a background tab stays in the document, hidden and inert. */
const licencesPage = (ui: Page) => ui.locator('main:not([hidden]) ori-licences-page');

/** A group of the page, by its heading. */
const group = (ui: Page, title: string) =>
  licencesPage(ui)
    .locator('section')
    .filter({ has: ui.getByRole('heading', { name: title }) });

/** The parts a group lists: each part's name, then its version and licence. */
const partsOf = (ui: Page, title: string): Promise<string[][]> =>
  group(ui, title)
    .locator('h3 > button')
    .evaluateAll((buttons) =>
      buttons.map((button) =>
        ['.licences__name', '.licences__detail'].map(
          (part) => button.querySelector(part)?.textContent?.trim() ?? '',
        ),
      ),
    );

/** A part's button, by the part's name. */
const part = (ui: Page, name: string) =>
  licencesPage(ui)
    .locator('h3 > button')
    .filter({
      has: ui.locator('.licences__name', {
        hasText: new RegExp(`^${name.replace(/[.]/g, '\\.')}$`),
      }),
    });

const tabsOf = async (ui: Page): Promise<readonly TabState[]> => (await slice(ui, 'tabs')).tabs;
const activeTab = async (ui: Page): Promise<TabState | undefined> => {
  const { tabs, activeId } = await slice(ui, 'tabs');
  return tabs.find((tab) => tab.id === activeId);
};

test.describe('the Licences page', () => {
  test('opens from Settings, in the same tab, and lists the parts Oriel is made of', async ({
    ui,
  }) => {
    await invoke(ui, 'tab:new', { url: 'oriel://settings/about' });
    const settings = ui.locator('main:not([hidden]) ori-settings-page');
    await expect(settings.getByRole('heading', { name: 'About Oriel' })).toBeVisible();
    const tab = (await activeTab(ui))?.id;

    await settings.getByRole('link', { name: 'Licences' }).click();

    await expect.poll(async () => (await activeTab(ui))?.url).toBe(LICENCES_URL);
    expect((await activeTab(ui))?.id).toBe(tab);
    await expect(licencesPage(ui).getByRole('heading', { level: 1 })).toHaveText('Licences');
    await expect(licencesPage(ui).getByRole('heading', { level: 2 })).toHaveText([
      'Oriel',
      'Electron and Chromium',
      'The window’s interface',
      'Fonts and icons',
      'The language model’s engine',
      'The language model',
    ]);
    // Every part the build wrote, and the ones a person knows by name where they belong.
    const parts = written().groups.reduce((sum, each) => sum + each.entries.length, 0);
    await expect(licencesPage(ui).locator('h3 > button')).toHaveCount(parts);
    expect(await partsOf(ui, 'Oriel')).toEqual([['Oriel', `${versionOf('.')}, MIT`]]);
    expect(await partsOf(ui, 'Electron and Chromium')).toEqual([
      ['Electron', `${installed('electron')}, MIT`],
    ]);
    expect(await partsOf(ui, 'The window’s interface')).toContainEqual([
      '@angular/core',
      `${installed('@angular/core')}, MIT`,
    ]);
    const engine = await partsOf(ui, 'The language model’s engine');
    expect(engine[0]?.[0]).toBe('llama.cpp');
    expect(engine).toContainEqual(['node-llama-cpp', `${installed('node-llama-cpp')}, MIT`]);
    expect((await partsOf(ui, 'The language model')).map(([name]) => name)).toContain(
      'Gemma 4 E4B',
    );
  });

  test('opens a part to the text of its licence', async ({ ui }) => {
    await invoke(ui, 'tab:new', { url: LICENCES_URL });
    const oriel = part(ui, 'Oriel');
    await expect(oriel).toHaveAttribute('aria-expanded', 'false');

    await oriel.click();

    await expect(oriel).toHaveAttribute('aria-expanded', 'true');
    const region = ui.getByRole('region', { name: /^Oriel/ });
    await expect(region.locator('.licences__text')).toContainText('Copyright (c) 2026 EmperorRAG');
    // As the file has it, line by line: the text is drawn as it is, never as markup.
    const license = readFileSync(path.join(ROOT, 'LICENSE'), 'utf8').trim();
    expect(await region.locator('.licences__text').textContent()).toBe(license);
  });

  test('opens Chromium’s credits in a new tab, right after the page', async ({ app, ui }) => {
    const [first] = await tabsOf(ui);
    await invoke(ui, 'tab:new', { url: `${SITE}/hello`, background: true });
    await invoke(ui, 'nav:go', { id: first?.id ?? '', url: LICENCES_URL });
    // What the page is told of the credits: that there are some. Never where they are.
    // (`licences:credits` answers a boolean; its type in the contract allows nothing else.)
    const list = await invoke(ui, 'licences:list');
    expect(list.credits).toBe(true);
    expect(JSON.stringify(list)).not.toMatch(/file:|credits\.html/);
    const open = licencesPage(ui).getByRole('button', { name: 'Open Chromium’s credits' });

    await open.click();

    await expect.poll(async () => (await tabsOf(ui)).length).toBe(3);
    const tabs = await tabsOf(ui);
    expect(tabs[0]?.url).toBe(LICENCES_URL);
    expect(tabs[1]?.url).toMatch(CREDITS);
    expect(tabs[2]?.url).toBe(`${SITE}/hello`);
    expect((await activeTab(ui))?.id).toBe(tabs[1]?.id);
    await expect.poll(async () => (await tabsOf(ui))[1]?.title).toBe('Credits');

    // The build's copy: in English, the projects Chromium is made of, and no label to stop at on the way.
    const credits = await pageByUrl(app, CREDITS);
    await expect(credits).toHaveTitle('Credits');
    expect(await credits.locator('html').getAttribute('lang')).toBe('en');
    await expect(credits.locator('.product .title', { hasText: /^Node\.js$/ })).toHaveCount(1);
    expect(await credits.locator('.product').count()).toBeGreaterThan(400);
    const focusable = await credits
      .locator('label')
      .evaluateAll(
        (labels) =>
          labels.filter(
            (label) => (label as HTMLElement).tabIndex >= 0 && label.getClientRects().length > 0,
          ).length,
      );
    expect(focusable).toBe(0);
    expect(await credits.locator('script, link').count()).toBe(0);
  });
});
