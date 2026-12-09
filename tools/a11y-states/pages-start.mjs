// States of the New tab page, the History page and the three states a web page can end in (it could not load,
// its certificate is wrong, its process stopped), for tools/a11y-browser.mjs. shell.mjs has one state each for
// the New tab page and the three states; these are the others. How to add a state: tools/README.md.
//
// The mock starts with three tabs: mock-1 is the New tab page and is active, mock-2 shows
// https://tides.example/za/hout-bay and mock-3 shows http://radio.example/live. Its history holds twelve
// visits and its bookmarks bar three bookmarks and a folder (projects/browser/src/app/mock/mock-seed.ts).

const PAGE_URL = 'https://tides.example/za/hout-bay';
const NEW_TAB = 'main:not([hidden]) ori-new-tab-page';
const HISTORY = 'main:not([hidden]) ori-history-page';
const LOAD_ERROR = 'main:not([hidden]) ori-load-error';
const CERTIFICATE_ERROR = 'main:not([hidden]) ori-certificate-error';
const SMALL = { width: 480, height: 360 };

/** Opens the History page in a tab of its own, as the menu and the shortcut do, and waits until it is drawn. */
async function openHistory(page, mock) {
  await mock.invoke('command:run', { id: 'open.history' });
  await page.waitForSelector(`${HISTORY} h1`);
}

/** Empties the history, as "Clear browsing data" would. */
async function forgetVisits(page) {
  await page.evaluate(async () => {
    const { entries } = await globalThis.__orielMock.invoke('history:query', {
      text: '',
      limit: 200,
    });
    await globalThis.__orielMock.invoke('history:remove', {
      ids: entries.map((entry) => entry.id),
    });
  });
}

/** Visits `count` more pages in the third tab, so that the history is longer than one page of a hundred. */
async function visitMore(page, count) {
  await page.evaluate(async (pages) => {
    for (let index = 1; index <= pages; index++) {
      await globalThis.__orielMock.invoke('nav:go', {
        id: 'mock-3',
        url: `https://walks.example/lighthouses/${index}`,
      });
    }
  }, count);
}

/**
 * Makes the mock main process answer a request for visits the way `answer` says: 'never' leaves the page
 * waiting, 'fail' rejects, as a database that cannot be read does.
 */
async function answerHistory(page, answer) {
  await page.evaluate((how) => {
    const mock = globalThis.__orielMock;
    const invoke = mock.invoke;
    mock.invoke = (channel, ...args) => {
      if (channel !== 'history:query') {
        return invoke(channel, ...args);
      }
      return how === 'fail'
        ? Promise.reject(new Error('history:query failed'))
        : new Promise(() => {});
    };
  }, answer);
}

/** Ticks the checkbox of a visit on the History page. `row` counts from 0, the newest visit. */
async function selectVisit(page, row) {
  const checkboxes = page.getByRole('checkbox', { name: /^Select / });
  await checkboxes.nth(row).check();
}

async function setPrivate(mock) {
  await mock.set('window', { ...(await mock.slice('window')), private: true });
}

/** Shows mock-2 with a page that could not be loaded: what the main process publishes on did-fail-load. */
async function failLoad(mock, code, description) {
  await mock.invoke('tab:activate', { id: 'mock-2' });
  await mock.patchTab('mock-2', {
    title: PAGE_URL,
    content: { kind: 'error', code, description, failedUrl: PAGE_URL },
  });
}

/** `passable: false` is a problem nobody may pass, such as a certificate that was revoked. */
async function failCertificate(mock, error = 'ERR_CERT_AUTHORITY_INVALID', passable = true) {
  await mock.invoke('tab:activate', { id: 'mock-2' });
  await mock.patchTab('mock-2', {
    title: PAGE_URL,
    content: { kind: 'certificate', error, host: 'tides.example', failedUrl: PAGE_URL, passable },
  });
}

export const STATES = [
  {
    name: 'new tab page with sites and bookmarks',
    proof: `${NEW_TAB} h2:text-is("Most visited")`,
  },
  {
    name: 'new tab page with sites and bookmarks, small window',
    viewport: SMALL,
    proof: `${NEW_TAB} h2:text-is("Bookmarks")`,
  },
  {
    // A pressed tile is darker than a resting one, and its address is judged on it.
    name: 'new tab page with a tile pressed',
    steps: async (page) => {
      await page.locator(`${NEW_TAB} .new-tab__tile`).first().hover();
      await page.mouse.down();
    },
    proof: `${NEW_TAB} .new-tab__tile:active`,
  },
  {
    name: 'new tab page with nothing to show',
    steps: async (page, mock) => {
      await mock.set('bookmarks', { items: [] });
      await forgetVisits(page);
    },
    proof: `${NEW_TAB} h2:text-is("Welcome to Oriel")`,
  },
  {
    name: 'new tab page in a private window',
    steps: async (page, mock) => {
      await setPrivate(mock);
    },
    proof: `${NEW_TAB} h2:text-is("You’re in a private window")`,
  },

  {
    name: 'history page',
    steps: openHistory,
    proof: `${HISTORY} h2:text-is("Today")`,
  },
  {
    name: 'history page, small window',
    viewport: SMALL,
    steps: openHistory,
    proof: `${HISTORY} h2:text-is("Today")`,
  },
  {
    name: 'history page, search with results',
    steps: async (page, mock) => {
      await openHistory(page, mock);
      await page.getByRole('searchbox', { name: 'Search history' }).fill('tide');
    },
    proof: `${HISTORY} [role=status]:text-is("3 results for “tide”")`,
  },
  {
    name: 'history page, search without results',
    steps: async (page, mock) => {
      await openHistory(page, mock);
      await page.getByRole('searchbox', { name: 'Search history' }).fill('zebra');
    },
    proof: `${HISTORY} .page-empty:text-is("No history matches “zebra”")`,
  },
  {
    name: 'history page, no history',
    steps: async (page, mock) => {
      await forgetVisits(page);
      await openHistory(page, mock);
    },
    proof: `${HISTORY} .page-empty:text-is("Pages you visit appear here")`,
  },
  {
    name: 'history page in a private window',
    steps: async (page, mock) => {
      await setPrivate(mock);
      await forgetVisits(page);
      await openHistory(page, mock);
    },
    proof: `${HISTORY} .page-empty:text-is("Oriel keeps no history in a private window")`,
  },
  {
    name: 'history page, more to load',
    steps: async (page, mock) => {
      await visitMore(page, 120);
      await openHistory(page, mock);
    },
    // The button's text sits in a span of Material's, so the button holds it without being the text itself.
    proof: `${HISTORY} button:has-text("Load more")`,
  },
  {
    name: 'history page, visits selected',
    steps: async (page, mock) => {
      await openHistory(page, mock);
      await selectVisit(page, 0);
      await selectVisit(page, 1);
    },
    proof: `${HISTORY} [role=status]:text-is("2 selected")`,
  },
  {
    name: 'history page, visits selected, small window',
    viewport: SMALL,
    steps: async (page, mock) => {
      await openHistory(page, mock);
      await selectVisit(page, 0);
    },
    proof: `${HISTORY} button:has-text("Remove selected")`,
  },
  {
    name: 'history page, loading',
    steps: async (page, mock) => {
      await answerHistory(page, 'never');
      await openHistory(page, mock);
    },
    proof: `${HISTORY} p:text-is("Loading history…")`,
  },
  {
    name: 'history page, could not be loaded',
    steps: async (page, mock) => {
      await answerHistory(page, 'fail');
      await openHistory(page, mock);
    },
    proof: `${HISTORY} [role=alert]`,
  },
  {
    // The visits on show stay; the failure and "Try again" take the place of "Load more" under them.
    name: 'history page, loading more failed',
    steps: async (page, mock) => {
      await visitMore(page, 120);
      await openHistory(page, mock);
      await answerHistory(page, 'fail');
      await page.getByRole('button', { name: 'Load more' }).click();
    },
    proof: `${HISTORY}:has(section) [role=alert]`,
  },

  {
    name: 'load error, offline',
    steps: async (page, mock) => {
      await failLoad(mock, -106, 'ERR_INTERNET_DISCONNECTED');
    },
    proof: `${LOAD_ERROR} h1:text-is("You’re offline")`,
  },
  {
    name: 'load error, timed out',
    steps: async (page, mock) => {
      await failLoad(mock, -118, 'ERR_CONNECTION_TIMED_OUT');
    },
    proof: `${LOAD_ERROR} h1:text-is("This site took too long to respond")`,
  },
  {
    name: 'load error, cannot be reached, small window',
    viewport: SMALL,
    steps: async (page, mock) => {
      await failLoad(mock, -102, 'ERR_CONNECTION_REFUSED');
    },
    proof: `${LOAD_ERROR} h1:text-is("This site can’t be reached")`,
  },
  {
    name: 'certificate error, Advanced open',
    steps: async (page, mock) => {
      await failCertificate(mock);
      await page.getByRole('button', { name: 'Advanced' }).click();
    },
    proof: `${CERTIFICATE_ERROR} [role=region] button`,
  },
  {
    name: 'certificate error, Advanced open, small window',
    viewport: SMALL,
    steps: async (page, mock) => {
      await failCertificate(mock);
      await page.getByRole('button', { name: 'Advanced' }).click();
    },
    proof: `${CERTIFICATE_ERROR} [role=region] button`,
  },
  {
    name: 'certificate error that cannot be passed, Advanced open',
    steps: async (page, mock) => {
      await failCertificate(mock, 'ERR_CERT_REVOKED', false);
      await page.getByRole('button', { name: 'Advanced' }).click();
    },
    proof: `${CERTIFICATE_ERROR} [role=region] p:has-text("You cannot continue to")`,
  },
  {
    name: 'crashed tab, out of memory',
    steps: async (page, mock) => {
      await mock.invoke('tab:activate', { id: 'mock-2' });
      await mock.patchTab('mock-2', { crashed: true, content: { kind: 'crashed', reason: 'oom' } });
    },
    proof:
      'main:not([hidden]) ori-crashed p:text-is("The page ran out of memory. Reload it to carry on.")',
  },
];
