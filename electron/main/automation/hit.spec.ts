import { describe, expect, it } from 'vitest';
import type { AreaAccount } from '../windows/page-area';
import { viewAt } from './hit';

const SIZE = { width: 1000, height: 700 };
const WINDOW = { x: 0, y: 0, ...SIZE };
const PAGE = { x: 0, y: 100, width: 1000, height: 600 };
const NOTICE = { x: 220, y: 24, width: 560, height: 64 };

const PAGE_ON_TOP: AreaAccount = {
  size: SIZE,
  ui: WINDOW,
  page: PAGE,
  top: 'page',
  raised: false,
  notice: false,
  owed: false,
};
const RAISED: AreaAccount = { ...PAGE_ON_TOP, top: 'ui', raised: true };
const NO_PAGE: AreaAccount = { ...PAGE_ON_TOP, page: null, top: 'ui' };
const WHOLE_SCREEN: AreaAccount = { ...PAGE_ON_TOP, page: WINDOW };
const NOTICE_DRAWN: AreaAccount = { ...WHOLE_SCREEN, ui: NOTICE, top: 'ui', notice: true };
const NOTICE_OWED: AreaAccount = { ...WHOLE_SCREEN, ui: NOTICE, owed: true };
const HELD: AreaAccount = { ...WHOLE_SCREEN, owed: true };
const COVER: AreaAccount = { ...PAGE_ON_TOP, page: null, top: 'cover', owed: true };
const COVER_DRAWN: AreaAccount = { ...COVER, owed: false };

type Case = readonly [
  name: string,
  account: AreaAccount,
  x: number,
  y: number,
  expected: ReturnType<typeof viewAt>,
];

const CASES: readonly Case[] = [
  // Outside the window, on each side, and just past each far edge.
  ['left of the window', PAGE_ON_TOP, -1, 300, null],
  ['above the window', PAGE_ON_TOP, 500, -0.5, null],
  ['at the right edge', PAGE_ON_TOP, 1000, 300, null],
  ['at the bottom edge', PAGE_ON_TOP, 500, 700, null],
  ['not a number', PAGE_ON_TOP, Number.NaN, 300, null],
  ['outside, while owed', HELD, 1000, 0, null],
  // The window's corners inside.
  ['the top left corner, in the toolbar', PAGE_ON_TOP, 0, 0, 'ui'],
  ['the bottom right corner, in the page', PAGE_ON_TOP, 999.5, 699.5, 'page'],
  // The page on top: its edges, half-open.
  ['the page’s top edge', PAGE_ON_TOP, 500, 100, 'page'],
  ['just above the page', PAGE_ON_TOP, 500, 99.9, 'ui'],
  ['the toolbar', PAGE_ON_TOP, 500, 50, 'ui'],
  ['inside the page', PAGE_ON_TOP, 500, 400, 'page'],
  // The UI raised over the page, or no page.
  ['the UI raised, over the page', RAISED, 500, 400, 'ui'],
  ['the UI raised, in the toolbar', RAISED, 500, 50, 'ui'],
  ['no page on show', NO_PAGE, 500, 400, 'ui'],
  // A page with the whole screen.
  ['the page with the whole screen, at the top', WHOLE_SCREEN, 500, 0, 'page'],
  // The notice, drawn: inside it and at each edge of it.
  ['inside the notice', NOTICE_DRAWN, 500, 50, 'ui'],
  ['the notice’s left edge', NOTICE_DRAWN, 220, 24, 'ui'],
  ['just left of the notice', NOTICE_DRAWN, 219.9, 50, 'page'],
  ['the notice’s right edge', NOTICE_DRAWN, 780, 50, 'page'],
  ['the notice’s last column', NOTICE_DRAWN, 779.9, 87.9, 'ui'],
  ['the notice’s bottom edge', NOTICE_DRAWN, 500, 88, 'page'],
  ['above the notice', NOTICE_DRAWN, 500, 23, 'page'],
  ['below the notice', NOTICE_DRAWN, 500, 400, 'page'],
  // Between two pictures.
  ['the notice asked for and not drawn', NOTICE_OWED, 500, 50, 'wait'],
  ['the page held over the window', HELD, 500, 400, 'wait'],
  ['a page covering the window', COVER, 500, 400, 'wait'],
  ['a page covering the window, the UI drawn', COVER_DRAWN, 500, 50, 'wait'],
];

describe('viewAt', () => {
  it.each(CASES)('%s', (_name, account, x, y, expected) => {
    expect(viewAt(account, { x, y })).toBe(expected);
  });
});
