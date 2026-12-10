// States of the band that says which extension controls a tab or the window, for tools/a11y-browser.mjs. How to
// add a state: tools/README.md.
//
// The mock starts with three tabs: mock-1 is the New tab page and is active, mock-2 shows
// https://tides.example/za/hout-bay and mock-3 shows http://radio.example/live. Each state says what main
// would say of the window's control (`WindowState.control`), through the mock's window slice.

/** While a web page shows, the page is a native view outside this document: no main landmark, no heading. */
const WEB_PAGE = ['landmark-one-main', 'page-has-heading-one'];
/** The window's minimum size. */
const SMALLEST = { width: 480, height: 360 };
const CLAUDE = { extensionId: 'claude', name: 'Claude' };
const HELPER = { extensionId: 'tide-helper', name: 'Tide helper for Hout Bay and the Sentinel' };

/** Says what main says of the window's control. */
async function control(mock, { tabs = {}, window = null, stopped = [] }) {
  const state = await mock.slice('window');
  await mock.set('window', { ...state, control: { tabs, window, stopped } });
}

export const STATES = [
  {
    name: 'control band, a tab an extension opened',
    skip: WEB_PAGE,
    steps: async (page, mock) => {
      await mock.invoke('tab:activate', { id: 'mock-2' });
      await control(mock, { tabs: { 'mock-2': { holder: CLAUDE, how: 'opened', acting: true } } });
    },
    proof:
      'ori-control-band[data-ori-pane="control"] .control-band__sentence:text-is("Claude is controlling this tab.")',
  },
  {
    name: 'control band, a tab the person handed over',
    skip: WEB_PAGE,
    steps: async (page, mock) => {
      await mock.invoke('tab:activate', { id: 'mock-2' });
      await control(mock, { tabs: { 'mock-2': { holder: CLAUDE, how: 'handed', acting: false } } });
    },
    proof:
      'ori-control-band[data-ori-pane="control"] button .mdc-button__label:text-is("Take back")',
  },
  {
    // Two rows: the window's Stop, and the handed tab's Take back. Over the New tab page, which has its main
    // landmark and its heading, so nothing is skipped.
    name: 'control band, the window and a handed tab',
    steps: async (page, mock) => {
      await control(mock, {
        window: CLAUDE,
        tabs: { 'mock-1': { holder: CLAUDE, how: 'handed', acting: false } },
      });
    },
    proof:
      'ori-control-band[data-ori-pane="control"]:has(.mdc-button__label:text-is("Stop")) .mdc-button__label:text-is("Take back")',
  },
  {
    // The window and a tab of another extension with a long name, in the smallest window: the sentences wrap
    // beside their buttons, and nothing is cut.
    name: 'control band, the window at the smallest window',
    skip: WEB_PAGE,
    viewport: SMALLEST,
    steps: async (page, mock) => {
      await mock.invoke('tab:activate', { id: 'mock-2' });
      await control(mock, {
        window: CLAUDE,
        tabs: { 'mock-2': { holder: HELPER, how: 'opened', acting: false } },
      });
    },
    proof:
      'ori-control-band[data-ori-pane="control"] .control-band__sentence:text-is("Claude is controlling this window.")',
  },
];
