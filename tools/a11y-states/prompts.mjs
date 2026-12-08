// States of the questions a page asks and of the window's dialogs for tools/a11y-browser.mjs: the permission,
// sign-in and another-app questions over the page area, and "Clear browsing data".
// How to add a state: tools/README.md.
//
// A question belongs to a tab that shows a web page (mock-2 shows https://tides.example/za/hout-bay). The page
// is then a native view outside this document, so those states skip the two rules that ask for a main landmark
// and a level-one heading. The dialog states open over the New tab page and skip nothing.
//
// The confirmation dialog (shared/confirm.ts) has its state with what opens it: the Downloads page, in
// pages-lists.mjs.

/** While a web page shows, the page is a native view outside this document: no main landmark, no heading. */
const WEB_PAGE = ['landmark-one-main', 'page-has-heading-one'];
/** The smallest window Oriel allows: a question taller than the page area scrolls inside itself. */
const SMALL = { width: 480, height: 360 };
const TAB = 'mock-2';

/** Shows `question(seed)` over the web page of mock-2, as the main process does when a page asks. */
const ask = (question) => async (page, mock) => {
  await mock.invoke('tab:activate', { id: TAB });
  await mock.set('prompts', { prompts: [question(await mock.prompts(TAB))] });
};

/** Opens "Clear browsing data" the way the menu and the shortcut do. */
const clearData = async (page, mock) => {
  await mock.invoke('command:run', { id: 'data.clear' });
  await page.waitForSelector('mat-dialog-container ori-clear-data-dialog');
};

export const STATES = [
  {
    name: 'permission question',
    skip: WEB_PAGE,
    steps: ask(({ permission }) => permission),
    proof: 'ori-permission-prompt mat-checkbox',
  },
  {
    // The question moves towards the start edge instead of being cut off at the end.
    name: 'permission question in the smallest window',
    skip: WEB_PAGE,
    viewport: SMALL,
    steps: ask(({ permission }) => permission),
    proof: 'ori-permission-prompt mat-checkbox',
  },
  {
    // An answer the main process will not keep, as in a private window: there is no "Remember this decision".
    name: 'permission question that cannot be remembered',
    skip: WEB_PAGE,
    steps: ask(({ permission }) => ({
      ...permission,
      permission: 'clipboard',
      rememberable: false,
    })),
    proof: 'ori-permission-prompt:not(:has(mat-checkbox))',
  },
  {
    // A page opened from a file has no host to name, and no answer is kept for it: it is asked each time.
    name: 'permission question from a page opened from a file',
    skip: WEB_PAGE,
    steps: async (page, mock) => {
      await mock.invoke('nav:go', { id: TAB, url: 'file:///Users/sam/tide-notes.html' });
      await ask(({ permission }) => ({ ...permission, origin: 'file://', rememberable: false }))(
        page,
        mock,
      );
    },
    proof: 'ori-permission-prompt:has-text("This file wants to"):not(:has(mat-checkbox))',
  },
  {
    // The one kind that no page of Chromium's asks for: Oriel asks it for the model on this computer.
    name: 'permission question for the AI model on this computer',
    skip: WEB_PAGE,
    steps: ask(({ permission }) => ({ ...permission, permission: 'language-model' })),
    proof: 'ori-permission-prompt:has-text("Use the AI model on this computer")',
  },
  {
    name: 'sign-in question',
    skip: WEB_PAGE,
    steps: ask(({ signIn }) => signIn),
    proof: 'ori-sign-in-prompt:has-text("The site says")',
  },
  {
    name: 'sign-in question from a proxy',
    skip: WEB_PAGE,
    steps: ask(({ signIn }) => ({
      ...signIn,
      host: 'proxy.harbour-office.example:3128',
      realm: 'Harbour office network. Use the name and password the front desk gave you',
      proxy: true,
    })),
    proof: 'ori-sign-in-prompt:has-text("The proxy says")',
  },
  {
    // The server refused the first answer, over a connection that is not encrypted: both notes show.
    name: 'sign-in question after a refused answer, on a connection that is not secure',
    skip: WEB_PAGE,
    steps: ask(({ signIn }) => ({
      ...signIn,
      host: 'router.harbour-office.example:80',
      insecure: true,
      retry: true,
      username: 'keeper',
    })),
    proof: 'ori-sign-in-prompt:has-text("were not accepted"):has-text("is not secure")',
  },
  {
    name: 'sign-in question with a password that is too long',
    skip: WEB_PAGE,
    steps: async (page, mock) => {
      await ask(({ signIn }) => ({ ...signIn, realm: '' }))(page, mock);
      await page.getByLabel('Password').fill('x'.repeat(4097));
      await page.getByRole('button', { name: 'Sign in' }).click();
    },
    proof: 'ori-sign-in-prompt mat-error:has-text("Use a password of 4,096 characters or fewer.")',
  },
  {
    name: 'sign-in question with both fields filled',
    skip: WEB_PAGE,
    steps: async (page, mock) => {
      await ask(({ signIn }) => ({ ...signIn, realm: '' }))(page, mock);
      await page.getByLabel('User name').fill('keeper');
      await page.getByLabel('Password').fill('lighthouse');
    },
    proof: 'ori-sign-in-prompt input[type=password]:focus',
  },
  {
    // The question is taller than the page area and scrolls inside itself.
    name: 'sign-in question in the smallest window',
    skip: WEB_PAGE,
    viewport: SMALL,
    steps: ask(({ signIn }) => signIn),
    proof: 'ori-sign-in-prompt',
  },
  {
    name: 'another-app question',
    skip: WEB_PAGE,
    steps: ask(({ external }) => external),
    proof: 'ori-external-prompt',
  },
  {
    // A long site name and an address cut to a readable length, where both must wrap.
    name: 'another-app question with a long address in the smallest window',
    skip: WEB_PAGE,
    viewport: SMALL,
    steps: ask(({ external }) => ({
      ...external,
      origin: 'https://meetings.a-very-long-subdomain-of-the.harbour-office.example',
      scheme: 'harbourmeet',
      url: 'harbourmeet://join/room/4821-7730-1193?name=Keeper%20of%20the%20light&camera=off&microphone=off&return=https%3A%2F%2Fmeetings.example%2Fdone',
    })),
    proof: 'ori-external-prompt:has-text("…")',
  },
  {
    name: 'clear browsing data',
    steps: clearData,
    proof: 'mat-dialog-container ori-clear-data-dialog',
  },
  {
    name: 'clear browsing data with nothing chosen',
    steps: async (page, mock) => {
      await clearData(page, mock);
      for (const name of ['Browsing history', 'Cookies and site data', 'Cached images and files']) {
        await page.getByRole('checkbox', { name }).uncheck();
      }
    },
    proof: 'mat-dialog-container [role=alert]',
  },
  {
    name: 'clear browsing data with the time range open',
    steps: async (page, mock) => {
      await clearData(page, mock);
      await page.getByRole('combobox', { name: 'Time range' }).click();
    },
    proof: '[role=listbox]',
  },
  {
    // The dialog is taller than the window and scrolls inside itself.
    name: 'clear browsing data in the smallest window',
    viewport: SMALL,
    steps: clearData,
    proof: 'mat-dialog-container ori-clear-data-dialog',
  },
  {
    // Only the content scrolls: the title and the buttons stay in Material's column, in sight.
    name: 'clear browsing data in the smallest window, with its buttons in sight',
    viewport: SMALL,
    steps: async (page, mock) => {
      await clearData(page, mock);
      // Measured once the dialog has grown to its full size.
      await page.waitForSelector('mat-dialog-container.mdc-dialog--open:not(.mdc-dialog--opening)');
      await page
        .locator('mat-dialog-container .mat-mdc-dialog-surface')
        .evaluate((surface) =>
          Promise.all(surface.getAnimations().map(({ finished }) => finished)),
        );
      const { top, bottom } = await page
        .locator('mat-dialog-container mat-dialog-actions')
        .evaluate((actions) => actions.getBoundingClientRect().toJSON());
      if (top < 0 || bottom > SMALL.height) {
        throw new Error(`the dialog's buttons are out of sight, from ${top} to ${bottom}`);
      }
    },
    proof: 'mat-dialog-container mat-dialog-actions button[type=submit]',
  },
  {
    name: 'clear browsing data over a web page',
    skip: WEB_PAGE,
    steps: async (page, mock) => {
      await mock.invoke('tab:activate', { id: TAB });
      await clearData(page, mock);
    },
    proof: 'mat-dialog-container ori-clear-data-dialog',
  },
];
