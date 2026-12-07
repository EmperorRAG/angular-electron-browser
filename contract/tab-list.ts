/** List arithmetic for tabs, shared by the main process and the mock bridge so the two cannot drift. */

/** `items` with the item `id` moved to `toIndex` (clamped to the list). An unknown id changes nothing. */
export function moveItem<T extends { readonly id: string }>(
  items: readonly T[],
  id: string,
  toIndex: number,
): readonly T[] {
  const from = items.findIndex((item) => item.id === id);
  const item = items[from];
  if (!item) {
    return items;
  }
  const to = Math.min(Math.max(Math.trunc(toIndex), 0), items.length - 1);
  if (to === from) {
    return items;
  }
  const rest = items.filter((_, index) => index !== from);
  return [...rest.slice(0, to), item, ...rest.slice(to)];
}

/**
 * The tab that is active once `closedId` has gone: the active tab if it was another one, otherwise the tab that
 * takes the closed tab's place, otherwise the new last tab. `null` when no tab is left.
 */
export function activeAfterClose(
  ids: readonly string[],
  closedId: string,
  activeId: string | null,
): string | null {
  const index = ids.indexOf(closedId);
  if (index < 0) {
    return activeId;
  }
  if (activeId !== closedId && activeId !== null) {
    return activeId;
  }
  const rest = ids.filter((id) => id !== closedId);
  return rest[Math.min(index, rest.length - 1)] ?? null;
}
