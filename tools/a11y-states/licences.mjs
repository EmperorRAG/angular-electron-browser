// States of the Licences page (oriel://licences) for tools/a11y-browser.mjs: the page as it opens, a part open
// with its licence's text, the smallest window, and the page when the list or a text could not be had.
// How to add a state: tools/README.md.
//
// Licences is one of Oriel's own pages, with its own <main> and <h1>, so no state here skips a rule.
// The mock lists a part or more in every group (projects/browser/src/app/mock/mock-licences.ts). Its texts have a
// line longer than any window is wide and an address with no place to break; `rc` has three licence files.

/** The Licences page in the tab on show. A page in a background tab stays in the document, hidden and inert. */
const PAGE = 'main:not([hidden]) ori-licences-page';
/** The smallest window Oriel allows. */
const SMALLEST = { width: 480, height: 360 };

/** Opens the page in a tab of its own, as its address does: the page has no command. */
async function openLicences(page, mock) {
  await mock.invoke('tab:new', { url: 'oriel://licences/' });
  await page.waitForSelector(`${PAGE} h1`);
}

/** Opens one part of the list by its name, as a click on its row does. */
async function openPart(page, name) {
  await page
    .locator(`${PAGE} h3 > button`)
    .filter({ has: page.locator('.licences__name', { hasText: new RegExp(`^${name}$`) }) })
    .click();
}

/** Makes the mock main process fail one kind of request from now on, as the real one can. */
async function fail(page, channel) {
  await page.evaluate((failing) => {
    const mock = globalThis.__orielMock;
    const invoke = mock.invoke;
    mock.invoke = (asked, ...args) =>
      asked === failing ? Promise.reject(new Error(`${failing} failed`)) : invoke(asked, ...args);
  }, channel);
}

/** Makes the mock main process answer one kind of request with this value from now on, as the real one can. */
async function answer(page, channel, value) {
  await page.evaluate(
    ([answered, given]) => {
      const mock = globalThis.__orielMock;
      const invoke = mock.invoke;
      mock.invoke = (asked, ...args) =>
        asked === answered ? Promise.resolve(given) : invoke(asked, ...args);
    },
    [channel, value],
  );
}

export const STATES = [
  {
    name: 'licences',
    steps: openLicences,
    proof: `${PAGE} >> role=button[name="Open Chromium’s credits"]`,
  },
  {
    // A package with three licence files: each under its name, with the line under it.
    name: 'a part open with its licence',
    steps: async (page, mock) => {
      await openLicences(page, mock);
      await openPart(page, 'rc');
    },
    proof: `${PAGE} .licences__text`,
  },
  {
    // The longest line and the address that cannot break, in the smallest window Oriel allows.
    name: 'a part open in the smallest window',
    viewport: SMALLEST,
    steps: async (page, mock) => {
      await openLicences(page, mock);
      await openPart(page, 'Material Symbols');
    },
    proof: `${PAGE} .licences__text`,
  },
  {
    name: 'the list could not be loaded',
    steps: async (page, mock) => {
      await fail(page, 'licences:list');
      await openLicences(page, mock);
    },
    proof: `${PAGE} >> role=button[name="Try again"]`,
  },
  {
    // The main process refused the build's file, or found none: it lists nothing.
    name: 'no list',
    steps: async (page, mock) => {
      await answer(page, 'licences:list', { groups: [], credits: false });
      await openLicences(page, mock);
    },
    proof: `${PAGE} >> text="This copy of Oriel came without its list of licences."`,
  },
  {
    name: 'a text that could not be loaded',
    steps: async (page, mock) => {
      await fail(page, 'licences:text');
      await openLicences(page, mock);
      await openPart(page, 'Electron');
    },
    proof: `${PAGE} .licences__panel >> role=button[name="Try again"]`,
  },
];
