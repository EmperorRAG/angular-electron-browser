// States of the two bands around the page for tools/a11y-browser.mjs: the find bar above it and the snack bar
// below it. How to add a state: tools/README.md.
//
// Find works on web pages only, so the find states are on mock-2 (https://tides.example/za/hout-bay). The mock
// "finds" three matches for any words; a state that needs another count says so in the tab's state.

/** While a web page shows, the page is a native view outside this document: no main landmark, no heading. */
const WEB_PAGE = ['landmark-one-main', 'page-has-heading-one'];
/** The window's minimum size. */
const SMALLEST = { width: 480, height: 360 };
/** Material moves a snack bar's text into its live region a moment after it shows: then it has been said. */
const NOTICE_SAID = 'ori-notices [aria-live=polite] [matSnackBarLabel]';
const UNDO = {
  message: 'Closed “Tide times, Hout Bay”',
  action: { label: 'Undo', command: 'tab.reopen' },
};

/** Opens the find bar on the web tab the way Mod+F does, which puts the caret in its field. */
async function openFind(page, mock) {
  await mock.invoke('tab:activate', { id: 'mock-2' });
  await mock.emit('command', { id: 'find.open', from: 'ui' });
  await page.waitForSelector('ori-find-bar input:focus');
}

/**
 * Shows a notice and rests the pointer on it. A notice leaves by itself after six seconds, and its time stands
 * still under the pointer: the state lasts for as long as axe needs.
 */
async function showNotice(page, mock, notice) {
  await mock.emit('notice', notice);
  await page.hover('ori-notices mat-snack-bar-container');
}

export const STATES = [
  {
    // Nothing typed yet: no count, and Previous and Next are disabled.
    name: 'find bar open and empty',
    skip: WEB_PAGE,
    steps: openFind,
    proof:
      'ori-find-band[data-ori-pane="find"] button[aria-label="Next match"][aria-disabled="true"]',
  },
  {
    name: 'find bar with matches',
    skip: WEB_PAGE,
    steps: async (page, mock) => {
      await openFind(page, mock);
      await page.keyboard.type('tide');
    },
    proof: 'ori-find-bar [role=status]:text-is("1 of 3")',
  },
  {
    name: 'find bar with no matches',
    skip: WEB_PAGE,
    steps: async (page, mock) => {
      await openFind(page, mock);
      await page.keyboard.type('zebra');
      await page.waitForSelector('ori-find-bar [role=status]:text-is("1 of 3")');
      await mock.patchTab('mock-2', {
        find: { query: 'zebra', activeMatch: 0, totalMatches: 0, searching: false },
      });
    },
    proof: 'ori-find-bar [role=status]:text-is("No matches")',
  },
  {
    // The tooltip of a button in the bar, shown for keyboard focus. It opens upwards, over the toolbar.
    name: 'find bar with a tooltip showing',
    skip: WEB_PAGE,
    steps: async (page, mock) => {
      await openFind(page, mock);
      await page.keyboard.type('tide');
      // From the field: Previous match, Next match, Close. A tooltip shows for focus that the keyboard moved.
      for (let stop = 0; stop < 3; stop++) {
        await page.keyboard.press('Tab');
      }
    },
    proof: '.mat-mdc-tooltip-surface:text-is("Close (Esc)")',
  },
  {
    name: 'find bar at the smallest window',
    skip: WEB_PAGE,
    viewport: SMALLEST,
    steps: async (page, mock) => {
      await openFind(page, mock);
      await page.keyboard.type('tide');
    },
    proof: 'ori-find-bar [role=status]:text-is("1 of 3")',
  },
  {
    name: 'notice under a web page',
    skip: WEB_PAGE,
    steps: async (page, mock) => {
      await mock.invoke('tab:activate', { id: 'mock-2' });
      await showNotice(page, mock, { message: 'Pop-up blocked' });
    },
    proof: NOTICE_SAID,
  },
  {
    // One of Oriel's own pages shows: the document has its main landmark and its heading, and skips nothing.
    name: 'notice under the new tab page',
    steps: async (page, mock) => {
      await showNotice(page, mock, { message: 'Pop-up blocked' });
    },
    proof: NOTICE_SAID,
  },
  {
    // F6 from the page: a notice with nothing to press takes focus itself, and stays while it has it.
    name: 'notice with nothing to press, focus on it',
    skip: WEB_PAGE,
    steps: async (page, mock) => {
      await mock.invoke('tab:activate', { id: 'mock-2' });
      await mock.emit('notice', { message: 'Pop-up blocked' });
      await page.waitForSelector('ori-notices[tabindex="0"] mat-snack-bar-container');
      await mock.emit('command', { id: 'pane.next', from: 'page' });
    },
    proof: 'ori-notices[role=region][data-ori-pane="notices"]:focus-visible',
  },
  {
    // Focus is on the action, as after F6: the notice stays for as long as focus is in it.
    name: 'notice with an action, focus on it',
    skip: WEB_PAGE,
    steps: async (page, mock) => {
      await mock.invoke('tab:activate', { id: 'mock-2' });
      await mock.emit('notice', UNDO);
      await page.focus('ori-notices button');
    },
    proof: 'ori-notices[data-ori-pane="notices"] button:focus',
  },
  {
    // Both bands at once in the smallest window, with a notice long enough to wrap.
    name: 'find bar and a long notice at the smallest window',
    skip: WEB_PAGE,
    viewport: SMALLEST,
    steps: async (page, mock) => {
      await openFind(page, mock);
      await page.keyboard.type('tide');
      await mock.emit('notice', {
        message:
          'Downloaded harbour-map-of-hout-bay-and-the-sentinel-2026.png to your Downloads folder',
        action: { label: 'Show in folder', command: 'open.downloads' },
      });
      await page.focus('ori-notices button');
    },
    proof: 'ori-notices[data-ori-pane="notices"] button:focus',
  },
];
