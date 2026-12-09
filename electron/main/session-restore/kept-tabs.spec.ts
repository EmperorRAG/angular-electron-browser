import { describe, expect, it } from 'vitest';
import { NO_PICTURES, NO_TRANSLATION, type TabsState, type TabState } from '@oriel/contract';
import { keptOfTabs } from './kept-tabs';

const tab = (id: string, extra: Partial<TabState> = {}): TabState => ({
  id,
  title: `Tab ${id}`,
  url: `https://tides.example/${id}`,
  favicon: null,
  loading: false,
  audible: false,
  muted: false,
  pinned: false,
  content: { kind: 'web' },
  pendingUrl: null,
  canGoBack: false,
  canGoForward: false,
  security: 'secure',
  zoomPercent: 100,
  find: null,
  blockedPopups: 0,
  translation: NO_TRANSLATION,
  pictures: NO_PICTURES,
  ...extra,
});
const state = (
  tabs: readonly TabState[],
  activeId: string | null = tabs[0]?.id ?? null,
): TabsState => ({
  tabs,
  activeId,
  canReopenClosed: false,
});
const BASE = state([tab('a'), tab('b')]);

describe('keptOfTabs', () => {
  it('is the same for two states that hold the same tabs', () => {
    expect(keptOfTabs(state([tab('a'), tab('b')]))).toBe(keptOfTabs(BASE));
  });

  it.each<[string, TabsState]>([
    ['a tab more', state([tab('a'), tab('b'), tab('c')])],
    ['a tab fewer', state([tab('a')])],
    ['another order', state([tab('b'), tab('a')], 'a')],
    ['another address', state([tab('a', { url: 'https://tides.example/elsewhere' }), tab('b')])],
    ['a tab pinned', state([tab('a', { pinned: true }), tab('b')])],
    ['another tab on show', state([tab('a'), tab('b')], 'b')],
    ['no tab on show', state([tab('a'), tab('b')], null)],
    ['a page on its way', state([tab('a', { loading: true }), tab('b')])],
  ])('changes with %s', (_what, changed) => {
    expect(keptOfTabs(changed)).not.toBe(keptOfTabs(BASE));
  });

  it.each<[string, Partial<TabState>]>([
    ['a title', { title: '(3) Messages' }],
    ['an icon', { favicon: 'oriel://chrome/_favicon/0123456789abcdef0123456789abcdef' }],
    ['sound', { audible: true }],
    ['being muted', { muted: true }],
    ['the zoom', { zoomPercent: 125 }],
    [
      'a search of the page',
      { find: { query: 'tide', activeMatch: 1, totalMatches: 4, searching: false } },
    ],
    ['a way back', { canGoBack: true }],
    ['a pop-up that was stopped', { blockedPopups: 2 }],
    [
      'a translation on its way',
      { translation: { ...NO_TRANSLATION, phase: 'working', from: 'de', done: 3, total: 40 } },
    ],
    [
      'pictures being read',
      { pictures: { ...NO_PICTURES, phase: 'working', from: 'ja', done: 2, total: 12, lines: 5 } },
    ],
  ])('does not change with %s', (_what, extra) => {
    expect(keptOfTabs(state([tab('a', extra), tab('b')]))).toBe(keptOfTabs(BASE));
  });

  it('takes a tab that says nothing of being pinned or loading as neither', () => {
    const bare = { ...tab('a') } as { -readonly [K in keyof TabState]?: TabState[K] };
    delete bare.pinned;
    delete bare.loading;
    expect(keptOfTabs(state([bare as TabState, tab('b')]))).toBe(keptOfTabs(BASE));
  });

  it('is not fooled by an address that looks like the end of one tab and the start of the next', () => {
    const one = state([tab('a', { url: 'x",false,false],["b","y' }), tab('b', { url: 'z' })]);
    const other = state([tab('a', { url: 'x' }), tab('b', { url: 'y",false,false],["b","z' })]);
    expect(keptOfTabs(one)).not.toBe(keptOfTabs(other));
  });
});
