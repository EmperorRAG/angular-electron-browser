// Accessibility gate for the browser's window UI. Exits 1 on any problem.
// It serves the mock build (dist/browser-mock: the app in a plain page, against the mock bridge) and runs:
//   1. A theme check for each of light, dark, light-hc and dark-hc. The app follows the system, so a theme is
//      a media emulation (prefers-color-scheme, prefers-contrast). The colours the page then computes must be
//      that theme's values in design-system/tokens.json, and no two themes may compute the same colours.
//   2. axe-core in every state of every table in tools/a11y-states/, in all four themes.
//   3. The keyboard contracts of the tab strip and the navigation toolbar, in the light theme.
//
//   npx ng build browser --configuration production,mock     the build this gate tests
//   node tools/a11y-browser.mjs                               every table
//   node tools/a11y-browser.mjs shell find-band               only tools/a11y-states/shell.mjs and find-band.mjs
//   CHROME_PATH=/path/to/chrome node tools/a11y-browser.mjs   use an installed Chrome instead of Playwright's
//
// A state is one entry in a table: see "How to add a state" in tools/README.md. Rules are skipped per state,
// never for the whole gate. The browser, axe, the page listeners, the open-state runner and the keyboard
// contracts come from tools/a11y-kit.mjs.
//
// Every page opens at the moment the mock's sample data is dated from, in UTC: what the gate renders does not
// depend on the day it runs or on where (see `seedMoment` and `openApp`).
import fs from 'node:fs';
import path from 'node:path';
import {
  checkState,
  failures,
  finish,
  launchChromium,
  settle,
  surfaces,
  tabStripContract,
  toolbarContract,
  watchPage,
} from './a11y-kit.mjs';
import { serve, THEMES } from './site.mjs';

const APP = 'dist/browser-mock';
const TABLES = new URL('./a11y-states/', import.meta.url);
/** These tables run first, in this order. The others follow by name. */
const FIRST = ['shell.mjs', 'pages.mjs'];
const VIEWPORT = { width: 1280, height: 800 };
/**
 * The only rules a state may skip. While a web page shows, the page is a native view outside this document, so
 * the document has no main landmark and no level-one heading; an overlay may also sit outside every landmark.
 */
const SKIPPABLE = ['landmark-one-main', 'page-has-heading-one', 'region'];
// A question from a page is drawn over the page area: what is under it is not judged while it shows.
surfaces.push('ori-prompt-layer');
/** Colour tokens whose values differ in all four themes: what the theme check reads. */
const THEME_TOKENS = [
  'mat-sys-on-surface',
  'mat-sys-surface-container',
  'mat-sys-primary',
  'mat-sys-outline',
];
/**
 * Keyboard checks the shell cannot pass yet: the check's text from tools/a11y-kit.mjs, then the reason.
 * A pending check still runs. It is listed instead of failing the gate, and once it passes it must leave here.
 */
const PENDING = new Map([]);

if (!fs.existsSync(`${APP}/index.html`)) {
  console.error(
    `No mock build in ${APP}. Run \`npx ng build browser --configuration production,mock\` first.`,
  );
  process.exit(1);
}

// A table is named as `shell`, `shell.mjs` or its path, tools/a11y-states/shell.mjs.
const only = process.argv
  .slice(2)
  .map((name) => path.basename(name))
  .map((name) => (name.endsWith('.mjs') ? name : `${name}.mjs`));
const tables = await loadTables(only);
const server = await serve(APP, 0, {
  types: {
    '.json': 'application/json',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.txt': 'text/plain; charset=utf-8',
  },
});
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await launchChromium();
const seedNow = await seedMoment();
const counts = { states: 0, themes: 0, keyboard: 0 };

/** The state tables: every .mjs file in tools/a11y-states, or only the ones named on the command line. */
async function loadTables(wanted) {
  const files = fs
    .readdirSync(TABLES)
    .filter((file) => file.endsWith('.mjs'))
    .sort();
  const unknown = wanted.filter((file) => !files.includes(file));
  if (unknown.length) {
    console.error(
      `No such table in tools/a11y-states: ${unknown.join(', ')}. The tables are ${files.join(', ')}.`,
    );
    process.exit(1);
  }
  const ordered = [
    ...FIRST.filter((file) => files.includes(file)),
    ...files.filter((file) => !FIRST.includes(file)),
  ];
  const loaded = [];
  for (const file of ordered.filter((each) => !wanted.length || wanted.includes(each))) {
    const { STATES } = await import(new URL(file, TABLES).href);
    loaded.push({ file, states: usableStates(file, STATES) });
  }
  return loaded;
}

/** A table's states without the ones the gate cannot run. Each of those is a problem, not a crash. */
function usableStates(file, states) {
  if (!Array.isArray(states)) {
    failures.push(`${file}: a table exports STATES, an array of states`);
    return [];
  }
  return states.filter((state, index) => {
    const problem = stateProblem(state, states);
    if (problem) {
      failures.push(`${file} · ${state?.name || `state ${index + 1}`}: ${problem}`);
    }
    return !problem;
  });
}

function stateProblem(state, all) {
  if (typeof state?.name !== 'string' || !state.name) {
    return 'a state needs a name';
  }
  if (all.filter((each) => each?.name === state.name).length > 1) {
    return 'two states of this table share the name';
  }
  if (typeof state.proof !== 'string' || !state.proof) {
    return 'a state needs a proof: a selector for something that shows only in this state';
  }
  if (state.steps !== undefined && typeof state.steps !== 'function') {
    return 'steps is a function: async (page, mock) => { … }';
  }
  if (state.skip !== undefined && !Array.isArray(state.skip)) {
    return 'skip is a list of axe rule ids';
  }
  const refused = (state.skip ?? []).filter((rule) => !SKIPPABLE.includes(rule));
  if (refused.length) {
    return `it may not skip ${refused.join(', ')}. Only ${SKIPPABLE.join(', ')} can be skipped, and only where the page is a native view`;
  }
  return null;
}

/** The media a theme stands for: the app follows the system's colour scheme and contrast setting. */
function mediaOf(theme) {
  return {
    colorScheme: theme.startsWith('dark') ? 'dark' : 'light',
    contrast: theme.endsWith('-hc') ? 'more' : 'no-preference',
  };
}

/**
 * The moment the mock's sample data is dated from, in milliseconds since the epoch. The mock build names it
 * (`__orielSeed.now` in projects/browser/src/main.mock.ts), so the gate keeps no copy that could fall behind.
 */
async function seedMoment() {
  const page = await browser.newPage();
  try {
    await page.goto(`${base}/`);
    const now = await page.evaluate(() => globalThis.__orielSeed?.now);
    if (!Number.isSafeInteger(now)) {
      console.error(
        `The mock build in ${APP} does not say when its sample data is dated from. ` +
          'Build it again: `npx ng build browser --configuration production,mock`.',
      );
      await browser.close();
      server.close();
      process.exit(1);
    }
    return now;
  } finally {
    await page.close();
  }
}

/**
 * Opens the app in a theme and waits until the window UI has drawn its tabs.
 *
 * The page's clock says the moment the sample data is dated from, and its time zone is UTC. The History and
 * Downloads pages head their lists "Today" and "Yesterday" from the clock and the local day: with the real
 * clock, the visits the mock calls today's were yesterday's from the first midnight on, and a state that waits
 * for "Today" was never reached. Only the date stands still. Timers run as ever.
 */
async function openApp(theme, label, viewport = VIEWPORT) {
  const page = await browser.newPage({ viewport, timezoneId: 'UTC', ...mediaOf(theme) });
  try {
    watchPage(page, label);
    await page.clock.setFixedTime(seedNow);
    await page.goto(`${base}/`);
    await page.waitForSelector('ori-root [role=tab]', { timeout: 15_000 });
    await settle(page);
    return page;
  } catch (error) {
    await page.close();
    throw error;
  }
}

/**
 * What a state's steps drive the app with: the mock main process, `globalThis.__orielMock` in the mock build.
 * Every method returns a promise, and values cross into the page as plain data.
 */
function mockOf(page) {
  const call = (method, ...args) =>
    page.evaluate(([name, values]) => globalThis.__orielMock[name](...values), [method, args]);
  return {
    /** A slice as the mock holds it: window, tabs, bookmarks, downloads, prompts, settings, sitePermissions. */
    slice: (name) => call('slice', name),
    /** Replaces a slice and tells the UI, as the main process does when something changes on its side. */
    set: (name, value) => call('set', name, value),
    /** Changes one tab and tells the UI: mock.patchTab('mock-2', { loading: true }). */
    patchTab: (id, patch) => call('patchTab', id, patch),
    /** Sends the UI an event: mock.emit('command', { id: 'find.open', from: 'menu' }). */
    emit: (channel, payload) => call('emit', channel, payload),
    /** Makes a request the way the UI does: mock.invoke('tab:activate', { id: 'mock-2' }). */
    invoke: (channel, arg) => call('invoke', channel, arg),
    /**
     * How the person answers the dialogs of every ai:add-file from now on:
     * mock.answerAddFile({ kind: 'added', name: 'tinyllama.gguf', sizeBytes: 668788096 }).
     */
    answerAddFile: (answer) => call('answerAddFile', answer),
    /**
     * How the person answers the dialog of every extensions:load from now on: mock.answerLoad({ kind: 'loaded' })
     * (Page notes, or `item`), { kind: 'refused', reason: 'manifest' }, { kind: 'reject' } or, as it starts,
     * { kind: 'cancelled' }.
     */
    answerLoad: (answer) => call('answerLoad', answer),
    /** Every request made so far, oldest first: [{ channel, arg }, …]. */
    calls: () => page.evaluate(() => [...globalThis.__orielMock.calls]),
    /** Ready-made prompts for a tab, from the mock's seed: { permission, signIn, external }. */
    prompts: (tabId) => page.evaluate((id) => globalThis.__orielSeed.prompts(id), tabId),
  };
}

// 1. The four themes. Each must reach the page as the media it stands for and compute its own colours.
const tokens = JSON.parse(fs.readFileSync('design-system/tokens.json', 'utf8')).color.tokens;
const looks = [];
for (const theme of THEMES) {
  const label = `theme · ${theme}`;
  const wanted = THEME_TOKENS.map((name) => {
    const { value } = tokens.find((token) => token.name === name);
    return { name, value: typeof value === 'string' ? value : value[theme] };
  });
  const page = await openApp(theme, label);
  const seen = await page.evaluate((list) => {
    const computed = (color) => {
      const probe = document.createElement('span');
      probe.style.color = color;
      document.body.append(probe);
      const value = getComputedStyle(probe).color;
      probe.remove();
      return value;
    };
    return {
      colorScheme: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
      contrast: matchMedia('(prefers-contrast: more)').matches ? 'more' : 'no-preference',
      text: getComputedStyle(document.body).color,
      tokens: list.map(({ name, value }) => ({
        name,
        value,
        seen: computed(`var(--${name})`),
        wanted: computed(value),
      })),
    };
  }, wanted);
  await page.close();
  for (const [feature, value] of Object.entries(mediaOf(theme))) {
    if (seen[feature] !== value) {
      failures.push(`${label}: the page sees ${feature} ${seen[feature]}, not ${value}`);
    }
  }
  for (const token of seen.tokens) {
    if (token.seen !== token.wanted) {
      failures.push(
        `${label}: --${token.name} computes to ${token.seen}, and design-system/tokens.json has ${token.value} (${token.wanted})`,
      );
    }
  }
  const onSurface = seen.tokens[0];
  if (seen.text !== onSurface.wanted) {
    failures.push(
      `${label}: the page's text is ${seen.text}, not --${onSurface.name} (${onSurface.wanted})`,
    );
  }
  looks.push({ theme, look: [seen.text, ...seen.tokens.map((token) => token.seen)].join(' ') });
  counts.themes++;
}
for (const [index, a] of looks.entries()) {
  for (const b of looks.slice(index + 1)) {
    if (a.look === b.look) {
      failures.push(`theme: ${a.theme} and ${b.theme} compute the same colours (${a.look})`);
    }
  }
}

// 2. Every state of every table, in every theme. A state that is not reached is tried once more on a freshly
// opened page (the kit's checkState), and it is one run however many tries it took.
for (const { file, states } of tables) {
  for (const state of states) {
    for (const theme of THEMES) {
      const label = `${file} · ${state.name} · ${theme}`;
      await checkState({
        label,
        open: () => openApp(theme, label, state.viewport),
        steps: (page) => state.steps?.(page, mockOf(page)),
        proof: state.proof,
        skip: state.skip,
      });
      counts.states++;
    }
  }
}

// 3. Keyboard contracts, in the light theme.
const checked = new Set();
const pending = [];
function expect(check, ok) {
  counts.keyboard++;
  checked.add(check);
  if (!PENDING.has(check)) {
    if (!ok) {
      failures.push(`keyboard: ${check}`);
    }
  } else if (ok) {
    failures.push(
      `keyboard: "${check}" passes now. Take it out of PENDING in tools/a11y-browser.mjs`,
    );
  } else {
    pending.push(`${check} (${PENDING.get(check)})`);
  }
}

/**
 * Puts the keyboard's starting point just before an element, so that the next Tab is the one that enters it.
 * The app starts with focus in the address bar, and the contracts start from "the next Tab stop is …".
 */
async function startBefore(page, selector) {
  await page.evaluate((target) => {
    const start = document.createElement('span');
    start.tabIndex = -1;
    document.querySelector(target).before(start);
    start.focus();
    start.remove(); // Chromium keeps the starting point where the focused element was
  }, selector);
}

{
  const page = await openApp('light', 'keyboard · tab strip');
  await startBefore(page, '[role=tablist]');
  await tabStripContract(page, expect);
  await page.close();
}
{
  const page = await openApp('light', 'keyboard · toolbar');
  await startBefore(page, '[role=toolbar]');
  await toolbarContract(page, expect);
  await page.close();
}
for (const check of PENDING.keys()) {
  if (!checked.has(check)) {
    failures.push(`keyboard: PENDING names a check that did not run: "${check}"`);
  }
}

await browser.close();
server.close();
const summary = [
  `Accessibility (browser): ${counts.states} state runs, ${counts.themes} theme checks, ${counts.keyboard} keyboard checks.`,
];
if (only.length) {
  summary.push(`Only these tables ran: ${tables.map((table) => table.file).join(', ')}.`);
}
if (pending.length) {
  summary.push(`${pending.length} keyboard check(s) pending:\n- ${pending.join('\n- ')}`);
}
finish(summary.join('\n'));
