// What the accessibility gates share: tools/a11y.mjs (the previews) and tools/a11y-browser.mjs (the browser's
// window UI). A gate brings its own pages and tables. The kit brings the browser, axe, the page listeners, the
// open-state runner, the two keyboard contracts, the list of problems and the summary.
//
//   import { axe, checkState, failures, finish, launchChromium, settle, watchPage } from './a11y-kit.mjs';
//
// axe tags: wcag2a, wcag2aa, wcag2aaa, wcag21a, wcag21aa, wcag22aa and best-practice. A gate names the rules it
// skips with each call. Automated checks find a subset of problems; they don't replace testing with VoiceOver
// or NVDA.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';

export const AXE = fs.readFileSync(
  createRequire(import.meta.url).resolve('axe-core/axe.min.js'),
  'utf8',
);
export const TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag2aaa',
  'wcag21a',
  'wcag21aa',
  'wcag22aa',
  'best-practice',
];

/** How often a state is tried, each time on a freshly opened page, before it counts as not reached. */
const STATE_ATTEMPTS = 2;

/** Every problem the gate has found, one line each. */
export const failures = [];

/** The states that were reached on the second try only. They are not problems, but they must not stay hidden. */
const retried = [];

/** Playwright's Chromium, or the browser at CHROME_PATH. */
export function launchChromium() {
  return chromium.launch(
    process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
  );
}

/** Turns the page's errors, HTTP statuses from 400 up and console errors into problems. */
export function watchPage(page, label) {
  page.on('pageerror', (e) => failures.push(`${label}: page error: ${e.message}`));
  page.on(
    'response',
    (r) => r.status() >= 400 && failures.push(`${label}: HTTP ${r.status()} for ${r.url()}`),
  );
  page.on('console', (m) => {
    // Failed requests are reported with their URL by the response listener above.
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) {
      failures.push(`${label}: console error: ${m.text()}`);
    }
  });
}

/**
 * Takes the pointer off the page. Headless Chromium on Linux starts every page with the pointer at 0,0 and sends
 * the page a real mouseover there; on macOS it has no pointer at all. Whatever opens under that pointer counts as
 * hovered: a tooltip shown for keyboard focus is attached at 0,0 for an instant, and Material closes it again as
 * soon as the pointer "leaves" it. Outside the viewport nothing is hovered, on every platform.
 */
export async function parkPointer(page) {
  await page.mouse.move(-1, -1);
}

/** Lets a freshly opened page settle, with the pointer parked. Call it once the page has rendered. */
export async function settle(page) {
  await parkPointer(page); // whatever the pointer hovered gets the wait to let go
  await page.waitForTimeout(500);
  await parkPointer(page); // and again, in case Chromium's own mouseover arrived late
}

/** Runs axe on the page as it is. Returns one line per violated rule, without the rules in `skip`. */
async function violations(page, skip) {
  await page.addScriptTag({ content: AXE });
  const found = await page.evaluate(async (tags) => {
    const result = await window.axe.run(document, {
      runOnly: { type: 'tag', values: tags },
      resultTypes: ['violations'],
    });
    return result.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      help: v.help,
      targets: v.nodes.map((n) => n.target.join(' ')),
    }));
  }, TAGS);
  return found
    .filter((v) => !skip.includes(v.id))
    .map((v) => `${v.id} (${v.impact}) ${v.help} — ${v.targets.slice(0, 3).join(' | ')}`);
}

/** Runs axe on the page as it is. Every violated rule is a problem, except the rules in `skip`. */
export async function axe(page, label, skip = []) {
  for (const violation of await violations(page, skip)) {
    failures.push(`${label}: ${violation}`);
  }
}

/**
 * One open-state run: opens a page, runs the steps, waits for the proof that the state was reached, and runs axe
 * while the state shows. The proof must still be there after axe has run: a state that came and went was not
 * measured. A state that is not reached is tried once more on a freshly opened page before it is a problem, and
 * it is one run however many tries it took. `finish` names the states that needed the second try.
 *
 * `open()` returns a page that is ready (see `settle`); `steps(page)` may be left out; `proof` is a selector.
 */
export async function checkState({ label, open, steps, proof, skip = [] }) {
  let reason = '';
  for (let attempt = 1; attempt <= STATE_ATTEMPTS; attempt++) {
    let page;
    try {
      page = await open();
      await steps?.(page);
      await page.waitForSelector(proof, { state: 'visible', timeout: 3_000 });
      await page.waitForTimeout(400); // let enter animations finish before measuring contrast
      const found = await violations(page, skip);
      if (!(await page.locator(proof).first().isVisible())) {
        throw new Error(`${proof} was gone again before axe had finished`);
      }
      failures.push(...found.map((violation) => `${label}: ${violation}`));
      if (attempt > 1) retried.push(`${label} (first try: ${reason})`);
      return;
    } catch (e) {
      reason = e.message.split('\n')[0];
    } finally {
      await page?.close();
    }
  }
  failures.push(`${label}: state not reached (${reason})`);
}

const focused = (page) =>
  page.evaluate(() => {
    const el = document.activeElement;
    return {
      role: el?.getAttribute('role'),
      label: el?.getAttribute('aria-label') ?? '',
      selected: el?.getAttribute('aria-selected'),
      inToolbar: !!el?.closest('[role=toolbar]'),
    };
  });
const tabLabels = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[role=tab]')].map((t) => t.getAttribute('aria-label')),
  );

/**
 * The tab strip's keyboard contract (WAI-ARIA 1.2 tabs): 9 checks, each reported through `expect(label, ok)`.
 * The page must be open with at least three tabs, and its next Tab stop must be the tab strip.
 */
export async function tabStripContract(page, expect) {
  expect(
    'the tab list holds only tabs (ARIA 1.2: tabs have presentational children)',
    await page.evaluate(() =>
      [...document.querySelector('[role=tablist]').children].every(
        (c) => c.getAttribute('role') === 'tab',
      ),
    ),
  );
  expect(
    'close buttons sit outside the tab list',
    await page.evaluate(() =>
      [...document.querySelectorAll('.ori-tab-strip__close')].every(
        (b) => !b.closest('[role=tablist]'),
      ),
    ),
  );
  expect(
    'the tab list is one tab stop (roving tabindex)',
    await page.evaluate(
      () =>
        [...document.querySelectorAll('[role=tab]')].filter((t) => t.tabIndex === 0).length === 1,
    ),
  );
  await page.keyboard.press('Tab');
  const first = await focused(page);
  expect('Tab lands on the selected tab', first.role === 'tab' && first.selected === 'true');
  await page.keyboard.press('ArrowRight');
  const next = await focused(page);
  expect(
    'ArrowRight moves focus to the next tab',
    next.role === 'tab' && next.label !== first.label,
  );
  await page.keyboard.press('Enter');
  await page.waitForTimeout(100);
  expect('Enter selects the focused tab', (await focused(page)).selected === 'true');
  const order = await tabLabels(page);
  await page.keyboard.press('Control+Shift+PageDown');
  await page.waitForTimeout(200);
  const moved = await tabLabels(page);
  const label = (await focused(page)).label;
  expect(
    'Ctrl+Shift+PageDown moves the focused tab one place right',
    moved.indexOf(label) === order.indexOf(label) + 1,
  );
  // Back to where it was, and right again. A strip that lets go of the focus when it moves a tab fails here:
  // the second press then goes nowhere.
  await page.keyboard.press('Control+Shift+PageUp');
  await page.waitForTimeout(200);
  const back = await tabLabels(page);
  const afterBack = await focused(page);
  await page.keyboard.press('Control+Shift+PageDown');
  await page.waitForTimeout(200);
  const again = await tabLabels(page);
  const afterAgain = await focused(page);
  expect(
    'Ctrl+Shift+PageUp moves it back and focus stays on it, so the next press moves it again',
    afterBack.role === 'tab' &&
      afterBack.label === label &&
      back.indexOf(label) === order.indexOf(label) &&
      afterAgain.role === 'tab' &&
      afterAgain.label === label &&
      again.indexOf(label) === moved.indexOf(label),
  );
  const before = moved.length;
  await page.keyboard.press('Delete');
  await page.waitForTimeout(200);
  expect(
    'Delete closes the focused tab and focus stays on a tab',
    (await tabLabels(page)).length === before - 1 && (await focused(page)).role === 'tab',
  );
}

/**
 * The navigation toolbar's keyboard contract: 3 checks, each reported through `expect(label, ok)`.
 * The page must be open, and its next Tab stop must be the toolbar.
 */
export async function toolbarContract(page, expect) {
  expect(
    'every aria-keyshortcuts value is filled in',
    await page.evaluate(() =>
      [...document.querySelectorAll('[aria-keyshortcuts]')].every(
        (e) => e.getAttribute('aria-keyshortcuts').trim().length > 0,
      ),
    ),
  );
  await page.keyboard.press('Tab');
  const first = await focused(page);
  expect('Tab enters the toolbar', first.inToolbar);
  await page.keyboard.press('ArrowRight');
  const next = await focused(page);
  expect('ArrowRight moves within the toolbar', next.inToolbar && next.label !== first.label);
}

/**
 * Prints the summary line, then the problems (and exits 1) or "No problems found." States that needed a second
 * try are named on stderr first: the run still passes, and a state that keeps turning up there is worth a look.
 */
export function finish(summary) {
  console.log(summary);
  if (retried.length) {
    console.error(`${retried.length} state(s) needed a second try:\n- ${retried.join('\n- ')}`);
  }
  if (failures.length) {
    console.error(`${failures.length} problem(s):\n- ${failures.join('\n- ')}`);
    process.exit(1);
  }
  console.log('No problems found.');
}
