import { describe, expect, it, vi } from 'vitest';
import type { Services } from '../services';
import type { PageArea } from './page-area';
import type { OrielWindow } from './window';
import { createWindowHandlers } from './window-ipc';

/** A tab of this window, and one of another window's. */
const OWN_TAB = 'tab-1';
const OTHER_TAB = 'tab-9';

/**
 * A window's handlers over services that record what they are asked. `private`: a private window.
 * `writable`: Oriel keeps files on disk.
 */
function setUp({ isPrivate = false, writable = true } = {}) {
  const translation = {
    writable,
    translate: vi.fn(),
    showOriginal: vi.fn(),
    download: vi.fn(),
    cancel: vi.fn(),
    remove: vi.fn(),
    setAlways: vi.fn(),
  };
  const pictures = {
    writable,
    translate: vi.fn(),
    showOriginal: vi.fn(),
    download: vi.fn(),
    cancel: vi.fn(),
    remove: vi.fn(),
  };
  const window = {
    tabs: { has: (tabId: string) => tabId === OWN_TAB },
    profile: { private: isPrivate },
  };
  const services = {
    bookmarks: {},
    settings: {},
    translation,
    pictures,
    prompts: { within: () => ({ answer: vi.fn(), cancel: vi.fn() }) },
  };
  const handlers = createWindowHandlers({
    window: window as unknown as OrielWindow,
    services: services as unknown as Services,
    area: {} as PageArea,
    snapshot: vi.fn(),
    runCommand: vi.fn(),
    confirmOpen: vi.fn(),
    addAsk: { pick: vi.fn(), confirm: vi.fn() },
    loadAsk: { pick: vi.fn(), confirm: vi.fn() },
    ask: vi.fn(),
    onDrawn: vi.fn(),
    onOverlay: vi.fn(),
    onUiReady: vi.fn(),
  });
  return { handlers, translation, pictures };
}

describe('the requests about a tab’s translation', () => {
  it('reads the pictures of a tab of this window', () => {
    const { handlers, pictures, translation } = setUp();
    void handlers['pictures:translate']({ id: OWN_TAB, from: 'ja' });
    expect(pictures.translate).toHaveBeenCalledExactlyOnceWith(OWN_TAB, 'ja');
    expect(translation.translate).not.toHaveBeenCalled();
  });

  it('reads the pictures in the language the request names', () => {
    const { handlers, pictures } = setUp();
    void handlers['pictures:translate']({ id: OWN_TAB, from: 'ko' });
    expect(pictures.translate).toHaveBeenCalledExactlyOnceWith(OWN_TAB, 'ko');
  });

  it('puts back both the text and the pictures of a tab of this window', () => {
    const { handlers, pictures, translation } = setUp();
    void handlers['translation:show-original']({ id: OWN_TAB });
    expect(translation.showOriginal).toHaveBeenCalledExactlyOnceWith(OWN_TAB);
    expect(pictures.showOriginal).toHaveBeenCalledExactlyOnceWith(OWN_TAB);
  });

  it('asks nothing for another window’s tab', () => {
    const { handlers, pictures, translation } = setUp();
    void handlers['pictures:translate']({ id: OTHER_TAB, from: 'ja' });
    void handlers['translation:translate']({ id: OTHER_TAB, from: 'de' });
    void handlers['translation:show-original']({ id: OTHER_TAB });
    expect(pictures.translate).not.toHaveBeenCalled();
    expect(pictures.showOriginal).not.toHaveBeenCalled();
    expect(translation.translate).not.toHaveBeenCalled();
    expect(translation.showOriginal).not.toHaveBeenCalled();
  });

  it('lets a private window read its own tab’s pictures: the service decides what it may fetch', () => {
    const { handlers, pictures } = setUp({ isPrivate: true });
    void handlers['pictures:translate']({ id: OWN_TAB, from: 'ja' });
    expect(pictures.translate).toHaveBeenCalledExactlyOnceWith(OWN_TAB, 'ja');
  });
});

describe('the requests about the picture readers’ files', () => {
  it('fetches, stops and removes a reader’s files from a normal window', () => {
    const { handlers, pictures, translation } = setUp();
    void handlers['readers:download']({ from: 'ja' });
    void handlers['readers:cancel']({ from: 'ja' });
    void handlers['readers:remove']({ from: 'ja' });
    expect(pictures.download).toHaveBeenCalledExactlyOnceWith('ja');
    expect(pictures.cancel).toHaveBeenCalledExactlyOnceWith('ja');
    expect(pictures.remove).toHaveBeenCalledExactlyOnceWith('ja');
    // A language's own files are another request.
    expect(translation.download).not.toHaveBeenCalled();
    expect(translation.cancel).not.toHaveBeenCalled();
    expect(translation.remove).not.toHaveBeenCalled();
  });

  it.each([
    ['a private window', { isPrivate: true }],
    ['a window where Oriel keeps nothing on disk', { writable: false }],
  ])('refuses them in %s, as it refuses the languages’ files', (_where, options) => {
    const { handlers, pictures, translation } = setUp(options);
    void handlers['readers:download']({ from: 'ja' });
    void handlers['readers:cancel']({ from: 'ja' });
    void handlers['readers:remove']({ from: 'ja' });
    void handlers['languages:download']({ from: 'ja' });
    void handlers['languages:cancel']({ from: 'ja' });
    void handlers['languages:remove']({ from: 'ja' });
    for (const asked of [pictures, translation]) {
      expect(asked.download).not.toHaveBeenCalled();
      expect(asked.cancel).not.toHaveBeenCalled();
      expect(asked.remove).not.toHaveBeenCalled();
    }
  });
});
