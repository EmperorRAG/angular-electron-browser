// States of the Bookmarks page and the Downloads page for tools/a11y-browser.mjs. How to add a state:
// tools/README.md.
//
// Both are Oriel pages, each with its own <main> and <h1>, so the pages themselves skip no rule. A row's menu
// skips `region` (MENU_SKIP): Material draws it in the overlay container on <body>, outside every landmark, and
// axe counts a menu item's words as content (it lets off buttons, landmarks, live regions and dialogs only).
// A dialog skips nothing.
//
// The mock's bookmarks: Orchard Notes, Tide times, the folder Reading (Signals guide, Harbour Radio and the
// folder Later, which holds Lighthouse walks) and Fieldwork Mail. Its downloads: one running, one paused, two
// complete and one failed, over three days.

const BOOKMARKS = 'main:not([hidden]) ori-bookmarks-page';
const DOWNLOADS = 'main:not([hidden]) ori-downloads-page';
/** What a state with a row's menu open skips: see the top of this file. */
const MENU_SKIP = ['region'];
/** The window's smallest size. */
const NARROW = { width: 480, height: 360 };
/** The instant the mock's downloads are dated from (SEED_NOW in the mock's seed). */
const SEED_NOW = Date.UTC(2026, 11, 7, 9, 0, 0);

async function openBookmarks(page, mock) {
  await mock.invoke('command:run', { id: 'open.bookmarks' });
  await page.locator(`${BOOKMARKS} h1`).waitFor();
}

/**
 * Opens the Downloads page on the day the mock's downloads are dated from, so that its headings are "Today",
 * "Yesterday" and one date whenever the gate runs. Only the date stands still: timers run as ever.
 */
async function openDownloads(page, mock) {
  await page.clock.setFixedTime(SEED_NOW);
  await mock.invoke('command:run', { id: 'open.downloads' });
  await page.locator(`${DOWNLOADS} h1`).waitFor();
}

/**
 * The Bookmarks page on show. The bookmarks bar above it lists the same folders and bookmarks under the same
 * names, so whatever a state looks for by name it looks for in here.
 */
const bookmarksPage = (page) => page.locator(BOOKMARKS);

/** Opens the folder Reading and the folder Later inside it. */
async function openFolders(page) {
  await bookmarksPage(page)
    .getByRole('button', { name: /^Reading/ })
    .click();
  await bookmarksPage(page)
    .getByRole('button', { name: /^Later/ })
    .click();
}

/** Opens the menu of a bookmark or a folder. */
async function openRowMenu(page, title) {
  await page.getByRole('button', { name: `More actions for ${title}` }).click();
  await page.getByRole('menu').waitFor();
}

/** A name and an address far longer than a row: they must end in an ellipsis, not push anything out. */
const LONG_TITLE =
  'Tide times for Hout Bay, Kalk Bay, Simon’s Town and every other harbour on the peninsula';
const LONG_URL =
  'https://tides.example/za/western-cape/peninsula/harbours/hout-bay-kalk-bay-simons-town/2027';
const LONG_FILE = 'harbour-radio-schedule-for-the-whole-summer-season-with-every-sailing-2027.csv';

/** Folders seven deep with a bookmark at the bottom: as deep as the bookmarks bar allows. */
function deepFolders(level = 1) {
  return level > 7
    ? [{ id: 'deep-b', title: LONG_TITLE, url: LONG_URL }]
    : [{ id: `deep-f${level}`, title: `Level ${level}`, children: deepFolders(level + 1) }];
}

/** Fills in the add dialog and presses "Add" while the main process refuses every new bookmark. */
async function addRefused(page, mock) {
  await openBookmarks(page, mock);
  await refuse(page, 'bookmarks:add');
  await page.getByRole('button', { name: 'Add bookmark' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add bookmark' });
  await dialog.getByRole('textbox', { name: 'Name' }).fill('Tide tables');
  await dialog.getByRole('textbox', { name: 'Address' }).fill('https://tides.example/tables');
  await dialog.getByRole('button', { name: 'Add' }).click();
}

/** Makes the mock's main process refuse one kind of request, as the real one may. */
async function refuse(page, channel) {
  await page.evaluate((refused) => {
    const mock = globalThis.__orielMock;
    const invoke = mock.invoke;
    mock.invoke = (name, ...args) =>
      name === refused ? Promise.reject(new Error(`${refused}: refused`)) : invoke(name, ...args);
  }, channel);
}

export const STATES = [
  {
    name: 'bookmarks',
    steps: openBookmarks,
    proof: `${BOOKMARKS} ul[aria-label="Bookmarks bar"]`,
  },
  {
    name: 'bookmarks, folders open',
    steps: async (page, mock) => {
      await openBookmarks(page, mock);
      await openFolders(page);
    },
    proof: `${BOOKMARKS} ul[aria-label="Later"]`,
  },
  {
    name: 'bookmarks, folders open in the smallest window',
    viewport: NARROW,
    steps: async (page, mock) => {
      await openBookmarks(page, mock);
      await openFolders(page);
    },
    proof: `${BOOKMARKS} ul[aria-label="Later"]`,
  },
  {
    name: 'bookmarks, an empty folder open',
    steps: async (page, mock) => {
      await mock.set('bookmarks', { items: [{ id: 'empty-1', title: 'Recipes', children: [] }] });
      await openBookmarks(page, mock);
      await bookmarksPage(page)
        .getByRole('button', { name: /^Recipes/ })
        .click();
    },
    proof: `${BOOKMARKS} ul[aria-label="Recipes"] li`,
  },
  {
    name: 'bookmarks, folders seven deep with a long title in the smallest window',
    viewport: NARROW,
    steps: async (page, mock) => {
      await mock.set('bookmarks', { items: deepFolders() });
      await openBookmarks(page, mock);
      for (let level = 1; level <= 7; level++) {
        await bookmarksPage(page)
          .getByRole('button', { name: new RegExp(`^Level ${level}\\b`) })
          .click();
      }
      await bookmarksPage(page).getByRole('link', { name: LONG_TITLE }).scrollIntoViewIfNeeded();
    },
    proof: `${BOOKMARKS} ul[aria-label="Level 7"] a`,
  },
  {
    name: 'bookmarks, none yet',
    steps: async (page, mock) => {
      await mock.set('bookmarks', { items: [] });
      await openBookmarks(page, mock);
    },
    proof: `${BOOKMARKS} .page-empty kbd`,
  },
  {
    name: 'bookmarks, search results',
    steps: async (page, mock) => {
      await openBookmarks(page, mock);
      await page.getByRole('searchbox', { name: 'Search bookmarks' }).fill('example li');
    },
    proof: `${BOOKMARKS} ul[aria-label="Search results"]`,
  },
  {
    name: 'bookmarks, search results in the smallest window',
    viewport: NARROW,
    steps: async (page, mock) => {
      await openBookmarks(page, mock);
      await page.getByRole('searchbox', { name: 'Search bookmarks' }).fill('example li');
    },
    proof: `${BOOKMARKS} ul[aria-label="Search results"]`,
  },
  {
    name: 'bookmarks, search without results',
    steps: async (page, mock) => {
      await openBookmarks(page, mock);
      await page.getByRole('searchbox', { name: 'Search bookmarks' }).fill('no such thing');
    },
    proof: `${BOOKMARKS} p.page-empty`,
  },
  {
    name: 'bookmarks, menu of a bookmark',
    skip: MENU_SKIP,
    steps: async (page, mock) => {
      await openBookmarks(page, mock);
      await openRowMenu(page, 'Tide times');
    },
    proof: 'role=menuitem[name="Open in new tab"]',
  },
  {
    name: 'bookmarks, menu of a folder',
    skip: MENU_SKIP,
    steps: async (page, mock) => {
      await openBookmarks(page, mock);
      await openRowMenu(page, 'Reading');
    },
    proof: 'role=menuitem[name="Add bookmark here"]',
  },
  {
    // The first row has nothing above it, so "Move up" shows as unavailable.
    name: 'bookmarks, move menu',
    skip: MENU_SKIP,
    steps: async (page, mock) => {
      await openBookmarks(page, mock);
      await openRowMenu(page, 'Orchard Notes');
      await page.getByRole('menuitem', { name: 'Move', exact: true }).click();
    },
    proof: 'role=menuitem[name="Move up"]',
  },
  {
    name: 'bookmarks, menu of a search result',
    skip: MENU_SKIP,
    steps: async (page, mock) => {
      await openBookmarks(page, mock);
      await page.getByRole('searchbox', { name: 'Search bookmarks' }).fill('walks');
      await openRowMenu(page, 'Lighthouse walks');
    },
    proof: 'role=menuitem[name="Move to…"]',
  },
  {
    name: 'bookmarks, add bookmark dialog',
    steps: async (page, mock) => {
      await openBookmarks(page, mock);
      await page.getByRole('button', { name: 'Add bookmark' }).click();
    },
    proof: 'role=dialog[name="Add bookmark"]',
  },
  {
    name: 'bookmarks, add bookmark dialog in the smallest window',
    viewport: NARROW,
    steps: async (page, mock) => {
      await openBookmarks(page, mock);
      await page.getByRole('button', { name: 'Add bookmark' }).click();
    },
    proof: 'role=dialog[name="Add bookmark"]',
  },
  {
    name: 'bookmarks, add bookmark dialog with errors',
    steps: async (page, mock) => {
      await openBookmarks(page, mock);
      await page.getByRole('button', { name: 'Add bookmark' }).click();
      const dialog = page.getByRole('dialog', { name: 'Add bookmark' });
      await dialog.getByRole('textbox', { name: 'Address' }).fill('tides.example');
      await dialog.getByRole('button', { name: 'Add' }).click();
    },
    proof: 'mat-dialog-container mat-error >> nth=1',
  },
  {
    // Opened from a folder's menu, so that folder is the one chosen. The panel is a popover in the top layer
    // whose element sits inside the dialog, before its buttons; axe does not know the top layer and rates the
    // covered "Cancel" against the option over it. With the bookmarks bar chosen, that option is the selected
    // one, and in light the hidden word measures 6.33:1 against it. Nothing on screen has that contrast.
    name: 'bookmarks, folder choices in the add dialog',
    steps: async (page, mock) => {
      await openBookmarks(page, mock);
      await openFolders(page);
      await openRowMenu(page, 'Later');
      await page.getByRole('menuitem', { name: 'Add bookmark here' }).click();
      await page.getByRole('dialog').getByRole('combobox', { name: 'Folder' }).click();
    },
    proof: 'role=option[name="Reading / Later"][selected]',
  },
  {
    name: 'bookmarks, add dialog after the main process refused',
    steps: addRefused,
    proof: 'mat-dialog-container [role=alert]',
  },
  {
    // The refusal is at the end of the dialog's content, which scrolls in a window this small.
    name: 'bookmarks, add dialog after the main process refused, in the smallest window',
    viewport: NARROW,
    steps: addRefused,
    proof: 'mat-dialog-container [role=alert]',
  },
  {
    name: 'bookmarks, add folder dialog',
    steps: async (page, mock) => {
      await openBookmarks(page, mock);
      await page.getByRole('button', { name: 'Add folder' }).click();
    },
    proof: 'role=dialog[name="Add folder"]',
  },
  {
    name: 'bookmarks, edit bookmark dialog',
    steps: async (page, mock) => {
      await openBookmarks(page, mock);
      await openRowMenu(page, 'Tide times');
      await page.getByRole('menuitem', { name: 'Edit' }).click();
    },
    proof: 'role=dialog[name="Edit bookmark"]',
  },
  {
    name: 'bookmarks, rename folder dialog',
    steps: async (page, mock) => {
      await openBookmarks(page, mock);
      await openRowMenu(page, 'Reading');
      await page.getByRole('menuitem', { name: 'Rename' }).click();
    },
    proof: 'role=dialog[name="Rename folder"]',
  },
  {
    name: 'bookmarks, move to dialog',
    steps: async (page, mock) => {
      await openBookmarks(page, mock);
      await openRowMenu(page, 'Tide times');
      await page.getByRole('menuitem', { name: 'Move', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Move to…' }).click();
    },
    proof: 'mat-dialog-container [role=radiogroup]',
  },
  {
    name: 'bookmarks, move to dialog after the main process refused',
    steps: async (page, mock) => {
      await openBookmarks(page, mock);
      await refuse(page, 'bookmarks:move');
      await openRowMenu(page, 'Tide times');
      await page.getByRole('menuitem', { name: 'Move', exact: true }).click();
      await page.getByRole('menuitem', { name: 'Move to…' }).click();
      const dialog = page.getByRole('dialog', { name: 'Move “Tide times”' });
      await dialog.getByRole('radio', { name: 'Reading / Later' }).check();
      await dialog.getByRole('button', { name: 'Move' }).click();
    },
    proof: 'mat-dialog-container [role=alert]',
  },
  {
    name: 'downloads',
    steps: openDownloads,
    proof: `${DOWNLOADS} [data-ori-entry="seed-d4"] [data-ori-part="remove"]`,
  },
  {
    name: 'downloads in the smallest window',
    viewport: NARROW,
    steps: openDownloads,
    proof: `${DOWNLOADS} [data-ori-entry="seed-d4"] [data-ori-part="remove"]`,
  },
  {
    // The item swaps its buttons: a cancelled download offers "Retry".
    name: 'downloads, one cancelled',
    steps: async (page, mock) => {
      await openDownloads(page, mock);
      await mock.invoke('downloads:cancel', { id: 'seed-d1' });
    },
    proof: `${DOWNLOADS} >> role=button[name="Retry tide-tables-2027.pdf"]`,
  },
  {
    name: 'downloads, a long name in the smallest window',
    viewport: NARROW,
    steps: async (page, mock) => {
      const { items } = await mock.slice('downloads');
      await mock.set('downloads', {
        items: items.map((item) =>
          item.id === 'seed-d2' ? { ...item, fileName: LONG_FILE, url: LONG_URL } : item,
        ),
      });
      await openDownloads(page, mock);
      await page.locator(`${DOWNLOADS} [data-ori-entry="seed-d2"]`).scrollIntoViewIfNeeded();
    },
    proof: `${DOWNLOADS} >> role=button[name="Remove from list: ${LONG_FILE}"]`,
  },
  {
    // A file that can run programs is opened only after the person has said so (shared/confirm.ts).
    name: 'downloads, asking before a file that can run programs is opened',
    steps: async (page, mock) => {
      await openDownloads(page, mock);
      await page
        .locator(DOWNLOADS)
        .getByRole('button', { name: 'orchard-notes-setup.dmg', exact: true })
        .click();
    },
    proof: 'mat-dialog-container[role=alertdialog]',
  },
  {
    name: 'downloads, asking before a file that can run programs is opened, in the smallest window',
    viewport: NARROW,
    steps: async (page, mock) => {
      await openDownloads(page, mock);
      await page
        .locator(DOWNLOADS)
        .getByRole('button', { name: 'orchard-notes-setup.dmg', exact: true })
        .click();
    },
    proof: 'mat-dialog-container[role=alertdialog]',
  },
  {
    // With nothing listed there is nothing finished either, so "Clear finished" shows as unavailable.
    name: 'downloads, none yet',
    steps: async (page, mock) => {
      await mock.set('downloads', { items: [] });
      await openDownloads(page, mock);
    },
    proof: `${DOWNLOADS} p.page-empty`,
  },
  {
    name: 'downloads, nothing finished',
    steps: async (page, mock) => {
      const { items } = await mock.slice('downloads');
      await mock.set('downloads', {
        items: items.filter((item) => item.state === 'in-progress' || item.state === 'paused'),
      });
      await openDownloads(page, mock);
    },
    proof: `${DOWNLOADS} >> role=button[name="Clear finished"][disabled]`,
  },
  {
    name: 'downloads, search results',
    steps: async (page, mock) => {
      await openDownloads(page, mock);
      await page.getByRole('searchbox', { name: 'Search downloads' }).fill('ch');
    },
    proof: `${DOWNLOADS} p.page-lead`,
  },
  {
    name: 'downloads, search without results',
    steps: async (page, mock) => {
      await openDownloads(page, mock);
      await page.getByRole('searchbox', { name: 'Search downloads' }).fill('no such thing');
    },
    proof: `${DOWNLOADS} p.page-empty`,
  },
  {
    // What "Remove from list" leaves alone is said in the button's tooltip, which is also its description.
    name: 'downloads, the note of a remove button',
    steps: async (page, mock) => {
      await openDownloads(page, mock);
      // The tooltip opens for focus that arrives by keyboard, so Tab goes there from the link before it.
      await page.getByRole('link', { name: 'radio.example/schedule.csv' }).focus();
      await page.keyboard.press('Tab');
    },
    proof: 'mat-tooltip-component >> text=The file stays on your computer',
  },
];
