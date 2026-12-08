import type { TabsState } from '@oriel/contract';

/**
 * What a saved session keeps of a window's tabs, as far as their published state shows it, in one piece of
 * text: which tabs there are and in what order, where each one is, which are pinned and which is on show. Two
 * states with the same text give the session nothing new to keep, so the windows need no new look.
 *
 * A tab's title is kept too, and is left out here on purpose. A page may change its title as often as it likes
 * (a clock, a count of messages), and every change would have each tab's history read and the file written
 * again. `loading` stands in for it: once a page has loaded its title is there, and the session is looked at
 * once more. Whatever is missed is caught when a window closes and when the browser quits.
 */
export function keptOfTabs(state: TabsState): string {
  return JSON.stringify([
    state.activeId,
    state.tabs.map((tab) => [tab.id, tab.url, tab.pinned === true, tab.loading === true]),
  ]);
}
