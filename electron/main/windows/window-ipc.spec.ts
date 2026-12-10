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
  const extensions = {
    enable: vi.fn(() => Promise.resolve('done')),
    setSwitch: vi.fn(() => Promise.resolve('cancelled')),
    forgetSites: vi.fn(),
    restart: vi.fn(),
    command: vi.fn(),
  };
  const ask = vi.fn();
  const services = {
    extensions,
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
    ask,
    onDrawn: vi.fn(),
    onOverlay: vi.fn(),
    onUiReady: vi.fn(),
  });
  return { handlers, translation, pictures, extensions, ask };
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

describe('the requests about extensions', () => {
  it('turns an extension on or off with this window’s own question, and answers what the service answers', async () => {
    const { handlers, extensions, ask } = setUp();
    await expect(handlers['extensions:enable']({ id: 'claude', on: true })).resolves.toBe('done');
    expect(extensions.enable).toHaveBeenCalledExactlyOnceWith('claude', true, ask);
  });

  it('turns a switch on or off with this window’s own question, and answers what the service answers', async () => {
    const { handlers, extensions, ask } = setUp();
    await expect(
      handlers['extensions:switch']({ id: 'claude', name: 'interface', on: true }),
    ).resolves.toBe('cancelled');
    expect(extensions.setSwitch).toHaveBeenCalledExactlyOnceWith('claude', 'interface', true, ask);
  });

  it('forgets the sites, starts again and runs a command through the service', () => {
    const { handlers, extensions } = setUp();
    void handlers['extensions:forget-sites']({ id: 'claude' });
    void handlers['extensions:restart']({ id: 'claude' });
    void handlers['extensions:command']({ id: 'claude', command: 'open-panel' });
    expect(extensions.forgetSites).toHaveBeenCalledExactlyOnceWith('claude');
    expect(extensions.restart).toHaveBeenCalledExactlyOnceWith('claude');
    expect(extensions.command).toHaveBeenCalledExactlyOnceWith('claude', 'open-panel');
  });

  it.each([
    ['extensions:enable', { id: 'claude', on: true }],
    ['extensions:enable', { id: 'claude', on: false }],
    ['extensions:switch', { id: 'claude', name: 'every-site', on: true }],
    ['extensions:forget-sites', { id: 'claude' }],
    ['extensions:restart', { id: 'claude' }],
    ['extensions:command', { id: 'claude', command: 'open-panel' }],
  ] as const)(
    'refuses %s in a private window, and asks the service nothing',
    async (channel, arg) => {
      const { handlers, extensions, ask } = setUp({ isPrivate: true });
      const handler = handlers[channel] as (arg: unknown) => unknown;
      await expect(Promise.resolve().then(() => handler(arg))).rejects.toThrow(
        `${channel}: refused, a private window changes no extension`,
      );
      for (const call of Object.values(extensions)) {
        expect(call).not.toHaveBeenCalled();
      }
      expect(ask).not.toHaveBeenCalled();
    },
  );
});
