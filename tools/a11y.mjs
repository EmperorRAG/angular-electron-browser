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
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import { buildSite, serve, SITE, THEMES } from './site.mjs';

const AXE = fs.readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const TAGS = ['wcag2a', 'wcag2aa', 'wcag2aaa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
const PAGE_LEVEL = new Set(['page-has-heading-one', 'region', 'landmark-one-main']);

const cards = buildSite();
const server = await serve(SITE);
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {});
const failures = [];
const counts = { previews: 0, states: 0, keyboard: 0 };

async function open(name, theme, viewport = { width: 960, height: 720 }) {
  const page = await browser.newPage({ viewport });
  const label = `${name} · ${theme}`;
  page.on('pageerror', (e) => failures.push(`${label}: page error: ${e.message}`));
  page.on('response', (r) => r.status() >= 400 && failures.push(`${label}: HTTP ${r.status()} for ${r.url()}`));
  page.on('console', (m) => {
    // Failed requests are reported with their URL by the response listener above.
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) failures.push(`${label}: console error: ${m.text()}`);
  });
  await page.goto(`${base}/harness/${name}-${theme}.html`);
  await page.waitForSelector('body[data-ready]', { timeout: 15_000 });
  if ((await page.getAttribute('body', 'data-ready')) !== '1') failures.push(`${label}: preview failed to mount`);
  await page.waitForTimeout(500);
  return page;
}

async function axe(page, label) {
  await page.addScriptTag({ content: AXE });
  const violations = await page.evaluate(async (tags) => {
    const result = await window.axe.run(document, { runOnly: { type: 'tag', values: tags }, resultTypes: ['violations'] });
    return result.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, targets: v.nodes.map((n) => n.target.join(' ')) }));
  }, TAGS);
  for (const v of violations.filter((v) => !PAGE_LEVEL.has(v.id))) {
    failures.push(`${label}: ${v.id} (${v.impact}) ${v.help} — ${v.targets.slice(0, 3).join(' | ')}`);
  }
}

// 1. Every preview, every theme.
for (const { name } of cards) {
  for (const theme of THEMES) {
    const page = await open(name, theme);
    await axe(page, `${name} · ${theme}`);
    await page.close();
    counts.previews++;
  }
}

// 2. Open states: [preview, state, steps, selector that proves the state was reached].
const STATES = [
  ['Omnibox', 'suggestions open', async (p) => {
    await p.locator('ori-omnibox input').first().click();
    await p.keyboard.type('sig');
    await p.waitForTimeout(300);
    await p.keyboard.press('ArrowDown');
  }, '[role=listbox]'],
  ['AppMenu', 'menu open', async (p) => p.getByRole('button', { name: 'Oriel menu' }).click(), '[role=menu]'],
  ['TabStrip', 'context menu open', async (p) => {
    await p.getByRole('tab', { name: 'Weekend plans' }).click();
    await p.locator('[role=tab]').nth(1).dispatchEvent('contextmenu');
  }, '[role=menu]'],
  ['ClearDataDialog', 'dialog open', async (p) => p.getByRole('button', { name: 'Open as a dialog' }).click(), 'mat-dialog-container'],
  ['Snackbar', 'snack bar shown', async (p) => p.getByRole('button', { name: 'Close a tab' }).click(), 'mat-snack-bar-container'],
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
    const label = `${name} · ${theme} · ${state}`;
    const page = await open(name, theme);
    try {
      await steps(page);
      await page.waitForSelector(proof, { state: 'visible', timeout: 3_000 });
      await page.waitForTimeout(400); // let enter animations finish before measuring contrast
      await axe(page, label);
    } catch (e) {
      failures.push(`${label}: state not reached (${e.message.split('\n')[0]})`);
    }
    await page.close();
    counts.states++;
  }
}

// 3. Keyboard contracts.
function expect(label, ok) {
  counts.keyboard++;
  if (!ok) failures.push(`keyboard: ${label}`);
}
const focused = (p) =>
  p.evaluate(() => {
    const el = document.activeElement;
    return { role: el?.getAttribute('role'), label: el?.getAttribute('aria-label') ?? '', selected: el?.getAttribute('aria-selected'), inToolbar: !!el?.closest('[role=toolbar]') };
  });
const tabLabels = (p) => p.evaluate(() => [...document.querySelectorAll('[role=tab]')].map((t) => t.getAttribute('aria-label')));

{
  const p = await open('TabStrip', 'light', { width: 960, height: 400 });
  expect('the tab list holds only tabs (ARIA 1.2: tabs have presentational children)',
    await p.evaluate(() => [...document.querySelector('[role=tablist]').children].every((c) => c.getAttribute('role') === 'tab')));
  expect('close buttons sit outside the tab list',
    await p.evaluate(() => [...document.querySelectorAll('.ori-tab-strip__close')].every((b) => !b.closest('[role=tablist]'))));
  expect('the tab list is one tab stop (roving tabindex)',
    await p.evaluate(() => [...document.querySelectorAll('[role=tab]')].filter((t) => t.tabIndex === 0).length === 1));
  await p.keyboard.press('Tab');
  const first = await focused(p);
  expect('Tab lands on the selected tab', first.role === 'tab' && first.selected === 'true');
  await p.keyboard.press('ArrowRight');
  const next = await focused(p);
  expect('ArrowRight moves focus to the next tab', next.role === 'tab' && next.label !== first.label);
  await p.keyboard.press('Enter');
  await p.waitForTimeout(100);
  expect('Enter selects the focused tab', (await focused(p)).selected === 'true');
  const order = await tabLabels(p);
  await p.keyboard.press('Control+Shift+PageDown');
  await p.waitForTimeout(200);
  const moved = await tabLabels(p);
  const label = (await focused(p)).label;
  expect('Ctrl+Shift+PageDown moves the focused tab one place right', moved.indexOf(label) === order.indexOf(label) + 1);
  const before = moved.length;
  await p.keyboard.press('Delete');
  await p.waitForTimeout(200);
  expect('Delete closes the focused tab and focus stays on a tab', (await tabLabels(p)).length === before - 1 && (await focused(p)).role === 'tab');
  await p.close();
}
{
  const p = await open('NavToolbar', 'light', { width: 960, height: 400 });
  expect('every aria-keyshortcuts value is filled in',
    await p.evaluate(() => [...document.querySelectorAll('[aria-keyshortcuts]')].every((e) => e.getAttribute('aria-keyshortcuts').trim().length > 0)));
  await p.keyboard.press('Tab');
  const first = await focused(p);
  expect('Tab enters the toolbar', first.inToolbar);
  await p.keyboard.press('ArrowRight');
  const next = await focused(p);
  expect('ArrowRight moves within the toolbar', next.inToolbar && next.label !== first.label);
  await p.close();
}

await browser.close();
server.close();
console.log(`Accessibility: ${counts.previews} preview runs, ${counts.states} open-state runs, ${counts.keyboard} keyboard checks.`);
if (failures.length) {
  console.error(`${failures.length} problem(s):\n- ${failures.join('\n- ')}`);
  process.exit(1);
}
console.log('No problems found.');
