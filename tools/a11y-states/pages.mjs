// States of Oriel's own pages for tools/a11y-browser.mjs: history, bookmarks, downloads and settings, each with
// the states that matter (empty, filled, searching, a form with errors, …). How to add a state: tools/README.md.
//
// An Oriel page is a whole document region with its own <main> and <h1>, so its states skip no rule.
// The table is empty until the pages are built. A page's entry will look like this:
//
//   {
//     name: 'settings',
//     steps: async (page, mock) => {
//       await mock.invoke('command:run', { id: 'open.settings' });
//     },
//     proof: 'main:not([hidden]) ori-settings-page h1',
//   },

export const STATES = [];
