import { describe, expect, it, vi } from 'vitest';
import type { ExtensionLoadResult } from '@oriel/contract';
import type { LoadAsk } from '../extensions/folder-types';
import type { Services } from '../services';
import type { PageArea } from './page-area';
import type { OrielWindow } from './window';
import { createWindowHandlers } from './window-ipc';

const LOADED: ExtensionLoadResult = { kind: 'loaded', id: 'notes', replaced: false };

/** A window's handlers over an extensions service that records what it is asked. */
function setUp({ isPrivate = false } = {}) {
  const extensions = {
    load: vi.fn(() => Promise.resolve(LOADED)),
    remove: vi.fn(() => Promise.resolve()),
  };
  const window = {
    tabs: { has: () => false },
    profile: { private: isPrivate },
  };
  const services = {
    bookmarks: {},
    settings: {},
    translation: {},
    pictures: {},
    extensions,
    prompts: { within: () => ({ answer: vi.fn(), cancel: vi.fn() }) },
  };
  const loadAsk: LoadAsk = { pick: vi.fn(), confirm: vi.fn() };
  const handlers = createWindowHandlers({
    window: window as unknown as OrielWindow,
    services: services as unknown as Services,
    area: {} as PageArea,
    snapshot: vi.fn(),
    runCommand: vi.fn(),
    confirmOpen: vi.fn(),
    addAsk: { pick: vi.fn(), confirm: vi.fn() },
    loadAsk,
    ask: vi.fn(),
    onDrawn: vi.fn(),
    onOverlay: vi.fn(),
    onUiReady: vi.fn(),
  });
  return { handlers, extensions, loadAsk };
}

describe('"Load from folder…" and Remove from a window', () => {
  it('loads through this window’s own dialogs, and answers what the service answered', async () => {
    const { handlers, extensions, loadAsk } = setUp();
    await expect(handlers['extensions:load'](undefined)).resolves.toStrictEqual(LOADED);
    expect(extensions.load).toHaveBeenCalledExactlyOnceWith(loadAsk);
    expect(loadAsk.pick).not.toHaveBeenCalled();
  });

  it('removes the id it was given, asking through this window’s own dialogs', async () => {
    const { handlers, extensions, loadAsk } = setUp();
    await expect(handlers['extensions:remove']({ id: 'notes' })).resolves.toBeUndefined();
    expect(extensions.remove).toHaveBeenCalledExactlyOnceWith('notes', loadAsk);
    expect(loadAsk.confirm).not.toHaveBeenCalled();
  });

  it('refuses both in a private window, and asks the service nothing', () => {
    const { handlers, extensions, loadAsk } = setUp({ isPrivate: true });
    expect(() => handlers['extensions:load'](undefined)).toThrow(
      'extensions:load: refused, a private window changes no extension',
    );
    expect(() => handlers['extensions:remove']({ id: 'notes' })).toThrow(
      'extensions:remove: refused, a private window changes no extension',
    );
    expect(extensions.load).not.toHaveBeenCalled();
    expect(extensions.remove).not.toHaveBeenCalled();
    expect(loadAsk.pick).not.toHaveBeenCalled();
    expect(loadAsk.confirm).not.toHaveBeenCalled();
  });
});
