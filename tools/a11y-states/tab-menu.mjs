// The tab strip's menu (projects/oriel-ui/src/lib/tab-strip) for tools/a11y-browser.mjs. How to add a state:
// tools/README.md, where this table is the worked example.
//
// The mock starts with three tabs: mock-1 is the New tab page and is active, mock-2 shows
// https://tides.example/za/hout-bay and mock-3 shows http://radio.example/live, so its tab is named
// "radio.example". The seed shows the bookmarks bar, so the menu opens below it.

/** A web page shows, and the menu is an overlay outside every landmark. */
const OVER_WEB_PAGE = ['landmark-one-main', 'page-has-heading-one', 'region'];

export const STATES = [
  {
    name: 'tab menu open over a web page',
    skip: OVER_WEB_PAGE,
    viewport: { width: 1024, height: 640 },
    steps: async (page, mock) => {
      await mock.invoke('tab:activate', { id: 'mock-2' });
      await page
        .getByRole('tab', { name: 'radio.example', exact: true })
        .click({ button: 'right' });
    },
    // The tab's own menu, for the last tab: it cannot move right.
    proof: '.ori-tab-menu[role=menu] >> role=menuitem[name="Move tab right"][disabled]',
  },
];
