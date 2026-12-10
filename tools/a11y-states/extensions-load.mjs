// States of the Extensions page (oriel://extensions) for tools/a11y-browser.mjs, for extensions loaded from a
// folder: "Load from folder…" as the page opens, a load main refused (a manifest it does not read, and a list
// that is full), a load that failed, the button unavailable in a private window and in one an extension
// controls, and the moment right after a load. Then the page with such an extension in its row (its origin line
// and its Remove button), one whose files have changed (`damaged`), and the row with Remove unavailable in a
// private window and in one an extension controls.
// How to add a state: tools/README.md.
//
// Extensions is one of Oriel's own pages, with its own <main> and <h1>, so no state here skips a rule.
// The mock lists no extension loaded from a folder at the start; `mock.answerLoad` says how the person answers
// main's dialog for a folder (by default they close it), and a load adds "Page notes"
// (projects/browser/src/app/mock/mock-extension-loading.ts).

/** The Extensions page in the tab on show. A page in a background tab stays in the document, hidden and inert. */
const PAGE = 'main:not([hidden]) ori-extensions-page';
/** "Load from folder…" on that page. */
const LOAD = `${PAGE} ori-load-extension`;

/** Opens the Extensions page in a tab of its own, as its command does. */
async function openExtensions(page, mock) {
  await mock.invoke('command:run', { id: 'open.extensions' });
  await page.waitForSelector(`${LOAD} button`);
}

/** Opens the page, says how main's dialog is answered, and presses "Load from folder…". */
async function pressLoad(page, mock, answer) {
  await openExtensions(page, mock);
  await mock.answerLoad(answer);
  await page.locator(LOAD).getByRole('button', { name: 'Load from folder…' }).click();
}

/**
 * Opens the page and loads "Page notes" from a folder through the mock (MOCK_PAGE_NOTES), then, for `locked`, makes
 * the window one that may change no extension.
 */
async function loadPageNotes(page, mock, locked = null) {
  await pressLoad(page, mock, { kind: 'loaded' });
  await page.waitForSelector(`${PAGE} ori-remove-extension button`);
  if (locked !== null) {
    await mock.set('extensions', { ...(await mock.slice('extensions')), locked });
  }
}

/** Changes "Page notes" as main would list it. */
async function setPageNotes(mock, change) {
  const state = await mock.slice('extensions');
  await mock.set('extensions', {
    ...state,
    items: state.items.map((item) => (item.id === 'page-notes' ? { ...item, ...change } : item)),
  });
}

/** Opens the page in a window that may change no extension, for `locked`. */
async function openLocked(page, mock, locked) {
  await openExtensions(page, mock);
  await mock.set('extensions', { ...(await mock.slice('extensions')), locked });
}

export const STATES = [
  {
    name: 'extensions, with Load from folder…',
    steps: openExtensions,
    proof: `${LOAD} >> role=button[name="Load from folder…"][disabled=false]`,
  },
  {
    name: 'extensions, a load refused for its manifest',
    steps: (page, mock) => pressLoad(page, mock, { kind: 'refused', reason: 'manifest' }),
    proof: `${LOAD} >> text="Its manifest.json is not one Oriel reads."`,
  },
  {
    name: 'extensions, a load refused while as many are loaded as Oriel keeps',
    steps: (page, mock) => pressLoad(page, mock, { kind: 'refused', reason: 'full' }),
    proof: `${LOAD} >> text="16 extensions are loaded. Remove one first."`,
  },
  {
    name: 'extensions, a load that failed',
    steps: (page, mock) => pressLoad(page, mock, { kind: 'reject' }),
    proof: `${LOAD} >> text="The extension was not loaded. Try again."`,
  },
  {
    name: 'extensions, in a private window',
    steps: (page, mock) => openLocked(page, mock, 'private'),
    proof: `${LOAD} >> role=button[name="Load from folder…"][disabled=true]`,
  },
  {
    name: 'extensions, in a window an extension controls',
    steps: (page, mock) => openLocked(page, mock, 'controlled'),
    proof: `${LOAD} >> role=button[name="Load from folder…"][disabled=true]`,
  },
  {
    // The page says what it loaded through the live announcer, once the slice lists it.
    name: 'extensions, right after a load',
    steps: (page, mock) => pressLoad(page, mock, { kind: 'loaded' }),
    proof: '.cdk-live-announcer-element:has-text("Loaded Page notes. It is off.")',
  },
  // The states below need B's rows: an extension loaded from a folder, listed beside Claude.
  {
    name: 'extensions, with an extension loaded from a folder',
    steps: loadPageNotes,
    proof: `${PAGE} ori-extension-row:has-text("Loaded from a folder") >> role=button[name="Remove Page notes"][disabled=false]`,
  },
  {
    name: 'extensions, an extension loaded from a folder whose files have changed',
    steps: async (page, mock) => {
      await loadPageNotes(page, mock);
      await setPageNotes(mock, { enabled: true, status: { kind: 'damaged' }, action: null });
    },
    proof: `${PAGE} >> text="Its files have changed since Oriel copied them. Load it again, or remove it."`,
  },
  {
    name: 'extensions, an extension loaded from a folder, in a private window',
    steps: (page, mock) => loadPageNotes(page, mock, 'private'),
    proof: `${PAGE} >> role=button[name="Remove Page notes"][disabled=true]`,
  },
  {
    name: 'extensions, an extension loaded from a folder, in a window an extension controls',
    steps: (page, mock) => loadPageNotes(page, mock, 'controlled'),
    proof: `${PAGE} >> role=button[name="Remove Page notes"][disabled=true]`,
  },
];
