// States of the bookmarks band and the site-information popup for tools/a11y-browser.mjs.
// How to add a state: tools/README.md.
//
// The mock starts with three tabs: mock-1 is the New tab page and is active, mock-2 shows
// https://tides.example/za/hout-bay and mock-3 shows http://radio.example/live. The bookmarks bar is on, with
// four items: two bookmarks, the folder "Reading" and one more bookmark. tides.example has three saved answers:
// location, notifications and on-device AI.

/** While a web page shows, the page is a native view outside this document: no main landmark, no heading. */
const WEB_PAGE = ['landmark-one-main', 'page-has-heading-one'];
const TIDES = 'https://tides.example/za/hout-bay';
/** A menu is an overlay at the end of the document, outside every landmark. */
const MENU = ['region'];
/** A window too narrow for every bookmark, and too short for the whole popup. */
const SMALL = { width: 480, height: 360 };

/** A bookmark or a folder on the bar. The band's copy for measuring is hidden, so it never matches. */
const onBar = (name) => `ori-bookmarks-band >> role=button[name="${name}"]`;
const dialog = (name) => `role=dialog[name="${name}"]`;

/**
 * Opens the popup with the button at the start of the address bar, as a person does. The button then says that
 * the dialog it opens is open: a state is not reached without that.
 */
async function openSiteInfo(page) {
  await page.locator('ori-omnibox button').first().click();
  await page.waitForSelector('ori-omnibox button[aria-haspopup="dialog"][aria-expanded="true"]');
}

export const STATES = [
  {
    name: 'bookmarks bar with room for every bookmark',
    proof: onBar('Fieldwork Mail'),
  },
  {
    name: 'bookmarks bar with the rest in "All bookmarks"',
    viewport: SMALL,
    proof: onBar('All bookmarks'),
  },
  {
    name: 'bookmarks bar with no bookmarks',
    steps: async (page, mock) => {
      await mock.set('bookmarks', { items: [] });
    },
    proof: 'ori-bookmarks-band >> text="Bookmarks you add appear here"',
  },
  {
    name: 'bookmark tooltip',
    steps: async (page) => {
      await page.locator(onBar('Tide times')).hover();
    },
    proof: 'mat-tooltip-component >> text="tides.example/za/hout-bay"',
  },
  {
    name: 'folder menu open over a web page',
    skip: [...WEB_PAGE, ...MENU],
    steps: async (page, mock) => {
      await mock.invoke('tab:activate', { id: 'mock-2' });
      await page.locator(onBar('Reading')).click();
    },
    proof: 'role=menu >> role=menuitem[name="Later / Lighthouse walks"]',
  },
  {
    name: 'menu of a folder with nothing in it',
    skip: MENU,
    steps: async (page, mock) => {
      const { items } = await mock.slice('bookmarks');
      await mock.set('bookmarks', {
        items: [...items, { id: 'a11y-empty', title: 'Empty folder', children: [] }],
      });
      await page.locator(onBar('Empty folder')).click();
    },
    proof: 'role=menu >> role=menuitem',
  },
  {
    name: '"All bookmarks" menu open',
    skip: MENU,
    viewport: SMALL,
    steps: async (page) => {
      await page.locator(onBar('All bookmarks')).click();
    },
    proof: 'role=menu >> role=menuitem[name="Reading / Signals guide"]',
  },
  {
    name: 'site information for a secure site with saved permissions',
    skip: WEB_PAGE,
    steps: async (page, mock) => {
      await mock.invoke('tab:activate', { id: 'mock-2' });
      await openSiteInfo(page);
    },
    proof: `${dialog('tides.example')} >> role=radiogroup[name="On-device AI"]`,
  },
  {
    name: 'site information for a site with every permission answered',
    skip: WEB_PAGE,
    steps: async (page, mock) => {
      await mock.set('sitePermissions', {
        sites: [
          {
            origin: 'https://tides.example',
            grants: {
              camera: 'block',
              microphone: 'block',
              location: 'allow',
              notifications: 'block',
              clipboard: 'allow',
              'language-model': 'block',
            },
          },
        ],
      });
      await mock.invoke('tab:activate', { id: 'mock-2' });
      await openSiteInfo(page);
    },
    proof: `${dialog('tides.example')} >> role=radiogroup[name="On-device AI"] >> role=radio[name="Block"][checked]`,
  },
  {
    name: 'site information for a connection that is not secure, no saved permissions',
    skip: WEB_PAGE,
    steps: async (page, mock) => {
      await mock.invoke('tab:activate', { id: 'mock-3' });
      await openSiteInfo(page);
    },
    proof: `${dialog('radio.example')} >> text="This site has no saved permissions"`,
  },
  {
    name: 'site information for a local file',
    skip: WEB_PAGE,
    steps: async (page, mock) => {
      await mock.set('sitePermissions', {
        sites: [{ origin: 'file://', grants: { clipboard: 'allow' } }],
      });
      await mock.invoke('nav:go', { id: 'mock-1', url: 'file:///Users/sam/tide-notes.html' });
      await openSiteInfo(page);
    },
    proof: `${dialog('This file')} >> text="These answers apply to every file on this computer."`,
  },
  {
    name: 'site information for an Oriel page',
    steps: async (page) => {
      await openSiteInfo(page);
    },
    proof: `${dialog('Oriel')} >> text="Oriel page"`,
  },
  {
    name: 'site information for a page that did not load',
    steps: async (page, mock) => {
      await mock.invoke('tab:activate', { id: 'mock-2' });
      await mock.patchTab('mock-2', {
        title: TIDES,
        content: {
          kind: 'error',
          code: -105,
          description: 'ERR_NAME_NOT_RESOLVED',
          failedUrl: TIDES,
        },
      });
      await openSiteInfo(page);
    },
    proof: `${dialog('tides.example')} >> text="Not connected"`,
  },
  {
    name: 'site information for a certificate error',
    steps: async (page, mock) => {
      await mock.invoke('tab:activate', { id: 'mock-2' });
      await mock.patchTab('mock-2', {
        title: TIDES,
        content: {
          kind: 'certificate',
          error: 'ERR_CERT_AUTHORITY_INVALID',
          host: 'tides.example',
          failedUrl: TIDES,
          passable: true,
        },
      });
      await openSiteInfo(page);
    },
    proof: `${dialog('tides.example')} >> text="Connection is not secure"`,
  },
  {
    name: 'site information in a small window, scrolling',
    skip: WEB_PAGE,
    viewport: SMALL,
    steps: async (page, mock) => {
      await mock.invoke('tab:activate', { id: 'mock-2' });
      await openSiteInfo(page);
    },
    proof: `${dialog('tides.example')} >> role=radiogroup[name="Location"]`,
  },
];
