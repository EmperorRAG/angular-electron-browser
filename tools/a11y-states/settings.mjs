// States of the Settings page (oriel://settings) for tools/a11y-browser.mjs: the page as it opens, its form with
// problems showing, its lists open, its site permissions empty and after an answer is forgotten.
// How to add a state: tools/README.md.
//
// Settings is one of Oriel's own pages, with its own <main> and <h1>, so no state here skips a rule.
// The mock starts with answers remembered for two sites: meet.example (camera, microphone) and tides.example
// (location, notifications, on-device AI). On-device AI is off, and the model this computer is offered (Gemma 4
// E4B, 5.2 GB, from huggingface.co) has nothing of its file on the disk.

/** The Settings page in the tab on show. A page in a background tab stays in the document, hidden and inert. */
const PAGE = 'main:not([hidden]) ori-settings-page';

/** Runs the Settings command (Mod+,), which opens the page in a tab of its own. */
async function openSettings(page, mock) {
  await mock.invoke('command:run', { id: 'open.settings' });
  await page.waitForSelector(`${PAGE} h1`);
}

/** Chooses Custom as the search engine. Its address is empty, so nothing is saved yet. */
async function chooseCustomSearch(page) {
  await page.getByRole('combobox', { name: 'Search engine' }).click();
  await page.getByRole('option', { name: 'Custom' }).click();
}

/** Types into a text field and leaves it with Tab, which is when the page checks and saves it. */
async function enter(page, name, text) {
  await page.getByRole('textbox', { name }).fill(text);
  await page.keyboard.press('Tab');
}

/** The on-device AI section of the page on show, under its switch. */
const AI = `${PAGE} ori-on-device-ai`;
/** 1.2 GB of the model's 5.2 GB. */
const SOME = 1_200_000_000;

/**
 * Opens Settings at its on-device AI section (oriel://settings/ai) with the switch and the model as given. The
 * address brings the section into view, in the smallest window too.
 */
async function openAi(page, mock, status, { on = true, shipped = false, model = 'offered' } = {}) {
  // The one model the mock is offered, which Oriel picks for it: as it is, as one that came with Oriel, or none.
  const [first] = (await mock.slice('ai')).models;
  const offered = { ...first.model, ...(shipped ? { origin: 'shipped', source: null } : {}) };
  const models = model === null ? [] : [{ model: offered, status }];
  const picked = model === null ? null : offered.id;
  await mock.set('ai', { models, chosen: null, picked, active: picked, canAdd: false });
  await mock.set('settings', { ...(await mock.slice('settings')), onDeviceAi: on });
  await mock.invoke('tab:new', { url: 'oriel://settings/ai' });
  await page.waitForSelector(`${PAGE} h1`);
}

/** A state of the section: the model in `status`, with the switch on unless said otherwise. */
const ai = (name, status, proof, options = {}) => ({
  name: `on-device AI, ${name}`,
  viewport: options.viewport,
  steps: (page, mock) => openAi(page, mock, status, options),
  proof,
});

/** Makes the mock main process fail one kind of request from now on, as the real one can. */
async function fail(page, channel) {
  await page.evaluate((failing) => {
    const mock = globalThis.__orielMock;
    const invoke = mock.invoke;
    mock.invoke = (asked, ...args) =>
      asked === failing ? Promise.reject(new Error(`${failing} failed`)) : invoke(asked, ...args);
  }, channel);
}

export const STATES = [
  {
    name: 'settings',
    steps: openSettings,
    proof: `${PAGE} ori-site-permissions h3`,
  },
  {
    // The smallest window Oriel allows.
    name: 'settings in the smallest window',
    viewport: { width: 480, height: 360 },
    steps: openSettings,
    proof: `${PAGE} ori-site-permissions h3`,
  },
  {
    name: 'home page with a problem',
    steps: async (page, mock) => {
      await openSettings(page, mock);
      await enter(page, 'Home page', 'tides');
    },
    proof: `${PAGE} [aria-labelledby$="-home"] mat-error`,
  },
  {
    name: 'search engine list open',
    steps: async (page, mock) => {
      await openSettings(page, mock);
      await page.getByRole('combobox', { name: 'Search engine' }).click();
    },
    proof: 'role=option[name="Custom"]',
  },
  {
    name: 'custom search engine waiting for its address',
    steps: async (page, mock) => {
      await openSettings(page, mock);
      await chooseCustomSearch(page);
    },
    proof: 'role=textbox[name="Search address"]',
  },
  {
    name: 'search address with a problem',
    steps: async (page, mock) => {
      await openSettings(page, mock);
      await chooseCustomSearch(page);
      await enter(page, 'Search address', 'https://search.example/find');
    },
    proof: `${PAGE} [aria-labelledby$="-search"] mat-error`,
  },
  {
    // The main process refuses every save while what it holds has a problem, and says which. It cannot come to
    // hold Custom without an address through the page, so the mock is given it.
    name: 'a save the main process refused',
    steps: async (page, mock) => {
      await mock.set('settings', {
        ...(await mock.slice('settings')),
        searchEngine: 'custom',
        customSearchUrl: '',
      });
      await openSettings(page, mock);
      await page.getByRole('switch', { name: 'Continue where you left off' }).click();
    },
    proof: `${PAGE} ori-settings-switch .switch__problem:not(:empty)`,
  },
  {
    name: 'a section named by the address',
    steps: async (page, mock) => {
      await mock.invoke('tab:new', { url: 'oriel://settings/privacy' });
    },
    proof: `${PAGE} h2[id$="-privacy"]:focus-visible`,
  },
  {
    name: 'permission choice open',
    steps: async (page, mock) => {
      await openSettings(page, mock);
      await page.getByRole('combobox', { name: 'Camera' }).click();
    },
    proof: 'role=option[name="Ask"]',
  },
  {
    // With the keyboard: an arrow key opens the list and changes nothing; Ask, chosen in it, takes the row away,
    // and focus goes to the next choice of the same site.
    name: 'an answer forgotten, focus on the next choice',
    steps: async (page, mock) => {
      await openSettings(page, mock);
      await page.getByRole('combobox', { name: 'Camera' }).focus();
      await page.keyboard.press('ArrowDown');
      await page.getByRole('option', { name: 'Ask' }).waitFor();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Enter');
    },
    proof: `${PAGE} ori-site-permissions mat-select[id$="-microphone"]:focus`,
  },
  {
    // With the keyboard: once the last site is forgotten, focus goes to the note that takes the list's place.
    name: 'the last site forgotten, focus on the note',
    steps: async (page, mock) => {
      await openSettings(page, mock);
      for (const site of ['meet.example', 'tides.example']) {
        const group = page.getByRole('group', { name: site });
        await group.getByRole('button', { name: 'Forget this site' }).focus();
        await page.keyboard.press('Enter');
        await group.waitFor({ state: 'detached' });
      }
    },
    proof: `${PAGE} ori-site-permissions .empty:focus-visible`,
  },
  {
    // A site reached over plain http: is named by its host like any other, and marked "Not secure" in words.
    name: 'a site that is not secure',
    steps: async (page, mock) => {
      await mock.set('sitePermissions', {
        sites: [
          { origin: 'http://radio.example', grants: { notifications: 'block' } },
          { origin: 'https://radio.example', grants: { notifications: 'allow' } },
        ],
      });
      await mock.invoke('tab:new', { url: 'oriel://settings/permissions' });
    },
    proof: `${PAGE} ori-site-permissions .site__insecure`,
  },
  {
    name: 'no site permissions',
    steps: async (page, mock) => {
      await mock.set('sitePermissions', { sites: [] });
      await openSettings(page, mock);
    },
    proof: `${PAGE} ori-site-permissions .empty`,
  },
  ai('off, nothing downloaded', { kind: 'absent' }, `${PAGE} h2[id$="-ai"]:focus-visible`, {
    on: false,
  }),
  ai(
    'off, with the file on the disk',
    { kind: 'ready' },
    `${AI} >> role=button[name="Remove Gemma 4 E4B"]`,
    { on: false },
  ),
  ai(
    'on, nothing downloaded',
    { kind: 'absent' },
    `${AI} >> role=button[name="Download Gemma 4 E4B"]`,
  ),
  ai(
    'downloading',
    { kind: 'downloading', receivedBytes: SOME },
    `${AI} >> role=progressbar[name="Downloading Gemma 4 E4B"]`,
  ),
  ai(
    'download stopped',
    { kind: 'partial', receivedBytes: SOME },
    `${AI} >> role=button[name="Continue Gemma 4 E4B"]`,
  ),
  ai(
    'download failed, connection lost',
    { kind: 'failed', reason: 'network', receivedBytes: SOME },
    `${AI} >> text="Download failed. The connection was lost. 1.2 GB of 5.2 GB is on this computer."`,
  ),
  ai(
    'download failed, no free space',
    { kind: 'failed', reason: 'space', receivedBytes: SOME },
    `${AI} >> text="Download failed. The disk has too little free space for the file. 1.2 GB of 5.2 GB is on this computer."`,
  ),
  ai(
    'download failed, not saved',
    { kind: 'failed', reason: 'disk', receivedBytes: 0 },
    `${AI} >> text="Download failed. The file could not be saved."`,
  ),
  ai(
    'download failed, file gone',
    { kind: 'failed', reason: 'gone', receivedBytes: 0 },
    `${AI} >> text="Download failed. huggingface.co no longer offers this file."`,
  ),
  ai(
    'download failed, wrong file',
    { kind: 'failed', reason: 'mismatch', receivedBytes: 0 },
    `${AI} >> text="Download failed. The file that arrived was not the right one, so it was deleted."`,
  ),
  ai(
    'checking the file',
    { kind: 'checking' },
    `${AI} >> role=progressbar[name="Checking Gemma 4 E4B"]`,
  ),
  ai('ready', { kind: 'ready' }, `${AI} >> text="Ready"`),
  ai(
    'ready, a model that came with Oriel',
    { kind: 'ready' },
    `${AI} >> text="Ready. This model came with Oriel."`,
    { shipped: true },
  ),
  ai(
    'the model stopped working',
    { kind: 'stopped' },
    `${AI} >> role=button[name="Try again Gemma 4 E4B"]`,
  ),
  ai(
    'cannot run on this computer',
    { kind: 'unusable' },
    `${AI} >> text="On-device AI cannot run on this computer."`,
  ),
  ai(
    'too little memory for a model',
    { kind: 'absent' },
    `${AI} >> text="This computer has too little memory to run an AI model."`,
    { model: null },
  ),
  {
    name: 'on-device AI, asking before the model is removed',
    steps: async (page, mock) => {
      await openAi(page, mock, { kind: 'ready' });
      await page.locator(AI).getByRole('button', { name: 'Remove Gemma 4 E4B' }).click();
    },
    proof: 'role=alertdialog[name="Remove Gemma 4 E4B?"]',
  },
  // The longest line and the most buttons, in the smallest window Oriel allows.
  ai(
    'download failed with part of the file kept, in the smallest window',
    { kind: 'failed', reason: 'space', receivedBytes: SOME },
    `${AI} >> role=button[name="Remove Gemma 4 E4B"]`,
    { viewport: { width: 480, height: 360 } },
  ),
  {
    name: 'versions that could not be read',
    steps: async (page, mock) => {
      await fail(page, 'app:info');
      await openSettings(page, mock);
    },
    proof: `${PAGE} h2[id$="-about"] + .page-list button`,
  },
];
