// Accessibility gate for the Oriel previews. Exits 1 on any failure.
//   1. axe-core on every preview in all four themes (light, dark, light-hc, dark-hc).
//   2. axe-core again with overlays and states open: suggestions, menus, dialog, snack bar, tooltip, form errors.
//   3. The keyboard contracts of the tab strip (WAI-ARIA 1.2 tabs) and the navigation toolbar.
//
//   npm run check:a11y                       builds the preview bundle, then runs this
//   CHROME_PATH=/path/to/chrome npm run …    use an installed Chrome instead of Playwright's Chromium
//
// axe tags: wcag2a, wcag2aa, wcag2aaa, wcag21a, wcag21aa, wcag22aa and best-practice. A preview is a fragment of a
// page, so the page-level rules page-has-heading-one, region and landmark-one-main are skipped.
// Automated checks find a subset of problems; they don't replace testing with VoiceOver or NVDA.
//
// The browser, axe, the page listeners, the open-state runner and the keyboard contracts come from
// tools/a11y-kit.mjs, which the browser's own gate (tools/a11y-browser.mjs) shares.
import { axe, checkState, failures, finish, launchChromium, settle, surfaces, tabStripContract, toolbarContract, watchPage } from './a11y-kit.mjs';
import { buildSite, serve, SITE, THEMES } from './site.mjs';

// The BrowserChrome preview shows a permission prompt over its stand-in for a page, as the browser shows one over
// a page: the stand-in's text under it is not judged.
surfaces.push('.page__prompt');

const PAGE_LEVEL = ['page-has-heading-one', 'region', 'landmark-one-main'];

const cards = buildSite();
const server = await serve(SITE);
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await launchChromium();
const counts = { previews: 0, states: 0, keyboard: 0 };

async function open(name, theme, viewport = { width: 960, height: 720 }) {
  const page = await browser.newPage({ viewport });
  const label = `${name} · ${theme}`;
  watchPage(page, label);
  await page.goto(`${base}/harness/${name}-${theme}.html`);
  await page.waitForSelector('body[data-ready]', { timeout: 15_000 });
  if ((await page.getAttribute('body', 'data-ready')) !== '1') failures.push(`${label}: preview failed to mount`);
  await settle(page);
  return page;
}

// 1. Every preview, every theme.
for (const { name } of cards) {
  for (const theme of THEMES) {
    const page = await open(name, theme);
    await axe(page, `${name} · ${theme}`, PAGE_LEVEL);
    await page.close();
    counts.previews++;
  }
}

// 2. Open states: [preview, state, steps, selector that proves the state was reached]. A state that is not reached is
// tried once more on a freshly opened page (the kit's checkState), and it is one run however many tries it took.
const STATES = [
  ['Omnibox', 'suggestions open', async (p) => {
    await p.locator('ori-omnibox input').first().click();
    await p.keyboard.type('sig');
    await p.waitForTimeout(300);
    await p.keyboard.press('ArrowDown');
  }, '[role=listbox]'],
  ['Omnibox', 'tab suggestion active', async (p) => {
    await p.locator('ori-omnibox input').first().click();
    await p.keyboard.type('tide');
    await p.waitForTimeout(300);
    await p.keyboard.press('ArrowDown');
  }, '.ori-omnibox__option--tab[data-active=true]'],
  ['AppMenu', 'menu open', async (p) => p.getByRole('button', { name: 'Oriel menu' }).click(), '[role=menu]'],
  // The focused item has a state layer, and its shortcut hint is judged on it.
  ['AppMenu', 'menu opened with the keyboard', async (p) => {
    await p.getByRole('button', { name: 'Oriel menu' }).focus();
    await p.keyboard.press('Enter');
  }, '[role=menu] [role=menuitem]:focus:has(kbd)'],
  ['TabStrip', 'context menu open', async (p) => {
    await p.getByRole('tab', { name: 'Weekend plans' }).click();
    await p.locator('[role=tab]').nth(1).dispatchEvent('contextmenu');
  }, '[role=menu]'],
  ['ClearDataDialog', 'dialog open', async (p) => p.getByRole('button', { name: 'Open as a dialog' }).click(), 'mat-dialog-container'],
  ['Snackbar', 'snack bar shown', async (p) => p.getByRole('button', { name: 'Close a tab' }).click(), 'mat-snack-bar-container ori-notice .ori-notice__dismiss'],
  ['ToolbarAction', 'tooltip on focus', async (p) => p.keyboard.press('Tab'), '.mat-mdc-tooltip'],
  ['SettingsForm', 'errors shown', async (p) => {
    await p.getByLabel('Homepage').fill('notes');
    await p.keyboard.press('Tab');
    await p.getByRole('combobox', { name: 'Search engine' }).click();
    await p.getByRole('option', { name: 'Custom…' }).click();
    await p.getByRole('button', { name: 'Save settings' }).click();
  }, 'mat-error'],
];
for (const theme of THEMES) {
  for (const [name, state, steps, proof] of STATES) {
    await checkState({ label: `${name} · ${theme} · ${state}`, open: () => open(name, theme), steps, proof, skip: PAGE_LEVEL });
    counts.states++;
  }
}

// 3. Keyboard contracts.
function expect(label, ok) {
  counts.keyboard++;
  if (!ok) failures.push(`keyboard: ${label}`);
}
{
  const p = await open('TabStrip', 'light', { width: 960, height: 400 });
  await tabStripContract(p, expect);
  await p.close();
}
{
  const p = await open('NavToolbar', 'light', { width: 960, height: 400 });
  await toolbarContract(p, expect);
  await p.close();
}

await browser.close();
server.close();
finish(`Accessibility: ${counts.previews} preview runs, ${counts.states} open-state runs, ${counts.keyboard} keyboard checks.`);
