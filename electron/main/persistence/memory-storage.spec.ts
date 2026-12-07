import { describe, expect, it } from 'vitest';
import { createMemoryStorage } from './memory-storage';

describe('createMemoryStorage', () => {
  it('reads back what was written, one document per name', async () => {
    const storage = createMemoryStorage();
    storage.file('settings').write({ homepage: 'https://notes.example/' });
    storage.file('bookmarks').write([1, 2]);

    expect(storage.file('settings').read()).toEqual({ homepage: 'https://notes.example/' });
    expect(storage.file('bookmarks').read()).toEqual([1, 2]);
    expect(storage.file('session').read()).toBeUndefined();
    await expect(storage.flush()).resolves.toBeUndefined();
  });

  it('starts from what it is given and keeps no folder', () => {
    const storage = createMemoryStorage({ settings: { restoreTabs: false } });

    expect(storage.file('settings').read()).toEqual({ restoreTabs: false });
    expect(storage.file('settings')).toBe(storage.file('settings'));
    expect(storage.folder).toBeNull();
  });
});
