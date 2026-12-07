/**
 * Where a tab may stand in the strip. Pinned tabs come first, in one block, and no tab is ever put in the other
 * block. Pure: the tab controller asks for an index and does the moving itself (`moveItem` in the contract).
 */

export interface OrderedTab {
  readonly id: string;
  readonly pinned: boolean;
}

/**
 * Where a new tab goes: a pinned one at the end of the pinned block; an unpinned one right after `afterId` (its
 * opener) when that is given and exists, never inside the pinned block; otherwise at the end.
 *
 * The index is where to insert into `tabs` as it is: the tabs from that index on move one place to the right.
 */
export function insertIndex(
  tabs: readonly OrderedTab[],
  options: { readonly pinned?: boolean; readonly afterId?: string } = {},
): number {
  const pinned = pinnedCount(tabs);
  if (options.pinned === true) {
    return pinned;
  }
  const opener = options.afterId === undefined ? -1 : indexOfTab(tabs, options.afterId);
  // A tab opened from a pinned tab starts the unpinned block: it would split the pinned block anywhere nearer.
  return opener === -1 ? tabs.length : Math.max(opener + 1, pinned);
}

/**
 * The index a requested move really lands on: a tab never leaves its own block. Returns the current index for an
 * unknown id.
 *
 * `toIndex` means what it means to `moveItem`: the index of the tab once it has moved. A request beyond the block
 * lands on the nearest place in it, a fraction is cut off, and a request that is not a number moves nothing. An
 * unknown id has no index, so the answer for it is -1, which `moveItem` ignores as it ignores the id.
 */
export function clampMoveIndex(tabs: readonly OrderedTab[], id: string, toIndex: number): number {
  const from = indexOfTab(tabs, id);
  const tab = tabs[from];
  if (!tab || Number.isNaN(toIndex)) {
    return from;
  }
  const pinned = pinnedCount(tabs);
  const first = tab.pinned ? 0 : pinned;
  const last = tab.pinned ? pinned - 1 : tabs.length - 1;
  return Math.min(Math.max(Math.trunc(toIndex), first), last);
}

/**
 * Where a tab lands when its pinned state changes: the end of the pinned block when pinning, the start of the
 * unpinned block when unpinning. The index is for the list after the tab has been removed from its old place.
 *
 * That is what `moveItem` takes as `toIndex`. It does not matter whether `tabs` already shows the tab in its new
 * state. An unknown id gives -1.
 */
export function indexAfterPinChange(
  tabs: readonly OrderedTab[],
  id: string,
  pinned: boolean,
): number {
  if (indexOfTab(tabs, id) === -1) {
    return -1;
  }
  // With the tab out of the list the two blocks meet at one index, after the last of the other pinned tabs. A tab
  // that is pinned goes there as the last of its block, and one that is unpinned as the first of the other: the
  // answer is the same either way, so `pinned` only says which change the caller is making.
  void pinned;
  return pinnedCount(tabs.filter((tab) => tab.id !== id));
}

function indexOfTab(tabs: readonly OrderedTab[], id: string): number {
  return tabs.findIndex((tab) => tab.id === id);
}

/** How many tabs are pinned, which is also where the pinned block ends and the unpinned block starts. */
function pinnedCount(tabs: readonly OrderedTab[]): number {
  return tabs.reduce((count, tab) => count + (tab.pinned ? 1 : 0), 0);
}
