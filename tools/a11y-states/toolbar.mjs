// States of the actions at the end of the toolbar (projects/browser/src/app/shell/toolbar-actions) for
// tools/a11y-browser.mjs. How to add a state: tools/README.md.
//
// The mock starts with three tabs: mock-1 is the New tab page and is active, mock-2 shows
// https://tides.example/za/hout-bay (bookmarked in the seed as "Tide times") and mock-3 shows
// http://radio.example/live (not bookmarked). The seed's downloads include one in progress with a known size.

/** While a web page shows, the page is a native view outside this document: no main landmark, no heading. */
const WEB_PAGE = ['landmark-one-main', 'page-has-heading-one'];
/** A web page shows, and an overlay sits outside every landmark. */
const OVER_WEB_PAGE = [...WEB_PAGE, 'region'];
/** One of Oriel's own pages shows, and an overlay sits outside every landmark. */
const OVER_OWN_PAGE = ['region'];

const action = (page, name) => page.locator(`ori-toolbar-actions button[aria-label="${name}"]`);

async function showWebPage(mock, id = 'mock-2') {
  await mock.invoke('tab:activate', { id });
}

async function makePrivate(mock) {
  await mock.set('window', { ...(await mock.slice('window')), private: true });
}

/** Every action that can show without a prompt layer: blocked pop-ups, zoom, star, downloads, private label. */
async function crowd(mock) {
  await showWebPage(mock);
  await mock.patchTab('mock-2', { blockedPopups: 2, zoomPercent: 125 });
  await makePrivate(mock);
}

async function openEditor(page, mock) {
  await showWebPage(mock);
  await action(page, 'Edit bookmark').click();
  await page.getByRole('heading', { name: 'Edit bookmark' }).waitFor();
}

async function openDownloads(page, mock) {
  await showWebPage(mock);
  await page.locator('ori-toolbar-actions button[aria-label^="Downloads"]').click();
  await page.getByRole('dialog', { name: 'Downloads' }).waitFor();
}

export const STATES = [
  {
    name: 'actions over a web page',
    skip: WEB_PAGE,
    steps: async (page, mock) => showWebPage(mock),
    proof: 'ori-toolbar-actions button[aria-label="Edit bookmark"]',
  },
  {
    name: 'every action at once',
    skip: WEB_PAGE,
    steps: async (page, mock) => crowd(mock),
    proof: 'ori-toolbar-actions .private-label:not(.private-label--compact)',
  },
  {
    // The narrowest window: the word "Private", the Downloads button and the zoom button make room.
    name: 'every action at once, narrowest window',
    skip: WEB_PAGE,
    viewport: { width: 480, height: 360 },
    steps: async (page, mock) => crowd(mock),
    proof: 'ori-toolbar-actions .private-label--compact',
  },
  {
    // A question that was put aside without an answer waits behind a button of its own.
    name: 'a question put aside',
    skip: WEB_PAGE,
    steps: async (page, mock) => {
      await showWebPage(mock);
      await mock.set('prompts', { prompts: [(await mock.prompts('mock-2')).permission] });
      await page.locator('ori-permission-prompt').getByRole('button', { name: 'Dismiss' }).click();
    },
    proof: 'ori-toolbar-actions button[aria-label="Show the request from this site"]',
  },
  {
    name: 'private window on the new tab page',
    steps: async (page, mock) => makePrivate(mock),
    proof: 'ori-toolbar-actions ori-private-label',
  },
  {
    name: 'blocked pop-ups menu',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) => {
      await showWebPage(mock);
      await mock.patchTab('mock-2', { blockedPopups: 3 });
      await action(page, 'Pop-ups blocked').click();
    },
    proof: 'role=menu[name="Pop-ups blocked"]',
  },
  {
    name: 'zoom popup',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) => {
      await showWebPage(mock);
      await mock.patchTab('mock-2', { zoomPercent: 125 });
      await action(page, 'Zoom: 125%').click();
    },
    // Focus moved into the popup, onto its first button.
    proof: 'role=dialog[name="Zoom"] >> button:focus',
  },
  {
    name: 'bookmark added',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) => {
      await showWebPage(mock, 'mock-3');
      await action(page, 'Bookmark this tab').click();
    },
    // Focus moved into the editor, onto the name.
    proof: 'role=dialog[name="Bookmark added"] >> input:focus',
  },
  {
    name: 'bookmark editor',
    skip: OVER_WEB_PAGE,
    steps: openEditor,
    proof: 'role=dialog[name="Edit bookmark"] >> input:focus',
  },
  {
    name: 'bookmark editor, folder list open',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) => {
      await openEditor(page, mock);
      await page.getByRole('combobox', { name: 'Folder' }).click();
    },
    proof: 'role=listbox[name="Folder"]',
  },
  {
    name: 'bookmark editor, name missing',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) => {
      await openEditor(page, mock);
      await page.getByRole('textbox', { name: 'Name' }).fill('');
      await page.getByRole('button', { name: 'Done' }).click();
    },
    proof: 'role=dialog[name="Edit bookmark"] >> mat-error',
  },
  {
    name: 'downloads in progress, size unknown',
    skip: WEB_PAGE,
    steps: async (page, mock) => {
      await showWebPage(mock);
      const { items } = await mock.slice('downloads');
      await mock.set('downloads', {
        items: items.map((item) =>
          item.id === 'seed-d5' ? { ...item, state: 'in-progress' } : item,
        ),
      });
    },
    proof: 'ori-toolbar-actions button[aria-label="Downloads, 2 in progress"]',
  },
  {
    name: 'downloads popup',
    skip: OVER_WEB_PAGE,
    steps: openDownloads,
    // Focus moved into the popup, onto the first download's first button.
    proof: 'role=dialog[name="Downloads"] >> [role=listitem] button:focus',
  },
  {
    // The list empties while the popup is open: the Downloads page cleared them, say.
    name: 'downloads popup, empty',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) => {
      await openDownloads(page, mock);
      await mock.set('downloads', { items: [] });
    },
    proof: 'role=dialog[name="Downloads"] >> text=No downloads',
  },
  {
    name: 'Oriel menu over a web page',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) => {
      await showWebPage(mock);
      await mock.patchTab('mock-2', { zoomPercent: 110 });
      await action(page, 'Oriel menu').click();
    },
    proof: 'role=menu[name="Oriel menu"] >> role=group[name="Zoom 110%"]',
  },
  {
    // Print, Find in page and Reopen closed tab are disabled here.
    name: 'Oriel menu on the new tab page',
    skip: OVER_OWN_PAGE,
    steps: async (page) => action(page, 'Oriel menu').click(),
    proof: 'role=menu[name="Oriel menu"] >> role=menuitem[name="Print"][disabled]',
  },
  {
    // The focused item has a state layer, and its shortcut hint is judged on it.
    name: 'Oriel menu opened by its command',
    skip: OVER_OWN_PAGE,
    steps: async (page, mock) => mock.emit('command', { id: 'menu.open', from: 'page' }),
    proof: 'role=menu[name="Oriel menu"] >> [role=menuitem]:focus',
  },
  {
    // The same under the pointer: a hovered item has a lighter state layer of its own.
    name: 'Oriel menu with the pointer on an item',
    skip: OVER_OWN_PAGE,
    steps: async (page) => {
      await action(page, 'Oriel menu').click();
      await page.getByRole('menuitem', { name: 'New window' }).hover();
    },
    proof: 'role=menu[name="Oriel menu"] >> [role=menuitem]:hover:has(kbd)',
  },
];
