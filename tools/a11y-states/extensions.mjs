// States of the Extensions page (oriel://extensions) for tools/a11y-browser.mjs: the page as it opens, Claude on
// with its switches and sites, an extension in each status, the two windows that change no extension, and the
// smallest window with Claude's sites and with the longest words a manifest allows.
// How to add a state: tools/README.md.
//
// Extensions is one of Oriel's own pages, with its own <main> and <h1>, so no state here skips a rule.
// The mock lists Claude, built in and off (MOCK_CLAUDE in projects/browser/src/app/mock/mock-bridge.ts).

/** The Extensions page in the tab on show. A page in a background tab stays in the document, hidden and inert. */
const PAGE = 'main:not([hidden]) ori-extensions-page';
/** The smallest window Oriel allows. */
const SMALLEST = { width: 480, height: 360 };

/** Claude as the mock first lists it: built in and off. */
const CLAUDE = {
  id: 'claude',
  name: 'Claude',
  version: '1.0.0',
  author: 'Oriel',
  description:
    'Lets Claude Code, Claude Desktop and other MCP clients see and use Oriel. Part of Oriel, not a product of Anthropic.',
  origin: 'built-in',
  permissions: ['automation', 'interface', 'endpoint'],
  enabled: false,
  switches: [
    { name: 'interface', on: false },
    { name: 'every-site', on: false },
  ],
  sites: 0,
  status: { kind: 'off' },
  action: { title: 'Claude', icon: 'neurology', view: { lines: [], buttons: [], badge: null } },
};

/** Claude on, with both of its switches on and three sites kept. */
const CLAUDE_AT_WORK = {
  ...CLAUDE,
  enabled: true,
  switches: [
    { name: 'interface', on: true },
    { name: 'every-site', on: true },
  ],
  sites: 3,
  status: { kind: 'running' },
};

/** An extension of the test's own, on, in a status. */
function extensionIn(id, name, status) {
  return {
    ...CLAUDE,
    id,
    name,
    description: `An extension that is ${status.kind}.`,
    permissions: ['endpoint'],
    switches: [],
    enabled: true,
    status,
    action: null,
  };
}

/** Opens the page through its command, as the Oriel menu and the View menu do. */
async function openExtensions(page, mock) {
  await mock.invoke('command:run', { id: 'open.extensions' });
  await page.waitForSelector(`${PAGE} h1`);
}

/** Opens the page, then lists these extensions in this window. */
async function openWith(page, mock, items, locked = null) {
  await openExtensions(page, mock);
  await mock.set('extensions', { items, locked });
}

export const STATES = [
  {
    name: 'extensions',
    steps: openExtensions,
    proof: `${PAGE} >> role=switch[name="Turn on Claude"]`,
  },
  {
    name: 'Claude on, both switches on, three sites',
    steps: (page, mock) => openWith(page, mock, [CLAUDE_AT_WORK]),
    proof: `${PAGE} >> role=button[name="Forget them"]`,
  },
  {
    // One row in each status that is not Off, with "Start again" for the five that Oriel stopped.
    name: 'an extension in each status',
    steps: (page, mock) =>
      openWith(page, mock, [
        extensionIn('starting-one', 'Starting one', { kind: 'starting' }),
        extensionIn('running-one', 'Running one', { kind: 'running' }),
        extensionIn('waiting-one', 'Waiting one', { kind: 'waiting' }),
        extensionIn('stopped-one', 'Stopped one', { kind: 'stopped', deaths: 4 }),
        extensionIn('message-one', 'Message one', { kind: 'broken', why: 'message' }),
        extensionIn('flood-one', 'Flood one', { kind: 'broken', why: 'flood' }),
        extensionIn('start-one', 'Start one', { kind: 'broken', why: 'start' }),
        extensionIn('script-one', 'Script one', { kind: 'broken', why: 'script' }),
      ]),
    proof: `${PAGE} >> text="Its script failed as it started."`,
  },
  {
    name: 'locked, a private window',
    steps: async (page, mock) => {
      await mock.set('window', { ...(await mock.slice('window')), private: true });
      await openWith(page, mock, [CLAUDE_AT_WORK], 'private');
    },
    proof: `${PAGE} .extensions__locked >> text="This is a private window. Extensions are changed in another window, and none of them sees this one."`,
  },
  {
    name: 'locked, a window an extension controls',
    steps: (page, mock) =>
      openWith(
        page,
        mock,
        [{ ...CLAUDE_AT_WORK, status: { kind: 'stopped', deaths: 4 } }],
        'controlled',
      ),
    proof: `${PAGE} .extensions__locked >> text="An extension controls this window. Only you can change extensions: press Stop, or use another window."`,
  },
  {
    name: 'Claude on with sites in the smallest window',
    viewport: SMALLEST,
    steps: (page, mock) => openWith(page, mock, [CLAUDE_AT_WORK]),
    proof: `${PAGE} >> role=button[name="Forget them"]`,
  },
  {
    // The longest name (40), author (64) and description (200) a manifest allows, each with a word that has no
    // place to break, in the smallest window: nothing may push the page wider than it.
    name: 'the longest words a manifest allows, in the smallest window',
    viewport: SMALLEST,
    steps: (page, mock) =>
      openWith(page, mock, [
        {
          ...CLAUDE_AT_WORK,
          id: 'longest',
          name: 'N'.repeat(40),
          author: 'A'.repeat(64),
          description: `${'D'.repeat(120)} ${'and more words '.repeat(6)}`.slice(0, 200),
          status: { kind: 'broken', why: 'message' },
        },
      ]),
    proof: `${PAGE} >> role=button[name="Start again"]`,
  },
];
