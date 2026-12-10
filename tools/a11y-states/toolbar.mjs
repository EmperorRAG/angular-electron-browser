// States of the actions at the end of the toolbar (projects/browser/src/app/shell/toolbar-actions) for
// tools/a11y-browser.mjs. How to add a state: tools/README.md.
//
// The mock starts with three tabs: mock-1 is the New tab page and is active, mock-2 shows
// https://tides.example/za/hout-bay (bookmarked in the seed as "Tide times") and mock-3 shows
// http://radio.example/live (not bookmarked). The seed's downloads include one in progress with a known size.
// The translation states set the languages slice and mock-2's translation and pictures themselves.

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

const GERMAN = {
  from: 'de',
  to: 'en',
  sizeBytes: 24_000_000,
  files: { kind: 'ready' },
  always: false,
};
const JAPANESE = {
  from: 'ja',
  to: 'en',
  sizeBytes: 45_905_120,
  files: { kind: 'absent' },
  always: false,
};
/** The picture reader for Japanese, as the mock offers it: not on this computer. */
const READER = { from: 'ja', sizeBytes: 160_458_632, files: { kind: 'absent' } };
const NO_TRANSLATION = {
  phase: 'none',
  from: null,
  to: 'en',
  done: 0,
  total: 0,
  partial: false,
  checked: 0,
  changed: 0,
  problem: null,
};
const NO_PICTURES = {
  phase: 'none',
  from: null,
  done: 0,
  total: 0,
  lines: 0,
  skipped: 0,
  more: false,
  problem: null,
  part: null,
};
/** Japanese and its picture reader, both on this computer. */
const READER_HERE = {
  japanese: { files: { kind: 'ready' } },
  reader: { files: { kind: 'ready' } },
};

/**
 * mock-2 shows a German page whose translation is `translation` and whose pictures are `pictures`. The files of
 * German, Japanese and the picture reader for Japanese are as `german`, `japanese` and `reader` say.
 */
async function translating(
  mock,
  translation,
  { german = {}, japanese = {}, reader = {}, canChange = true, pictures = {} } = {},
) {
  await showWebPage(mock);
  await mock.set('languages', {
    pairs: [
      { ...GERMAN, ...german },
      { ...JAPANESE, ...japanese },
    ],
    readers: [{ ...READER, ...reader }],
    canChange,
  });
  await mock.patchTab('mock-2', {
    translation: { ...NO_TRANSLATION, from: 'de', ...translation },
    pictures: { ...NO_PICTURES, ...pictures },
  });
}

/** The same, with the Translate action's popup open. */
async function translatePopup(page, mock, translation, languages) {
  await translating(mock, translation, languages);
  await action(page, 'Translate this page').click();
}

/** The same for a page whose pictures are `pictures`, and of whose text Oriel offers nothing unless `text`. */
async function picturesPopup(page, mock, pictures, { text, ...languages } = {}) {
  await translatePopup(page, mock, text ?? { phase: 'none', from: null }, {
    ...languages,
    pictures,
  });
}

const TRANSLATE_POPUP = 'role=dialog[name="Translate this page"]';

/**
 * Runs "Translate page…" as the main process does. The action carries the command out once the toolbar has
 * drawn it for the web page, which a command sent the moment the tab changed could reach before.
 */
async function translateCommand(page, mock) {
  await page.locator('ori-translate-action').waitFor({ state: 'attached' });
  await mock.emit('command', { id: 'page.translate', from: 'ui' });
}

/**
 * Every action that can show without a prompt layer: blocked pop-ups, zoom, translation, star, downloads,
 * private label.
 */
async function crowd(mock) {
  await translating(mock, { phase: 'offered' });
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

/** Claude as built in, turned on: it holds `automation` and has no action of its own. */
const CLAUDE_ITEM = {
  id: 'claude',
  name: 'Claude',
  version: '1.0.0',
  author: 'Oriel',
  description:
    'Lets Claude Code, Claude Desktop and other MCP clients see and use Oriel. Part of Oriel, not a product of Anthropic.',
  origin: 'built-in',
  permissions: ['automation', 'interface', 'endpoint'],
  enabled: true,
  switches: [
    { name: 'interface', on: false },
    { name: 'every-site', on: false },
  ],
  sites: 0,
  status: { kind: 'running' },
  action: null,
};
/** A second extension with a view of its own: a line of each tone, two buttons and a badge. */
const NOTES_ITEM = {
  ...CLAUDE_ITEM,
  id: 'notes',
  name: 'Notes',
  author: 'Someone',
  description: 'Keeps notes about pages.',
  permissions: ['interface'],
  switches: [{ name: 'interface', on: false }],
  action: {
    title: 'Notes',
    icon: 'description',
    view: {
      lines: [
        { text: 'Two notes on this site.', tone: 'normal' },
        { text: 'Saved a minute ago.', tone: 'muted' },
        { text: 'One note could not be saved.', tone: 'warning' },
      ],
      buttons: [
        { command: 'open', label: 'Open notes' },
        { command: 'retry', label: 'Save again' },
      ],
      badge: '2',
    },
  },
};
const CLAUDE_HOLDER = { extensionId: 'claude', name: 'Claude' };
const NOTES_HOLDER = { extensionId: 'notes', name: 'Notes' };
const EXTENSIONS_POPUP = 'role=dialog[name="Extensions"]';

/** mock-2's web page shows, with these extensions and this control of the window. */
async function extensionsOver(mock, items, control = {}, locked = null) {
  await showWebPage(mock);
  await mock.set('extensions', { items, locked });
  await mock.set('window', {
    ...(await mock.slice('window')),
    control: { tabs: {}, window: null, stopped: [], ...control },
  });
}

/** The same, with the Extensions popup open. */
async function extensionsPopup(page, mock, items, control, locked) {
  await extensionsOver(mock, items, control, locked);
  await page.locator('ori-toolbar-actions button[aria-label^="Extensions"]').click();
  await page.getByRole('dialog', { name: 'Extensions' }).waitFor();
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
    // The narrowest window: the word "Private", the Downloads button and the zoom button make room. The
    // Translate button stays.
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
    name: 'translate popup, offered, the language is here',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) => translatePopup(page, mock, { phase: 'offered' }),
    // Focus moved into the popup, onto "Translate".
    proof: `${TRANSLATE_POPUP} >> button:focus >> text="Translate"`,
  },
  {
    name: 'translate popup, offered, the language is not here',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      translatePopup(page, mock, { phase: 'offered' }, { german: { files: { kind: 'absent' } } }),
    proof: `${TRANSLATE_POPUP} >> role=button[name="Download German (24 MB) and translate"s]`,
  },
  {
    // A private window: no control, and focus on the heading.
    name: 'translate popup, offered, the language is not here, private window',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) => {
      await makePrivate(mock);
      await translatePopup(
        page,
        mock,
        { phase: 'offered' },
        { german: { files: { kind: 'absent' } }, canChange: false },
      );
    },
    proof: `${TRANSLATE_POPUP} >> h2:focus`,
  },
  {
    name: 'translate popup, fetching',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      translatePopup(
        page,
        mock,
        { phase: 'fetching' },
        { german: { files: { kind: 'downloading', receivedBytes: 6_000_000 } } },
      ),
    proof: `${TRANSLATE_POPUP} >> role=progressbar[name="Downloading German"]`,
  },
  {
    name: 'translate popup, working',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      translatePopup(page, mock, { phase: 'working', done: 12, total: 40 }),
    proof: `${TRANSLATE_POPUP} >> text=Translating… 12 of 40`,
  },
  {
    // Every line the state can have, and the checkbox ticked.
    name: 'translate popup, translated, partly and checked',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      translatePopup(
        page,
        mock,
        { phase: 'translated', done: 40, total: 40, partial: true, checked: 5, changed: 2 },
        { german: { always: true } },
      ),
    proof: `${TRANSLATE_POPUP} >> role=checkbox[name="Always translate German"][checked]`,
  },
  {
    name: 'translate popup, failed: files',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      translatePopup(
        page,
        mock,
        { phase: 'failed', problem: 'files' },
        { german: { files: { kind: 'failed', reason: 'network' } } },
      ),
    proof: `${TRANSLATE_POPUP} >> text=German could not be downloaded.`,
  },
  {
    // The server would not give the files: the line says why, and "Try again" stays.
    name: 'translate popup, failed: files, refused by the server',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      translatePopup(
        page,
        mock,
        { phase: 'failed', problem: 'files' },
        { german: { files: { kind: 'failed', reason: 'refused' } } },
      ),
    proof: `${TRANSLATE_POPUP} >> text="German could not be downloaded. The server would not give the files."`,
  },
  {
    name: 'translate popup, failed: engine',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) => translatePopup(page, mock, { phase: 'failed', problem: 'engine' }),
    proof: `${TRANSLATE_POPUP} >> text=The translation stopped.`,
  },
  {
    name: 'translate popup, failed: page',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) => translatePopup(page, mock, { phase: 'failed', problem: 'page' }),
    proof: `${TRANSLATE_POPUP} >> text=This page could not be translated.`,
  },
  {
    name: 'translate popup, failed: site',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) => translatePopup(page, mock, { phase: 'failed', problem: 'site' }),
    proof: `${TRANSLATE_POPUP} >> text=Translation stopped twice on this site.`,
  },
  {
    // Oriel cannot tell the page's language: "Translate page…" opens the popup all the same.
    name: 'translate popup, opened by its command where nothing is offered',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) => {
      await translating(mock, { phase: 'none', from: null });
      await translateCommand(page, mock);
    },
    proof: `${TRANSLATE_POPUP} >> role=button[name="Translate from Japanese"]`,
  },
  {
    // Oriel keeps nothing on disk, in a window that is not private: no control, and focus on the heading.
    name: 'translate popup, offered, the language is not here, Oriel cannot save files',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      translatePopup(
        page,
        mock,
        { phase: 'offered' },
        { german: { files: { kind: 'absent' } }, canChange: false },
      ),
    proof: `${TRANSLATE_POPUP} >> text=Oriel cannot save files now, so it downloads nothing.`,
  },
  {
    // A download that may not be fetched again: no "Try again".
    name: 'translate popup, failed: files, private window',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) => {
      await makePrivate(mock);
      await translatePopup(
        page,
        mock,
        { phase: 'failed', problem: 'files' },
        { german: { files: { kind: 'absent' } }, canChange: false },
      );
    },
    proof: `${TRANSLATE_POPUP} >> text=German is not on this computer. A private window downloads nothing.`,
  },
  {
    // No language is here, and a private window fetches none: the popup says so, and offers nothing.
    name: 'translate popup, opened by its command, no language here, private window',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) => {
      await makePrivate(mock);
      await translating(
        mock,
        { phase: 'none', from: null },
        { german: { files: { kind: 'absent' } }, canChange: false },
      );
      await translateCommand(page, mock);
    },
    proof: `${TRANSLATE_POPUP} >> text=None of the languages Oriel translates is on this computer.`,
  },
  // The popup's part for the text in pictures, one state for each row of the plan's Appendix B.
  {
    // Oriel offers nothing for the page's text, and has read its pictures: the button shows all the same.
    name: 'actions over a page whose pictures were read',
    skip: WEB_PAGE,
    steps: async (page, mock) =>
      translating(
        mock,
        { phase: 'none', from: null },
        { pictures: { phase: 'done', from: 'ja', done: 2, total: 2, lines: 5 } },
      ),
    proof: 'ori-toolbar-actions button[aria-label="Translate this page"]',
  },
  {
    name: 'translate popup, pictures: the reader and the language are here',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) => translatePopup(page, mock, { phase: 'offered' }, READER_HERE),
    proof: `${TRANSLATE_POPUP} >> role=button[name="Translate pictures from Japanese"s]`,
  },
  {
    // Oriel cannot tell the page's language: "Translate page…" opens the popup, which offers the pictures too.
    name: 'translate popup, pictures: the reader is not here',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) => {
      await translating(
        mock,
        { phase: 'none', from: null },
        { japanese: { files: { kind: 'ready' } } },
      );
      await translateCommand(page, mock);
    },
    proof: `${TRANSLATE_POPUP} >> role=button[name="Download the picture reader for Japanese (160.5 MB) and translate pictures"s]`,
  },
  {
    // The reader is here and the language is not: the button names the language alone, and its size.
    name: 'translate popup, pictures: the language is not here',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      translatePopup(page, mock, { phase: 'offered' }, { reader: { files: { kind: 'ready' } } }),
    proof: `${TRANSLATE_POPUP} >> role=button[name="Download Japanese (45.9 MB) and translate pictures"s]`,
  },
  {
    // Neither is here: one button names both, and the size of both.
    name: 'translate popup, pictures: neither the language nor the reader is here',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) => translatePopup(page, mock, { phase: 'offered' }),
    proof: `${TRANSLATE_POPUP} >> role=button[name="Download Japanese and its picture reader (206.4 MB) and translate pictures"s]`,
  },
  {
    // Neither is here, in a private window: the line names the language, which main would fetch first.
    name: 'translate popup, pictures: neither is here, private window',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) => {
      await makePrivate(mock);
      await picturesPopup(
        page,
        mock,
        { phase: 'failed', from: 'ja', problem: 'files', part: 'language' },
        { canChange: false },
      );
    },
    proof: `${TRANSLATE_POPUP} >> text=Pictures in Japanese cannot be read here: Japanese is not on this computer. A private window downloads nothing.`,
  },
  {
    // No control at all, and focus on the heading.
    name: 'translate popup, pictures: the reader is not here, private window',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) => {
      await makePrivate(mock);
      await translatePopup(
        page,
        mock,
        { phase: 'failed', problem: 'page' },
        { japanese: { files: { kind: 'ready' } }, canChange: false },
      );
    },
    proof: `${TRANSLATE_POPUP} >> text=Pictures in Japanese cannot be read here: the picture reader is not on this computer. A private window downloads nothing.`,
  },
  {
    name: 'translate popup, pictures: the reader is not here, Oriel cannot save files',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      translatePopup(page, mock, { phase: 'offered' }, { canChange: false }),
    proof: `${TRANSLATE_POPUP} >> text=Oriel cannot save files on this computer.`,
  },
  {
    name: 'translate popup, pictures: fetching',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      picturesPopup(
        page,
        mock,
        { phase: 'fetching', from: 'ja', part: 'reader' },
        {
          japanese: { files: { kind: 'ready' } },
          reader: { files: { kind: 'downloading', receivedBytes: 40_114_658 } },
        },
      ),
    proof: `${TRANSLATE_POPUP} >> role=progressbar[name="Downloading the picture reader for Japanese"]`,
  },
  {
    // The language's files come first, and the line says that the reader's come next.
    name: 'translate popup, pictures: fetching the language, the reader next',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      picturesPopup(
        page,
        mock,
        { phase: 'fetching', from: 'ja', part: 'language' },
        { japanese: { files: { kind: 'downloading', receivedBytes: 9_000_000 } } },
      ),
    proof: `${TRANSLATE_POPUP} >> text="Downloading Japanese… The picture reader for Japanese comes next."`,
  },
  {
    // Two downloads at once, each with a bar of its own name.
    name: 'translate popup, the text and the pictures fetching',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      picturesPopup(
        page,
        mock,
        { phase: 'fetching', from: 'ja' },
        {
          text: { phase: 'fetching' },
          german: { files: { kind: 'downloading', receivedBytes: 6_000_000 } },
          japanese: { files: { kind: 'ready' } },
          reader: { files: { kind: 'downloading', receivedBytes: 40_114_658 } },
        },
      ),
    proof: `${TRANSLATE_POPUP} >> role=progressbar[name="Downloading German"]`,
  },
  {
    name: 'translate popup, pictures: working',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      picturesPopup(page, mock, { phase: 'working', from: 'ja', done: 3, total: 12 }, READER_HERE),
    proof: `${TRANSLATE_POPUP} >> text="Reading picture 4 of 12…"`,
  },
  {
    // The page's text is translated too: "Show original" once, in the part above.
    name: 'translate popup, pictures: working, the text translated',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      picturesPopup(
        page,
        mock,
        { phase: 'working', from: 'ja', done: 3, total: 12 },
        { ...READER_HERE, text: { phase: 'translated', done: 40, total: 40 } },
      ),
    proof: `${TRANSLATE_POPUP} >> text=Translated from German.`,
  },
  {
    // Every line the state can have.
    name: 'translate popup, pictures: done, some not read, more to read',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      picturesPopup(
        page,
        mock,
        { phase: 'done', from: 'ja', done: 24, total: 24, lines: 30, skipped: 2, more: true },
        READER_HERE,
      ),
    proof: `${TRANSLATE_POPUP} >> text=This page has more pictures. Press again to read the next ones.`,
  },
  {
    name: 'translate popup, pictures: done, none found',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      picturesPopup(page, mock, { phase: 'done', from: 'ja' }, READER_HERE),
    proof: `${TRANSLATE_POPUP} >> text="Oriel found no pictures to read on this page. If some are still loading, press again."`,
  },
  {
    // An earlier run's lines still show: "Show original" with the offer to read again.
    name: 'translate popup, pictures: done, no more found',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      picturesPopup(page, mock, { phase: 'done', from: 'ja', lines: 17 }, READER_HERE),
    proof: `${TRANSLATE_POPUP} >> text="Oriel found no more pictures to read. 17 lines are translated on this page."`,
  },
  {
    name: 'translate popup, pictures failed: files',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      picturesPopup(
        page,
        mock,
        { phase: 'failed', from: 'ja', problem: 'files', part: 'reader' },
        {
          japanese: { files: { kind: 'ready' } },
          reader: { files: { kind: 'failed', reason: 'network' } },
        },
      ),
    proof: `${TRANSLATE_POPUP} >> text="The picture reader for Japanese could not be downloaded. The connection was lost."`,
  },
  {
    name: 'translate popup, pictures failed: files of the reader, refused by the server',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      picturesPopup(
        page,
        mock,
        { phase: 'failed', from: 'ja', problem: 'files', part: 'reader' },
        {
          japanese: { files: { kind: 'ready' } },
          reader: { files: { kind: 'failed', reason: 'refused' } },
        },
      ),
    proof: `${TRANSLATE_POPUP} >> text="The picture reader for Japanese could not be downloaded. The server would not give the files."`,
  },
  {
    // The language's files come first: where they failed, the line names the language.
    name: 'translate popup, pictures failed: files of the language',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      picturesPopup(
        page,
        mock,
        { phase: 'failed', from: 'ja', problem: 'files', part: 'language' },
        { japanese: { files: { kind: 'failed', reason: 'network' } } },
      ),
    proof: `${TRANSLATE_POPUP} >> text="Japanese could not be downloaded. The connection was lost."`,
  },
  {
    name: 'translate popup, pictures failed: reader',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      picturesPopup(page, mock, { phase: 'failed', from: 'ja', problem: 'reader' }, READER_HERE),
    proof: `${TRANSLATE_POPUP} >> text=Reading the pictures stopped.`,
  },
  {
    name: 'translate popup, pictures failed: engine',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      picturesPopup(page, mock, { phase: 'failed', from: 'ja', problem: 'engine' }, READER_HERE),
    proof: `${TRANSLATE_POPUP} >> text=Translating the pictures stopped.`,
  },
  {
    name: 'translate popup, pictures failed: page',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      picturesPopup(page, mock, { phase: 'failed', from: 'ja', problem: 'page' }, READER_HERE),
    proof: `${TRANSLATE_POPUP} >> text=This page's pictures could not be read.`,
  },
  {
    name: 'translate popup, pictures failed: site',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      picturesPopup(page, mock, { phase: 'failed', from: 'ja', problem: 'site' }, READER_HERE),
    proof: `${TRANSLATE_POPUP} >> text=Translating pictures stopped twice on this site.`,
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
    // Over a translated page, "Show original" is enabled.
    name: 'Oriel menu over a translated page',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) => {
      await translating(mock, { phase: 'translated', done: 40, total: 40 });
      await action(page, 'Oriel menu').click();
    },
    proof: 'role=menu[name="Oriel menu"] >> role=menuitem[name="Show original"][disabled=false]',
  },
  {
    // Print, Find in page, Translate page…, Show original and Reopen closed tab are disabled here.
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
  {
    // Claude can be handed the tab on show; Notes shows a view of each tone, its buttons and a badge.
    name: 'extensions: popup on a web page with two sections',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) => extensionsPopup(page, mock, [CLAUDE_ITEM, NOTES_ITEM]),
    proof: `${EXTENSIONS_POPUP} >> role=button[name="Let Claude use this tab"]`,
  },
  {
    // Claude as main publishes it between turning on and the first program: its view has no lines and no
    // buttons, and the popup draws no box for it.
    name: 'extensions: popup, Claude on before a program connects',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      extensionsPopup(page, mock, [
        {
          ...CLAUDE_ITEM,
          action: {
            title: 'Claude',
            icon: 'neurology',
            view: { lines: [], buttons: [], badge: null },
          },
        },
      ]),
    proof:
      `${EXTENSIONS_POPUP} >> section[data-ori-entry="claude"]:not(:has(.extensions__view))` +
      ' >> role=button[name="Let Claude use this tab"]',
  },
  {
    name: 'extensions: popup, Claude using two tabs and the window',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      extensionsPopup(page, mock, [CLAUDE_ITEM], {
        tabs: {
          'mock-2': { holder: CLAUDE_HOLDER, how: 'handed', acting: true },
          'mock-3': { holder: CLAUDE_HOLDER, how: 'opened', acting: false },
        },
        window: CLAUDE_HOLDER,
      }),
    proof: `${EXTENSIONS_POPUP} >> text=Claude is using 2 tabs`,
  },
  {
    name: 'extensions: popup, Claude stopped',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      extensionsPopup(page, mock, [CLAUDE_ITEM], { stopped: [CLAUDE_HOLDER] }),
    proof: `${EXTENSIONS_POPUP} >> role=button[name="Let Claude continue"]`,
  },
  {
    // An extension controls the window: neither "Let Claude use this tab" nor "Let Claude continue".
    name: 'extensions: popup in a window an extension controls',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) =>
      extensionsPopup(
        page,
        mock,
        [CLAUDE_ITEM, NOTES_ITEM],
        { window: NOTES_HOLDER, stopped: [CLAUDE_HOLDER] },
        'controlled',
      ),
    proof: `${EXTENSIONS_POPUP} >> text=Claude was stopped.`,
  },
  {
    // The narrowest window: the Extensions button in use, with its mark, beside the address bar. The bookmark
    // star and the Downloads button (the seed's download in progress) still fit, so nothing makes room. The name
    // sets the extension's name apart (U+2068 … U+2069).
    name: 'extensions: the button in use, narrowest window',
    skip: WEB_PAGE,
    viewport: { width: 480, height: 360 },
    steps: async (page, mock) =>
      extensionsOver(mock, [CLAUDE_ITEM], {
        tabs: { 'mock-2': { holder: CLAUDE_HOLDER, how: 'opened', acting: true } },
      }),
    proof:
      'ori-nav-toolbar:has(ori-omnibox [role="combobox"][aria-label="Address and search bar"])' +
      ' ori-toolbar-actions button[aria-label="Extensions, \u2068Claude\u2069 is using 1 tab"]:has(+ .extensions__mark)',
  },
  {
    name: 'extensions: Oriel menu while a tab is under control',
    skip: OVER_WEB_PAGE,
    steps: async (page, mock) => {
      await extensionsOver(mock, [CLAUDE_ITEM], {
        tabs: { 'mock-2': { holder: CLAUDE_HOLDER, how: 'opened', acting: false } },
      });
      await action(page, 'Oriel menu').click();
    },
    proof: `role=menu[name="Oriel menu"] >> role=menuitem[name="Stop extensions’ control"]`,
  },
];
