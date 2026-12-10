// States of the Settings page (oriel://settings) for tools/a11y-browser.mjs: the page as it opens, its form with
// problems showing, its lists open, its site permissions empty and after an answer is forgotten, and its
// on-device AI section: the one model in each of its states, several models to choose from, and files of the
// person's own; and its Translation section: the languages in each of their states, Japanese's picture reader
// (its list "Text in pictures") in each of its states, and a private window.
// How to add a state: tools/README.md.
//
// Settings is one of Oriel's own pages, with its own <main> and <h1>, so no state here skips a rule.
// The mock starts with answers remembered for two sites: meet.example (camera, microphone) and tides.example
// (location, notifications, on-device AI). On-device AI is off, and the model this computer is offered (Gemma 4
// E4B, 5.2 GB, from huggingface.co) has nothing of its file on the disk. A state of the section sets the `ai`
// slice it needs; `mock.answerAddFile` says how the main process answers "Add a model file…".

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
async function openAi(
  page,
  mock,
  status,
  { on = true, shipped = false, model = 'offered', canAdd = false } = {},
) {
  // The one model the mock is offered, which Oriel picks for it: as it is, as one that came with Oriel, or none.
  const [first] = (await mock.slice('ai')).models;
  const offered = { ...first.model, ...(shipped ? { origin: 'shipped', source: null } : {}) };
  const models = model === null ? [] : [{ model: offered, status }];
  const picked = model === null ? null : offered.id;
  await mock.set('ai', { models, chosen: null, picked, active: picked, canAdd });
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

/** A smaller model of the same family, which the mock is not offered by itself. */
const E2B = { id: 'gemma-4-e2b', name: 'Gemma 4 E2B', sizeBytes: 3_106_735_776 };
/** A model with a note: one that a person should know more of before they choose it. */
const HERETIC = {
  id: 'gemma-4-e4b-heretic',
  name: 'E4B Heretic',
  publisher: 'igorls',
  note: 'A changed copy of Google’s Gemma 4 E4B. The tool Heretic took out its refusals, so it answers what the original declines. Made by igorls, not by Google or by Oriel.',
};
/** A file the person added, as the main process lists it: by the file's name, with nothing it says of itself. */
const OWN = {
  id: 'own-0000a1b2',
  name: 'tinyllama-1.1b-chat-v1.0.Q4_K_M.gguf',
  publisher: '',
  licence: '',
  sizeBytes: 668_788_096,
  origin: 'added',
  source: null,
  note: null,
};

/**
 * Opens Settings at its on-device AI section with several models, each where `models` says, as
 * `[{ model, status }]`. `models` is a function of the model the mock is offered (Gemma 4 E4B), which every
 * other is made from. `chosen` is the person's choice (none: Oriel picks E4B). The switch is on unless said.
 */
async function openModels(page, mock, { models, chosen = null, canAdd = false, on = true }) {
  const [first] = (await mock.slice('ai')).models;
  const listed = models(first.model);
  const picked = first.model.id;
  await mock.set('ai', { models: listed, chosen, picked, active: chosen ?? picked, canAdd });
  await mock.set('settings', {
    ...(await mock.slice('settings')),
    onDeviceAi: on,
    aiModel: chosen ?? '',
  });
  await mock.invoke('tab:new', { url: 'oriel://settings/ai' });
  await page.waitForSelector(`${PAGE} h1`);
}

/** A state of the section with several models: `options` as `openModels` takes them, and a viewport. */
const several = (name, options, proof) => ({
  name: `on-device AI, ${name}`,
  viewport: options.viewport,
  steps: (page, mock) => openModels(page, mock, options),
  proof,
});

/** The Translation section of the page on show. */
const TRANSLATION = `${PAGE} [aria-labelledby$="-translation"][role="group"]`;
/** German's files (24 MB) and Japanese's (46 MB), where each stands, and whether each is always translated. */
const language = (from, files, always = false) => ({
  from,
  to: 'en',
  sizeBytes: from === 'de' ? 24_000_000 : 46_000_000,
  files,
  always,
});

/** Japanese's picture reader (160.5 MB), where it stands. */
const reader = (files) => ({ from: 'ja', sizeBytes: 160_458_632, files });

/** The list of picture readers in the Translation section. */
const PICTURES = `${TRANSLATION} >> role=list[name="Text in pictures"]`;

/**
 * Opens Settings at its Translation section (oriel://settings/translation) with German's and Japanese's files
 * where they are given, Japanese's picture reader where it is given (nothing of it on the computer, unless said),
 * and the settings changed as given. `isPrivate`: the window is a private one. The address brings the section into
 * view, in the smallest window too.
 */
async function openTranslation(
  page,
  mock,
  {
    de,
    ja,
    pictures = reader({ kind: 'absent' }),
    canChange = true,
    isPrivate = false,
    settings = {},
  },
) {
  await mock.set('window', { ...(await mock.slice('window')), private: isPrivate });
  await mock.set('languages', { pairs: [de, ja], readers: [pictures], canChange });
  await mock.set('settings', { ...(await mock.slice('settings')), ...settings });
  await mock.invoke('tab:new', { url: 'oriel://settings/translation' });
  await page.waitForSelector(`${PAGE} h1`);
}

/** A state of the section: `options` as `openTranslation` takes them, and a viewport. */
const translation = (name, options, proof) => ({
  name: `translation, ${name}`,
  viewport: options.viewport,
  steps: (page, mock) => openTranslation(page, mock, options),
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
    'download failed, refused by the server',
    { kind: 'failed', reason: 'refused', receivedBytes: 0 },
    `${AI} >> text="Download failed. The server would not give the file."`,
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
  // None of Oriel's own models runs here, and a smaller one of the person's own may: the note, and the button.
  ai(
    'too little memory for Oriel’s models, where a file can be added',
    { kind: 'absent' },
    `${AI} >> text="This computer has too little memory for the models Oriel offers. You can add a model file of your own."`,
    { model: null, canAdd: true },
  ),
  ai(
    'too little memory for Oriel’s models, with the switch off',
    { kind: 'absent' },
    `${AI} >> text="This computer has too little memory for the models Oriel offers."`,
    { model: null, canAdd: true, on: false },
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
  several(
    'two models, one chosen by the person',
    {
      models: (e4b) => [
        { model: e4b, status: { kind: 'ready' } },
        { model: { ...e4b, ...E2B }, status: { kind: 'ready' } },
      ],
      chosen: E2B.id,
    },
    `${AI} >> role=radio[name="Gemma 4 E2B"][checked]`,
  ),
  several(
    'Chosen by Oriel, with two models',
    {
      models: (e4b) => [
        { model: e4b, status: { kind: 'ready' } },
        { model: { ...e4b, ...E2B }, status: { kind: 'absent' } },
      ],
    },
    `${AI} >> role=button[name="Download Gemma 4 E2B"]`,
  ),
  several(
    'one model downloading while another is chosen',
    {
      models: (e4b) => [
        { model: e4b, status: { kind: 'downloading', receivedBytes: SOME } },
        { model: { ...e4b, ...E2B }, status: { kind: 'ready' } },
      ],
      chosen: E2B.id,
    },
    `${AI} >> role=progressbar[name="Downloading Gemma 4 E4B"]`,
  ),
  // Oriel's pick waits too, so its row says that sites cannot use it yet.
  several(
    'one download waiting behind another',
    {
      models: (e4b) => [
        { model: { ...e4b, ...E2B }, status: { kind: 'downloading', receivedBytes: SOME } },
        { model: e4b, status: { kind: 'waiting', receivedBytes: SOME } },
      ],
    },
    `${AI} >> text="Waiting for another download to finish. 1.2 GB of 5.2 GB is on this computer."`,
  ),
  several(
    'a model with a note',
    {
      models: (e4b) => [
        { model: e4b, status: { kind: 'ready' } },
        { model: { ...e4b, ...HERETIC }, status: { kind: 'absent' } },
      ],
    },
    `${AI} >> role=radio[name="E4B Heretic"]`,
  ),
  several(
    'a file of the person’s own being copied',
    {
      models: (e4b) => [
        { model: e4b, status: { kind: 'ready' } },
        { model: OWN, status: { kind: 'copying', receivedBytes: 200_000_000 } },
      ],
      canAdd: true,
    },
    `${AI} >> role=progressbar[name="Copying ${OWN.name}"]`,
  ),
  several(
    'a file of the person’s own, ready and chosen',
    {
      models: (e4b) => [
        { model: e4b, status: { kind: 'ready' } },
        { model: OWN, status: { kind: 'ready' } },
      ],
      chosen: OWN.id,
      canAdd: true,
    },
    `${AI} >> role=button[name="Remove ${OWN.name}"]`,
  ),
  several(
    'a file of the person’s own whose copy failed',
    {
      models: (e4b) => [
        { model: e4b, status: { kind: 'ready' } },
        { model: OWN, status: { kind: 'failed', reason: 'mismatch', receivedBytes: 0 } },
      ],
      canAdd: true,
    },
    `${AI} >> text="Copy failed. The copy did not match the file you picked. To try again, remove it and add the file again."`,
  ),
  several(
    'a file of the person’s own whose copy is gone',
    {
      models: (e4b) => [
        { model: e4b, status: { kind: 'ready' } },
        { model: OWN, status: { kind: 'absent' } },
      ],
      canAdd: true,
    },
    `${AI} >> text="Oriel’s copy of this file is gone or was changed. To use the model again, remove it and add the file again."`,
  ),
  // No file can be added before one of those that were is removed: the button stays, unavailable, and says why.
  several(
    'as many files of the person’s own as Oriel keeps',
    {
      models: (e4b) => [
        { model: e4b, status: { kind: 'ready' } },
        { model: OWN, status: { kind: 'ready' } },
      ],
    },
    `${AI} >> text="No more model files can be added. To add another, remove one that you added."`,
  ),
  {
    // The main process found that the file holds no model to talk with. The button says so, and keeps focus.
    name: 'on-device AI, a file of the person’s own that was refused',
    steps: async (page, mock) => {
      await openModels(page, mock, {
        models: (e4b) => [{ model: e4b, status: { kind: 'ready' } }],
        canAdd: true,
      });
      await mock.answerAddFile({ kind: 'refused', reason: 'not-chat' });
      await page.locator(AI).getByRole('button', { name: 'Add a model file…' }).click();
    },
    proof: `${AI} >> text="The file was not added. It is not a model to talk with, but a part of another model or a model for another task."`,
  },
  {
    name: 'on-device AI, asking before a file of the person’s own is removed',
    steps: async (page, mock) => {
      await openModels(page, mock, {
        models: (e4b) => [
          { model: e4b, status: { kind: 'ready' } },
          { model: OWN, status: { kind: 'ready' } },
        ],
        chosen: OWN.id,
        canAdd: true,
      });
      await page
        .locator(AI)
        .getByRole('button', { name: `Remove ${OWN.name}` })
        .click();
    },
    proof: `role=alertdialog[name="Remove ${OWN.name}?"]`,
  },
  several(
    'off, with the files of two models on the disk',
    {
      models: (e4b) => [
        { model: e4b, status: { kind: 'partial', receivedBytes: SOME } },
        { model: { ...e4b, ...E2B }, status: { kind: 'absent' } },
        { model: OWN, status: { kind: 'ready' } },
      ],
      on: false,
    },
    `${AI} >> role=group[name="${OWN.name}"]`,
  ),
  // Every kind of row at once, the longest lines among them, in the smallest window Oriel allows. The button
  // that adds a file is at its longest too: unavailable, with the line that says why.
  several(
    'every kind of model, in the smallest window',
    {
      models: (e4b) => [
        { model: e4b, status: { kind: 'failed', reason: 'space', receivedBytes: SOME } },
        { model: { ...e4b, ...E2B }, status: { kind: 'waiting', receivedBytes: 0 } },
        { model: { ...e4b, ...HERETIC }, status: { kind: 'downloading', receivedBytes: SOME } },
        { model: OWN, status: { kind: 'copying', receivedBytes: 200_000_000 } },
      ],
      viewport: { width: 480, height: 360 },
    },
    `${AI} >> role=button[name="Cancel ${OWN.name}"]`,
  ),
  translation(
    'nothing downloaded',
    { de: language('de', { kind: 'absent' }), ja: language('ja', { kind: 'absent' }) },
    `${PAGE} h2[id$="-translation"]:focus-visible`,
  ),
  translation(
    'one language downloading, the other on the computer and always translated',
    {
      de: language('de', { kind: 'downloading', receivedBytes: 9_700_000 }),
      ja: language('ja', { kind: 'ready' }, true),
    },
    `${TRANSLATION} >> role=button[name="Cancel download of German"]`,
  ),
  translation(
    'a download that failed',
    {
      de: language('de', { kind: 'failed', reason: 'space' }),
      ja: language('ja', { kind: 'absent' }),
    },
    `${TRANSLATION} >> text="The disk has too little free space for the files."`,
  ),
  // The two reasons a server gives at once: it would not give the files, or no longer offers them. Each is a
  // state of its own, so that each proof holds its own row's words.
  translation(
    'a download the server refused',
    {
      de: language('de', { kind: 'failed', reason: 'refused' }),
      ja: language('ja', { kind: 'absent' }),
    },
    `${TRANSLATION} >> text="The server would not give the files."`,
  ),
  translation(
    'a download the server no longer offers',
    {
      de: language('de', { kind: 'absent' }),
      ja: language('ja', { kind: 'failed', reason: 'gone' }),
    },
    `${TRANSLATION} >> text="The server no longer offers the files."`,
  ),
  {
    name: 'translation, asking before a language is removed',
    steps: async (page, mock) => {
      await openTranslation(page, mock, {
        de: language('de', { kind: 'ready' }),
        ja: language('ja', { kind: 'absent' }),
      });
      await page.locator(TRANSLATION).getByRole('button', { name: 'Remove German' }).click();
    },
    proof: 'role=alertdialog[name="Remove German?"]',
  },
  // The languages' note stands once above both lists, and describes the picture readers' list too.
  translation(
    'in a private window',
    {
      de: language('de', { kind: 'ready' }, true),
      ja: language('ja', { kind: 'failed', reason: 'network' }),
      pictures: reader({ kind: 'ready' }),
      canChange: false,
      isPrivate: true,
    },
    `${TRANSLATION} >> text="Languages cannot be changed from a private window."`,
  ),
  // Oriel keeps nothing on disk in this run: an ordinary window cannot change the languages either.
  translation(
    'in a window that cannot save files',
    {
      de: language('de', { kind: 'absent' }),
      ja: language('ja', { kind: 'absent' }, true),
      pictures: reader({ kind: 'failed', reason: 'disk' }),
      canChange: false,
    },
    `${TRANSLATION} >> text="Languages cannot be changed now. Oriel cannot save files on this computer."`,
  ),
  translation(
    'the picture reader not downloaded, the language on the computer',
    {
      de: language('de', { kind: 'absent' }),
      ja: language('ja', { kind: 'ready' }),
    },
    `${PICTURES} >> role=button[name="Download the picture reader for Japanese"]`,
  ),
  translation(
    'the picture reader downloading',
    {
      de: language('de', { kind: 'absent' }),
      ja: language('ja', { kind: 'downloading', receivedBytes: 23_000_000 }),
      pictures: reader({ kind: 'downloading', receivedBytes: 64_183_453 }),
    },
    `${PICTURES} >> role=button[name="Cancel download of the picture reader for Japanese"]`,
  ),
  translation(
    'the picture reader on the computer',
    {
      de: language('de', { kind: 'absent' }),
      ja: language('ja', { kind: 'ready' }, true),
      pictures: reader({ kind: 'ready' }),
    },
    `${PICTURES} >> role=button[name="Remove the picture reader for Japanese"]`,
  ),
  translation(
    'the picture reader’s download failed',
    {
      de: language('de', { kind: 'absent' }),
      ja: language('ja', { kind: 'ready' }),
      pictures: reader({ kind: 'failed', reason: 'network' }),
    },
    `${PICTURES} >> text="The connection was lost."`,
  ),
  translation(
    'the picture reader refused by the server',
    {
      de: language('de', { kind: 'absent' }),
      ja: language('ja', { kind: 'ready' }),
      pictures: reader({ kind: 'failed', reason: 'refused' }),
    },
    `${PICTURES} >> text="The server would not give the files."`,
  ),
  {
    name: 'translation, asking before the picture reader is removed',
    steps: async (page, mock) => {
      await openTranslation(page, mock, {
        de: language('de', { kind: 'absent' }),
        ja: language('ja', { kind: 'ready' }),
        pictures: reader({ kind: 'ready' }),
      });
      await page
        .locator(PICTURES)
        .getByRole('button', { name: 'Remove the picture reader for Japanese' })
        .click();
    },
    proof: 'role=alertdialog[name="Remove the picture reader for Japanese?"]',
  },
  translation(
    'both switches on',
    {
      de: language('de', { kind: 'ready' }),
      ja: language('ja', { kind: 'absent' }),
      settings: { translationOffer: true, translationCheck: true },
    },
    `${TRANSLATION} >> role=switch[name="Check translations with the model on this computer"][checked]`,
  ),
  // The longest lines and every kind of row at once, in the smallest window Oriel allows: the picture reader's
  // row with the longest reason.
  translation(
    'every kind of row, in the smallest window',
    {
      de: language('de', { kind: 'failed', reason: 'mismatch' }, true),
      ja: language('ja', { kind: 'downloading', receivedBytes: 23_000_000 }),
      pictures: reader({ kind: 'failed', reason: 'mismatch' }),
      settings: { translationCheck: true },
      viewport: { width: 480, height: 360 },
    },
    `${TRANSLATION} >> role=button[name="Cancel download of Japanese"]`,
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
