// The count the extension keeps, read from and written to its storage.

/** The count kept, or 0 when none is. */
export async function readCount() {
  const kept = await oriel.storage.get(['count']);
  return typeof kept.count === 'number' ? kept.count : 0;
}

/** Keeps the count. */
export async function keepCount(count) {
  await oriel.storage.set({ count });
}
