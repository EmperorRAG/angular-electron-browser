import type { WebContents } from 'electron';
import {
  type ControlHolder,
  type InvokeChannel,
  type LanguageFiles,
  SHELL_URL,
} from '@oriel/contract';
import { describe, expect, it, vi } from 'vitest';
import { allowAgainQuestion, handOverQuestion, vouchedQuestion } from '../extensions/questions';
import type { Question } from '../extensions/types';
import { type InvokeGate, registerInvokeHandlers } from '../ipc/register';
import { commandWords, vouchWords } from '../ipc/vouch-words';
import type { Services } from '../services';
import type { PageArea } from './page-area';
import type { OrielWindow } from './window';
import { createWindowHandlers } from './window-ipc';

/** A tab of this window, and one of another window's. */
const OWN_TAB = 'tab-1';
const OTHER_TAB = 'tab-9';

/** An extension that controls a window. */
const CLAUDE: ControlHolder = { extensionId: 'claude', name: 'Claude' };

/** What a person's answer in a box of the system's is: `null` when nobody answered. */
type Answer = { readonly yes: boolean; readonly checked: boolean } | null;

/**
 * A window's handlers over services that record what they are asked. `private`: a private window.
 * `writable`: Oriel keeps files on disk. `pair` and `reader`: where the Japanese files stand. `holder`: the
 * extension that controls the window. `answer`: what the person answers every box.
 */
function setUp({
  isPrivate = false,
  writable = true,
  pair = 'ready' as LanguageFiles['kind'],
  reader = 'ready' as LanguageFiles['kind'],
  holder = null as ControlHolder | null,
  seeded = false,
  answer = { yes: true, checked: false } as Answer,
  automationHeld = true,
  mayOpen = (_url: string): boolean => true,
  tabIds = [OWN_TAB] as readonly string[],
} = {}) {
  const translation = {
    languages: { get: () => [{ from: 'ja', to: 'en', files: { kind: pair } }] },
    writable,
    translate: vi.fn(),
    showOriginal: vi.fn(),
    download: vi.fn(),
    cancel: vi.fn(),
    remove: vi.fn(),
    setAlways: vi.fn(),
  };
  const pictures = {
    readers: { get: () => [{ from: 'ja', files: { kind: reader } }] },
    writable,
    translate: vi.fn(),
    showOriginal: vi.fn(),
    download: vi.fn(),
    cancel: vi.fn(),
    remove: vi.fn(),
  };
  const asked: Question[] = [];
  const ask = vi.fn((question: Question) => {
    asked.push(question);
    return Promise.resolve(answer);
  });
  const gate: InvokeGate = {
    controlled: () => holder,
    seeded,
    asking: () => false,
    lastTab: () => (tabIds.length === 1 ? (tabIds[0] ?? null) : null),
    ask,
  };
  const window = {
    tabs: {
      has: (tabId: string) => tabId === OWN_TAB,
      state: () => ({
        tabs: tabIds.map((id) => ({ id, title: id === OWN_TAB ? 'Tides\u202e of\nthe week' : id })),
      }),
      navigate: vi.fn(),
      open: vi.fn(),
      close: vi.fn(),
    },
    profile: { private: isPrivate },
    gate,
    mayOpen: vi.fn(mayOpen),
  };
  const extensions = {
    enable: vi.fn(() => Promise.resolve('done')),
    setSwitch: vi.fn(() => Promise.resolve('cancelled')),
    forgetSites: vi.fn(),
    restart: vi.fn(),
    command: vi.fn(),
  };
  const automation = {
    stop: vi.fn(),
    takeBack: vi.fn(),
    handOver: vi.fn(),
    allowAgain: vi.fn(),
  };
  const services = {
    extensions: {
      ...extensions,
      name: (id: string) => (id === 'claude' ? 'Claude' : id),
      holds: (_id: string, permission: string) => automationHeld && permission === 'automation',
    },
    automation,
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
    ask,
    onDrawn: vi.fn(),
    onOverlay: vi.fn(),
    onUiReady: vi.fn(),
  });
  return { handlers, translation, pictures, extensions, ask, asked, automation, gate, window };
}

type Listener = (event: { readonly senderFrame: { url: string } | null }, arg: unknown) => unknown;

/** The same handlers as `registerInvokeHandlers` puts them on the UI view's own `ipc`: sender, guard and class. */
function registered(options: Parameters<typeof setUp>[0] = {}) {
  const parts = setUp(options);
  const top = { url: SHELL_URL };
  const listeners = new Map<string, Listener>();
  const ui = {
    ipc: { handle: (channel: string, listener: Listener) => listeners.set(channel, listener) },
    mainFrame: top,
  };
  registerInvokeHandlers(ui as unknown as WebContents, parts.handlers, parts.gate);
  /** A request as Electron hands it over, from the UI's own top frame unless another is named. */
  const call = (
    channel: InvokeChannel,
    arg: unknown,
    frame: { url: string } | null = top,
  ): Promise<unknown> =>
    Promise.resolve().then(() => listeners.get(channel)?.({ senderFrame: frame }, arg));
  return { ...parts, call };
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

describe('“Translate pictures” while an extension controls the window', () => {
  it('asks nothing, and reads the pictures, when the files are there', async () => {
    const { call, pictures, ask } = registered({ holder: CLAUDE });
    await call('pictures:translate', { id: OWN_TAB, from: 'ja' });
    expect(ask).not.toHaveBeenCalled();
    expect(pictures.translate).toHaveBeenCalledExactlyOnceWith(OWN_TAB, 'ja');
  });

  it('asks nothing when the missing files are on their way already', async () => {
    const { call, pictures, ask } = registered({ holder: CLAUDE, pair: 'downloading' });
    await call('pictures:translate', { id: OWN_TAB, from: 'ja' });
    expect(ask).not.toHaveBeenCalled();
    expect(pictures.translate).toHaveBeenCalledOnce();
  });

  it.each([
    ['the language’s files', { pair: 'absent' as const }],
    ['the picture reader’s files', { reader: 'absent' as const }],
    ['both', { pair: 'failed' as const, reader: 'absent' as const }],
  ])(
    'vouches for a press that would fetch %s: the person’s yes reads them',
    async (_what, files) => {
      const { call, pictures, asked } = registered({ holder: CLAUDE, ...files });
      await call('pictures:translate', { id: OWN_TAB, from: 'ja' });
      const words = vouchWords('pictures:translate', { id: OWN_TAB, from: 'ja' });
      expect(asked).toEqual([vouchedQuestion('Claude', words.what, words.action)]);
      expect(pictures.translate).toHaveBeenCalledExactlyOnceWith(OWN_TAB, 'ja');
    },
  );

  it.each([
    ['a no', { yes: false, checked: false }],
    ['a box nobody answered', null],
  ])('refuses a press that would fetch after %s, and reads nothing', async (_what, answer) => {
    const { call, pictures, asked } = registered({ holder: CLAUDE, reader: 'absent', answer });
    await expect(call('pictures:translate', { id: OWN_TAB, from: 'ja' })).rejects.toThrow(
      'pictures:translate: cancelled, the person did not say yes',
    );
    expect(asked).toHaveLength(1);
    expect(pictures.translate).not.toHaveBeenCalled();
  });

  it('asks nothing in a window nobody controls, nor in a seeded run, and reads the pictures', async () => {
    for (const options of [{ holder: null }, { holder: CLAUDE, seeded: true }]) {
      const { call, pictures, ask } = registered({ ...options, reader: 'absent' });
      await call('pictures:translate', { id: OWN_TAB, from: 'ja' });
      expect(ask).not.toHaveBeenCalled();
      expect(pictures.translate).toHaveBeenCalledExactlyOnceWith(OWN_TAB, 'ja');
    }
  });

  it('asks nothing for a press that cannot fetch: where Oriel keeps nothing on disk', async () => {
    const { call, pictures, ask } = registered({
      holder: CLAUDE,
      reader: 'absent',
      writable: false,
    });
    await call('pictures:translate', { id: OWN_TAB, from: 'ja' });
    expect(ask).not.toHaveBeenCalled();
    // The service says itself that the files are missing.
    expect(pictures.translate).toHaveBeenCalledOnce();
  });
});

describe('the requests about extensions’ control', () => {
  it('stops every extension, or one, asking nothing, even while an extension controls the window', async () => {
    const { call, automation, ask } = registered({ holder: CLAUDE });
    await call('control:stop', undefined);
    await call('control:stop', { extensionId: 'claude' });
    expect(automation.stop.mock.calls).toEqual([[undefined], ['claude']]);
    expect(ask).not.toHaveBeenCalled();
  });

  it('takes back a tab of this window, asking nothing, and no other window’s', async () => {
    const { call, automation, ask } = registered({ holder: CLAUDE });
    await call('control:take-back', { tabId: OWN_TAB });
    await call('control:take-back', { tabId: OTHER_TAB });
    expect(automation.takeBack).toHaveBeenCalledExactlyOnceWith(OWN_TAB);
    expect(ask).not.toHaveBeenCalled();
  });

  it('hands a tab over only after the person’s yes, in the question’s own words', async () => {
    const { call, automation, asked } = registered();
    await call('control:hand-over', { tabId: OWN_TAB, extensionId: 'claude' });
    // The page's title is named without its control and format characters.
    expect(asked).toEqual([handOverQuestion('Claude', 'Tides of\nthe week')]);
    expect(asked[0]?.detail).toContain('“Tides ofthe week”');
    expect(automation.handOver).toHaveBeenCalledExactlyOnceWith(OWN_TAB, 'claude');
  });

  it('lets a stopped extension continue only after the person’s yes, in the question’s own words', async () => {
    const { call, automation, asked } = registered();
    await call('control:allow-again', { extensionId: 'claude' });
    expect(asked).toEqual([allowAgainQuestion('Claude')]);
    expect(automation.allowAgain).toHaveBeenCalledExactlyOnceWith('claude');
  });

  it.each([
    ['a no', { yes: false, checked: true }],
    ['a box nobody answered', null],
  ])('does nothing after %s', async (_what, answer) => {
    const { call, automation, asked } = registered({ answer });
    await call('control:hand-over', { tabId: OWN_TAB, extensionId: 'claude' });
    await call('control:allow-again', { extensionId: 'claude' });
    expect(asked).toHaveLength(2);
    expect(automation.handOver).not.toHaveBeenCalled();
    expect(automation.allowAgain).not.toHaveBeenCalled();
  });

  it('hands over no other window’s tab, and asks nothing for it', async () => {
    const { call, automation, ask } = registered();
    await call('control:hand-over', { tabId: OTHER_TAB, extensionId: 'claude' });
    expect(ask).not.toHaveBeenCalled();
    expect(automation.handOver).not.toHaveBeenCalled();
  });

  it('refuses to hand a tab to an extension that may not control tabs, asking nothing', async () => {
    const { call, automation, ask } = registered({ automationHeld: false });
    await expect(
      call('control:hand-over', { tabId: OWN_TAB, extensionId: 'claude' }),
    ).rejects.toThrow('control:hand-over: refused, the extension may not control tabs');
    expect(ask).not.toHaveBeenCalled();
    expect(automation.handOver).not.toHaveBeenCalled();
  });

  it.each([
    ['control:hand-over', { tabId: OWN_TAB, extensionId: 'claude' }],
    ['control:allow-again', { extensionId: 'claude' }],
  ] as const)(
    'refuses %s while an extension controls the window, and asks nothing',
    async (channel, arg) => {
      const { call, automation, ask } = registered({ holder: CLAUDE, seeded: true });
      await expect(call(channel, arg)).rejects.toThrow(
        `${channel}: refused, an extension controls this window`,
      );
      expect(ask).not.toHaveBeenCalled();
      expect(automation.handOver).not.toHaveBeenCalled();
      expect(automation.allowAgain).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      'control:hand-over',
      { tabId: OWN_TAB, extensionId: 'claude' },
      'a private window is never handed to an extension',
    ],
    ['control:allow-again', { extensionId: 'claude' }, 'a private window changes no extension'],
  ] as const)('refuses %s in a private window, and asks nothing', async (channel, arg, why) => {
    const { call, automation, ask } = registered({ isPrivate: true });
    await expect(call(channel, arg)).rejects.toThrow(`${channel}: refused, ${why}`);
    expect(ask).not.toHaveBeenCalled();
    expect(automation.handOver).not.toHaveBeenCalled();
    expect(automation.allowAgain).not.toHaveBeenCalled();
  });

  it.each([
    ['control:stop', { extensionId: 'Not An Id!' }],
    ['control:take-back', { tabId: 7 }],
    ['control:hand-over', { tabId: OWN_TAB }],
    ['control:allow-again', { extensionId: 'claude', more: true }],
  ] as const)('refuses %s with an argument its guard does not take', async (channel, arg) => {
    const { call, automation, ask } = registered();
    await expect(call(channel, arg)).rejects.toThrow(
      `${channel}: refused, the argument is not valid`,
    );
    expect(ask).not.toHaveBeenCalled();
    for (const each of Object.values(automation)) {
      expect(each).not.toHaveBeenCalled();
    }
  });

  it.each([
    ['control:stop', undefined],
    ['control:take-back', { tabId: OWN_TAB }],
    ['control:hand-over', { tabId: OWN_TAB, extensionId: 'claude' }],
    ['control:allow-again', { extensionId: 'claude' }],
  ] as const)('refuses %s from anything but the window UI’s own document', async (channel, arg) => {
    const { call, automation, ask } = registered();
    await expect(call(channel, arg, { url: 'https://tides.example/' })).rejects.toThrow(
      `${channel}: refused, the sender is not the window UI`,
    );
    await expect(call(channel, arg, null)).rejects.toThrow(
      `${channel}: refused, the sender is not the window UI`,
    );
    expect(ask).not.toHaveBeenCalled();
    for (const each of Object.values(automation)) {
      expect(each).not.toHaveBeenCalled();
    }
  });
});

describe('an address the window loads at a press in its interface (final review, F2)', () => {
  const REFUSED = 'http://127.0.0.1:47311/hello';
  const mayOpen = (url: string): boolean => url !== REFUSED;

  it('nav:go to a site the controller may not use is refused, and nothing loads', () => {
    const { handlers, window } = setUp({ holder: CLAUDE, mayOpen });
    expect(() => handlers['nav:go']({ id: OWN_TAB, url: REFUSED, typed: true })).toThrow(
      /nav:go: refused/,
    );
    expect(window.mayOpen).toHaveBeenCalledWith(REFUSED);
    expect(window.tabs.navigate).not.toHaveBeenCalled();
    handlers['nav:go']({ id: OWN_TAB, url: 'https://allowed.test/', typed: true });
    expect(window.tabs.navigate).toHaveBeenCalledWith(OWN_TAB, 'https://allowed.test/', {
      typed: true,
    });
  });

  it('tab:new with such an address is refused; without one it opens the new tab page', () => {
    const { handlers, window } = setUp({ holder: CLAUDE, mayOpen });
    expect(() => handlers['tab:new']({ url: REFUSED })).toThrow(/tab:new: refused/);
    expect(window.tabs.open).not.toHaveBeenCalled();
    handlers['tab:new'](undefined);
    expect(window.tabs.open).toHaveBeenCalledWith(undefined, {
      background: undefined,
      afterId: undefined,
    });
  });
});

describe('tab:close of the last tab in a window an extension controls (final review, F4)', () => {
  it('is asked about as "Close window" is, and closes nothing on a no', async () => {
    const { call, window, asked } = registered({
      holder: CLAUDE,
      answer: { yes: false, checked: false },
    });
    await expect(call('tab:close', { id: OWN_TAB })).rejects.toThrow(/tab:close: cancelled/);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toEqual(
      vouchedQuestion(
        'Claude',
        commandWords('window.close').what,
        commandWords('window.close').action,
      ),
    );
    expect(window.tabs.close).not.toHaveBeenCalled();
  });

  it('closes it on a yes', async () => {
    const { call, window, asked } = registered({ holder: CLAUDE });
    await call('tab:close', { id: OWN_TAB });
    expect(asked).toHaveLength(1);
    expect(window.tabs.close).toHaveBeenCalledWith(OWN_TAB);
  });

  it('asks nothing for a tab that is not the last, nor where nobody controls the window', async () => {
    const many = registered({ holder: CLAUDE, tabIds: [OWN_TAB, 'tab-2'] });
    await many.call('tab:close', { id: OWN_TAB });
    expect(many.asked).toEqual([]);
    expect(many.window.tabs.close).toHaveBeenCalledWith(OWN_TAB);
    const free = registered();
    await free.call('tab:close', { id: OWN_TAB });
    expect(free.asked).toEqual([]);
    expect(free.window.tabs.close).toHaveBeenCalledWith(OWN_TAB);
  });
});
