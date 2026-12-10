import type { Page } from '@playwright/test';
import type { TabState } from '@oriel/contract';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, invoke, launchApp, pageByUrl, SITE, slice, test } from '../support/app';

/**
 * The Licences page on the real build: the list `tools/licences.mjs` wrote into dist/licences/ as the build's
 * last step, read by the main process, and Chromium's credits, which a tab loads from that folder while they are
 * the document the build pinned.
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

/** A group of the page, by its whole heading: "The language model" is not "The language model’s engine". */
const group = (ui: Page, title: string) =>
  licencesPage(ui)
    .locator('section')
    .filter({ has: ui.getByRole('heading', { name: title, exact: true }) });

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

/** The button of the page that opens Chromium's credits. */
const creditsButton = (ui: Page) =>
  licencesPage(ui).getByRole('button', { name: 'Open Chromium’s credits' });

/** Changes one byte near the end of a file, and nothing of its length. */
function changeOneByte(file: string): void {
  const bytes = readFileSync(file);
  const at = bytes.length - 2;
  bytes[at] = (bytes[at] ?? 0) ^ 1;
  writeFileSync(file, bytes);
}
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
      'Translation',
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
    // The catalogue's models, in its order: the copy that somebody changed is listed under its own name.
    expect(await partsOf(ui, 'The language model')).toEqual([
      ['Gemma 4 E4B', 'Apache-2.0'],
      ['E4B Heretic', 'Apache-2.0'],
      ['Gemma 4 E2B', 'Apache-2.0'],
    ]);
    // The translation engine first. What is not in the package comes last: the language files, then the
    // picture readers, and nothing of the package after them.
    const translation = await partsOf(ui, 'Translation');
    expect(translation[0]).toEqual(['Bergamot', 'v0.6.0, MPL-2.0']);
    const names = translation.map(([name]) => name);
    const files = names.indexOf('Language files');
    expect(translation[files]).toEqual(['Language files', 'MPL-2.0']);
    const readers = names.slice(files + 1);
    expect(readers).toContain('Picture reader for Japanese');
    expect(readers.filter((name) => !name?.startsWith('Picture reader for '))).toEqual([]);
    expect(names.slice(0, files).filter((name) => name?.startsWith('Picture reader for '))).toEqual(
      [],
    );
  });

  test('says of the copy that somebody changed what was changed and by whom, before its licence', async ({
    ui,
  }) => {
    await invoke(ui, 'tab:new', { url: LICENCES_URL });

    await part(ui, 'E4B Heretic').click();

    const region = ui.getByRole('region', { name: /^E4B Heretic/ });
    await expect(region.locator('.licences__text')).toContainText('Apache License');
    const text = (await region.locator('.licences__text').textContent()) ?? '';
    expect(text.startsWith('E4B Heretic is a changed copy of Gemma 4 E4B')).toBe(true);
    expect(text).toContain('Google did not make this copy, and neither did Oriel: igorls made it');
    expect(text).toContain('the tool Heretic took out its refusals');
    expect(text).toContain('Gemma is a trademark of Google LLC.');
    // The notice comes first, and the whole licence after it.
    expect(text.indexOf('TERMS AND CONDITIONS FOR USE')).toBeGreaterThan(text.indexOf('trademark'));
    expect(text).toContain('END OF TERMS AND CONDITIONS');
  });

  test('opens a part to the text of its licence', async ({ ui }) => {
    await invoke(ui, 'tab:new', { url: LICENCES_URL });
    const oriel = part(ui, 'Oriel');
    await expect(oriel).toHaveAttribute('aria-expanded', 'false');

    await oriel.click();

    await expect(oriel).toHaveAttribute('aria-expanded', 'true');
    const region = ui.getByRole('region', { name: /^Oriel/ });
    await expect(region.locator('.licences__text')).toContainText('Copyright (c) 2026 EmperorRAG');
    // As the file has it, line by line: the text is drawn as it is, never as markup. The build writes every
    // text with plain line ends, and a checkout on Windows may end this file's lines the Windows way.
    const license = readFileSync(path.join(ROOT, 'LICENSE'), 'utf8').replace(/\r\n?/g, '\n').trim();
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
    await creditsButton(ui).click();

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

/**
 * The app on licence files of the test's own: a copy of the build's folder inside the profile, named to the app
 * in ORIEL_LICENCES_DIR, which only an unpackaged Oriel takes. `spoiled` changes one byte of the credits in that
 * copy before the app starts.
 */
const copied = test.extend<{ spoiled: boolean; licencesFolder: string }>({
  spoiled: [false, { option: true }],
  licencesFolder: async ({ profile, spoiled }, use) => {
    const folder = path.join(profile, 'licences');
    cpSync(path.join(ROOT, 'dist/licences'), folder, { recursive: true });
    if (spoiled) {
      changeOneByte(path.join(folder, 'credits.html'));
    }
    await use(folder);
  },
  app: async ({ profile, licencesFolder }, use) => {
    const app = await launchApp(profile, { ORIEL_LICENCES_DIR: licencesFolder });
    await use(app);
    await app.close();
  },
});

copied.describe('Chromium’s credits that are not the pinned document', () => {
  copied.describe('from the start', () => {
    copied.use({ spoiled: true });

    copied('are not offered, and no tab is given them', async ({ ui }) => {
      await invoke(ui, 'tab:new', { url: LICENCES_URL });
      await expect(licencesPage(ui).getByRole('heading', { level: 1 })).toHaveText('Licences');

      // The list is the copy's own, whole: only the credits are missing from the page.
      const list = await invoke(ui, 'licences:list');
      expect(list.credits).toBe(false);
      expect(list.groups.map((group) => group.id)).toEqual(written().groups.map(({ id }) => id));
      await expect(licencesPage(ui).getByRole('heading', { level: 2 })).toHaveCount(
        written().groups.length,
      );
      await expect(creditsButton(ui)).toHaveCount(0);

      // Asked for all the same, as a page that listed them earlier would ask: no tab opens.
      const before = (await tabsOf(ui)).length;
      expect(await invoke(ui, 'licences:credits')).toBe(false);
      expect(await tabsOf(ui)).toHaveLength(before);
    });
  });

  copied(
    'are looked at again at each press: changed since the page listed them, they open in no tab',
    async ({ ui, licencesFolder }) => {
      await invoke(ui, 'tab:new', { url: LICENCES_URL });
      // The copy is as the build wrote it: the page offers the credits.
      await expect(creditsButton(ui)).toBeVisible();
      const before = (await tabsOf(ui)).length;

      changeOneByte(path.join(licencesFolder, 'credits.html'));
      await creditsButton(ui).click();

      await expect(ui.getByText('Chromium’s credits could not be opened.')).toBeVisible();
      expect(await tabsOf(ui)).toHaveLength(before);
      expect((await invoke(ui, 'licences:list')).credits).toBe(false);

      // Put back as it was, it is the pinned document again, and a tab is given it.
      changeOneByte(path.join(licencesFolder, 'credits.html'));
      await creditsButton(ui).click();
      await expect.poll(async () => (await tabsOf(ui)).length).toBe(before + 1);
      await expect
        .poll(async () => (await activeTab(ui))?.url)
        .toMatch(/^file:\/\/\/.+\/licences\/credits\.html$/);
      await expect.poll(async () => (await activeTab(ui))?.title).toBe('Credits');
    },
  );
});
