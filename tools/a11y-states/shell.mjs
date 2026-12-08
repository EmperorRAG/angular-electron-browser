// States of the window's shell for tools/a11y-browser.mjs: the chrome, and what the page area shows under it.
// The gate opens the app once for each state and theme, runs `steps`, waits for `proof` and runs axe.
// How to add a state: tools/README.md.
//
// The mock starts with three tabs: mock-1 is the New tab page and is active, mock-2 shows
// https://tides.example/za/hout-bay and mock-3 shows http://radio.example/live.

/** While a web page shows, the page is a native view outside this document: no main landmark, no heading. */
const WEB_PAGE = ['landmark-one-main', 'page-has-heading-one'];
const PAGE_URL = 'https://tides.example/za/hout-bay';

export const STATES = [
  {
    name: 'web tab active',
    skip: WEB_PAGE,
    steps: async (page, mock) => {
      await mock.invoke('tab:activate', { id: 'mock-2' });
    },
    proof: 'role=region[name="Page content"]',
  },
  {
    // The list of suggestions hangs from the address bar, over the page area.
    name: 'address bar suggestions',
    skip: WEB_PAGE,
    steps: async (page, mock) => {
      await mock.invoke('tab:activate', { id: 'mock-2' });
      await page.getByRole('combobox', { name: 'Address and search bar' }).fill('tide');
    },
    proof: 'ori-omnibox [role="option"]',
  },
  {
    // Another tab is open on what is typed: "Switch to tab", highlighted.
    name: 'address bar tab suggestion',
    skip: WEB_PAGE,
    steps: async (page, mock) => {
      await mock.invoke('tab:activate', { id: 'mock-2' });
      const field = page.getByRole('combobox', { name: 'Address and search bar' });
      await field.fill('radio');
      // The history arrives a moment after the field takes focus, and the list grows with it.
      const row = page.locator('ori-omnibox .ori-omnibox__option--tab');
      await row.waitFor();
      await page.waitForTimeout(300);
      // Down the list to the tab's row: the search and the seed's bookmark come first.
      for (let step = 0; step < 8 && (await row.getAttribute('data-active')) !== 'true'; step++) {
        const before = await field.getAttribute('aria-activedescendant');
        await page.keyboard.press('ArrowDown');
        await page.waitForFunction(
          (id) =>
            document
              .querySelector('ori-omnibox [role=combobox]')
              ?.getAttribute('aria-activedescendant') !== id,
          before,
          { timeout: 1000 },
        );
      }
    },
    proof: 'ori-omnibox .ori-omnibox__option--tab[data-active="true"]',
  },
  {
    name: 'new tab page',
    proof: 'main:not([hidden]) ori-new-tab-page h1',
  },
  {
    // What the main process publishes when a page cannot be loaded (did-fail-load).
    name: 'load error',
    steps: async (page, mock) => {
      await mock.invoke('tab:activate', { id: 'mock-2' });
      await mock.patchTab('mock-2', {
        title: PAGE_URL,
        content: {
          kind: 'error',
          code: -105,
          description: 'ERR_NAME_NOT_RESOLVED',
          failedUrl: PAGE_URL,
        },
      });
    },
    proof: 'main:not([hidden]) ori-load-error h1',
  },
  {
    name: 'certificate error',
    steps: async (page, mock) => {
      await mock.invoke('tab:activate', { id: 'mock-2' });
      await mock.patchTab('mock-2', {
        title: PAGE_URL,
        content: {
          kind: 'certificate',
          error: 'ERR_CERT_AUTHORITY_INVALID',
          host: 'tides.example',
          failedUrl: PAGE_URL,
          passable: true,
        },
      });
    },
    proof: 'main:not([hidden]) ori-certificate-error h1',
  },
  {
    // What the main process publishes when a page's process stops (render-process-gone).
    name: 'crashed tab',
    steps: async (page, mock) => {
      await mock.invoke('tab:activate', { id: 'mock-2' });
      await mock.patchTab('mock-2', {
        crashed: true,
        content: { kind: 'crashed', reason: 'crashed' },
      });
    },
    proof: 'main:not([hidden]) ori-crashed h1',
  },
  {
    // A page has the whole screen. The main process tells the UI whose page it is and makes the UI's view as
    // small as the notice of it (`noticeBounds` in electron/main/windows/layout.ts): the notice is then all the
    // UI draws, and the window's own parts are neither shown nor within reach.
    name: 'notice that a page has the whole screen',
    skip: WEB_PAGE,
    steps: async (page, mock) => {
      await mock.invoke('tab:activate', { id: 'mock-2' });
      await mock.set('window', {
        ...(await mock.slice('window')),
        pageFullscreen: true,
        fullscreenNotice: { origin: 'https://tides.example' },
        viewChange: 1,
      });
      await page.setViewportSize({ width: 560, height: 64 });
    },
    proof: 'ori-fullscreen-notice [role="status"] p',
  },
];
