import type { WebContents } from 'electron';
import {
  INVOKE_CHANNELS,
  INVOKE_GUARDS,
  type InvokeArg,
  type InvokeChannel,
  SHELL_URL,
} from '@oriel/contract';
import { describe, expect, it } from 'vitest';
import { type InvokeHandlers, isWindowUi, registerInvokeHandlers } from './register';

/** A frame as the checks read it. Its address can change: a frame that navigates keeps its object. */
interface Frame {
  url: string;
}

type Listener = (event: { readonly senderFrame: Frame | null }, arg: unknown) => unknown;
type Handler = (arg: unknown) => unknown;

/** One argument per channel that its guard takes. The type keeps each one to the contract. */
const VALID: { readonly [K in InvokeChannel]: InvokeArg<K> } = {
  'state:get': undefined,
  'ui:ready': undefined,
  'app:info': undefined,
  'layout:insets': { top: 109.5, right: 0, bottom: 0, left: 0 },
  'layout:overlay': { open: true },
  'layout:drawn': { change: 1 },
  'focus:page': undefined,
  'tab:new': { url: 'https://example.com/', background: true },
  'tab:close': { id: 'tab-1' },
  'tab:activate': { id: 'tab-1' },
  'tab:move': { id: 'tab-1', toIndex: 2 },
  'tab:pin': { id: 'tab-1', pinned: true },
  'tab:mute': { id: 'tab-1', muted: false },
  'tab:duplicate': { id: 'tab-1' },
  'tab:reopen': undefined,
  'nav:go': { id: 'tab-1', url: 'https://example.com/' },
  'nav:back': { id: 'tab-1' },
  'nav:forward': { id: 'tab-1' },
  'nav:reload': { id: 'tab-1' },
  'nav:stop': { id: 'tab-1' },
  'nav:proceed': { id: 'tab-1', failedUrl: 'https://tides.example/' },
  'find:open': { id: 'tab-1' },
  'find:query': { id: 'tab-1', query: 'tide' },
  'find:step': { id: 'tab-1', forward: false },
  'find:close': { id: 'tab-1' },
  'popup:open': { id: 'tab-1' },
  'translation:translate': { id: 'tab-1', from: 'de' },
  'translation:show-original': { id: 'tab-1' },
  'pictures:translate': { id: 'tab-1', from: 'ja' },
  'bookmarks:add': { title: 'Tide times', url: 'https://tides.example/' },
  'bookmarks:add-folder': { title: 'Reading' },
  'bookmarks:update': { id: 'b1', title: 'Tides' },
  'bookmarks:move': { id: 'b1', parentId: null, index: 0 },
  'bookmarks:remove': { id: 'b1' },
  'bookmarks:undo-remove': { id: 'b1' },
  'downloads:pause': { id: 'd1' },
  'downloads:resume': { id: 'd1' },
  'downloads:cancel': { id: 'd1' },
  'downloads:retry': { id: 'd1' },
  'downloads:open': { id: 'd1' },
  'downloads:show': { id: 'd1' },
  'downloads:remove': { id: 'd1' },
  'downloads:clear': undefined,
  'prompt:permission': { id: 'p1', allow: true, remember: false },
  'prompt:sign-in': { id: 'p1', username: 'oriel', password: '' },
  'prompt:external': { id: 'p1', allow: false },
  'prompt:cancel': { id: 'p1' },
  'permissions:set': { origin: 'https://meet.example', permission: 'camera', setting: 'ask' },
  'permissions:clear': { origin: 'https://meet.example' },
  'site:clear-data': { origin: 'https://meet.example' },
  'settings:set': { restoreTabs: false },
  'settings:reset': undefined,
  'history:query': { text: 'tide', limit: 50 },
  'history:remove': { ids: ['v1'] },
  'history:index': undefined,
  'data:clear': { range: 'hour', history: true, cookies: false, cache: true, downloads: false },
  'ai:download': { id: 'gemma-4-e4b' },
  'ai:cancel': { id: 'gemma-4-e4b' },
  'ai:remove': { id: 'gemma-4-e4b' },
  'ai:restart': { id: 'gemma-4-e4b' },
  'ai:add-file': undefined,
  'languages:download': { from: 'de' },
  'languages:cancel': { from: 'de' },
  'languages:remove': { from: 'de' },
  'languages:always': { from: 'ja', always: true },
  'readers:download': { from: 'ja' },
  'readers:cancel': { from: 'ja' },
  'readers:remove': { from: 'ja' },
  'licences:list': undefined,
  'licences:text': { id: 'engine-12' },
  'licences:credits': undefined,
  'command:run': { id: 'tab.new' },
  'extensions:enable': { id: 'claude', on: true },
  'extensions:switch': { id: 'claude', name: 'interface', on: true },
  'extensions:forget-sites': { id: 'claude' },
  'extensions:restart': { id: 'claude' },
  'extensions:command': { id: 'claude', command: 'open' },
  'extensions:load': undefined,
  'extensions:remove': { id: 'notes' },
  'control:stop': undefined,
  'control:take-back': { tabId: 'tab-1' },
  'control:hand-over': { tabId: 'tab-1', extensionId: 'claude' },
  'control:allow-again': { extensionId: 'claude' },
};

/** Text that must never come back in an error: whatever a caller sent stays out of the message. */
const MARKER = 'marker-3f9c1e-from-the-caller';
/** An argument no guard takes: an object with a key no channel knows. */
const BAD = { note: MARKER };

/** The window UI's view with its own `ipc`, and every handler of the contract recording what it was given. */
function setUp(overrides: Partial<Record<InvokeChannel, Handler>> = {}) {
  const top: Frame = { url: SHELL_URL };
  const registered: string[] = [];
  const listeners = new Map<string, Listener>();
  const ran: (readonly [channel: InvokeChannel, arg: unknown])[] = [];
  const ui = {
    ipc: {
      handle: (channel: string, listener: Listener) => {
        registered.push(channel);
        listeners.set(channel, listener);
      },
    },
    mainFrame: top,
  };
  const handlers = Object.fromEntries(
    INVOKE_CHANNELS.map((channel): [InvokeChannel, Handler] => [
      channel,
      (arg) => {
        ran.push([channel, arg]);
        const override = overrides[channel];
        return override ? override(arg) : { answer: channel };
      },
    ]),
  ) as unknown as InvokeHandlers;
  registerInvokeHandlers(ui as unknown as WebContents, handlers);

  /** Makes a request as Electron hands it over: a listener that throws and one that rejects both reject. */
  function call(channel: InvokeChannel, arg: unknown, frame: Frame | null = top): Promise<unknown> {
    const listener = listeners.get(channel);
    if (!listener) {
      throw new Error(`${channel} was not registered`);
    }
    return Promise.resolve().then(() => listener({ senderFrame: frame }, arg));
  }

  /** The message a refused request rejects with. Fails the test when the request is answered. */
  async function refusal(channel: InvokeChannel, arg: unknown, frame: Frame | null = top) {
    const outcome = await call(channel, arg, frame).then(
      (answer) => ({ answered: true as const, answer }),
      (error: unknown) => ({ answered: false as const, error }),
    );
    if (outcome.answered) {
      throw new Error(`${channel} was answered: ${JSON.stringify(outcome.answer)}`);
    }
    expect(outcome.error).toBeInstanceOf(Error);
    return (outcome.error as Error).message;
  }

  return { ui, top, registered, ran, call, refusal };
}

describe('isWindowUi', () => {
  it('takes the UI view’s own top frame at the UI’s address', () => {
    const top = { url: SHELL_URL };
    expect(isWindowUi(top, top)).toBe(true);
    for (const url of [`${SHELL_URL}index.html`, `${SHELL_URL}#settings`, `${SHELL_URL}?x=1`]) {
      const frame = { url };
      expect(isWindowUi(frame, frame), url).toBe(true);
    }
  });

  it('refuses a frame that is gone', () => {
    expect(isWindowUi(null, { url: SHELL_URL })).toBe(false);
    expect(isWindowUi(null, null)).toBe(false);
  });

  it('refuses another frame at the same address: a frame inside the UI', () => {
    const top = { url: SHELL_URL };
    expect(isWindowUi({ url: SHELL_URL }, top)).toBe(false);
    expect(isWindowUi({ ...top }, top)).toBe(false);
  });

  it.each([
    'https://example.com/',
    'http://chrome/',
    'oriel://newtab/',
    'oriel://settings/',
    'oriel://chrome.example/',
    'oriel://chromed/',
    'oriel://chrome',
    'oriel://chrome@evil.example/',
    `https://evil.example/${SHELL_URL}`,
    'about:blank',
    '',
  ])('refuses the top frame at %j', (url) => {
    const top = { url };
    expect(isWindowUi(top, top)).toBe(false);
  });
});

describe('registerInvokeHandlers', () => {
  it('registers every channel of the contract exactly once, and nothing else', () => {
    const { registered } = setUp();
    expect(registered).toHaveLength(INVOKE_CHANNELS.length);
    expect(new Set(registered).size).toBe(registered.length);
    expect([...registered].sort()).toEqual([...INVOKE_CHANNELS].sort());
  });

  it('runs nothing while it registers', () => {
    const { ran } = setUp();
    expect(ran).toEqual([]);
  });

  it.each(INVOKE_CHANNELS)(
    '%s: a call from the UI’s top frame reaches its handler and gets its answer',
    async (channel) => {
      const { call, ran } = setUp();
      const arg = VALID[channel];
      expect(INVOKE_GUARDS[channel](arg)).toBe(true);

      await expect(call(channel, arg)).resolves.toEqual({ answer: channel });
      expect(ran).toEqual([[channel, arg]]);
      expect(ran[0]?.[1]).toBe(arg);
    },
  );

  it('gives back what the handler returns, the very value', async () => {
    const answer = { tabs: ['tab-1'] };
    const { call } = setUp({ 'state:get': () => answer });
    await expect(call('state:get', undefined)).resolves.toBe(answer);
  });

  it('gives back what a promise the handler returns comes to, and its failure', async () => {
    const page = { entries: [], next: null };
    const { call } = setUp({
      'history:query': () => Promise.resolve(page),
      'history:remove': () => Promise.reject(new Error('the history could not be written')),
    });
    await expect(call('history:query', VALID['history:query'])).resolves.toBe(page);
    await expect(call('history:remove', VALID['history:remove'])).rejects.toThrow(
      'the history could not be written',
    );
  });

  it('refuses a call from any other frame on every channel, names the channel, and runs no handler', async () => {
    const { call, refusal, ran } = setUp();
    const others: readonly (Frame | null)[] = [
      { url: SHELL_URL }, // a frame inside the UI, at the UI's address
      { url: 'https://example.com/' }, // a frame inside the UI, at a site's address
      null, // the frame is gone
    ];
    for (const channel of INVOKE_CHANNELS) {
      for (const frame of others) {
        const message = await refusal(channel, VALID[channel], frame);
        expect(message, `${channel} from ${JSON.stringify(frame)}`).toContain(channel);
      }
    }
    expect(ran).toEqual([]);
    // The UI's own frame is still answered.
    await expect(call('tab:reopen', undefined)).resolves.toEqual({ answer: 'tab:reopen' });
  });

  it('refuses the top frame once it has left the UI’s address', async () => {
    const { call, refusal, ran, top } = setUp();
    top.url = 'https://evil.example/';
    for (const channel of INVOKE_CHANNELS) {
      expect(await refusal(channel, VALID[channel])).toContain(channel);
    }
    expect(ran).toEqual([]);

    top.url = SHELL_URL;
    await expect(call('tab:reopen', undefined)).resolves.toEqual({ answer: 'tab:reopen' });
  });

  it('asks the UI view for its top frame at the time of each call', async () => {
    const { call, refusal, ran, ui, top } = setUp();
    const next: Frame = { url: SHELL_URL };
    ui.mainFrame = next;

    expect(await refusal('tab:reopen', undefined, top)).toContain('tab:reopen');
    expect(ran).toEqual([]);
    await expect(call('tab:reopen', undefined, next)).resolves.toEqual({ answer: 'tab:reopen' });
  });

  it('refuses an argument its guard refuses, on every channel, names the channel, and runs no handler', async () => {
    const { refusal, ran } = setUp();
    for (const channel of INVOKE_CHANNELS) {
      expect(INVOKE_GUARDS[channel](BAD), channel).toBe(false);
      expect(await refusal(channel, BAD), channel).toContain(channel);
    }
    expect(ran).toEqual([]);
  });

  it('refuses the arguments each guard refuses', async () => {
    const refused: readonly [InvokeChannel, unknown][] = [
      ['state:get', {}],
      ['tab:close', { id: '' }],
      ['tab:close', { id: 'x'.repeat(65) }],
      ['tab:move', { id: 'tab-1', toIndex: -1 }],
      ['nav:go', { id: 'tab-1', url: 'https://example.com/', path: '/etc/passwd' }],
      ['bookmarks:add', { title: 'No address' }],
      ['settings:set', { theme: 'dark' }],
      ['history:query', { text: '', limit: 201 }],
      ['command:run', { id: 'toString' }],
      ['tab:new', null],
      ['permissions:clear', 7],
    ];
    const { refusal, ran } = setUp();
    for (const [channel, arg] of refused) {
      expect(INVOKE_GUARDS[channel](arg), `${channel} ${JSON.stringify(arg)}`).toBe(false);
      expect(await refusal(channel, arg)).toContain(channel);
    }
    expect(ran).toEqual([]);
  });

  it('checks the sender before the argument', async () => {
    const { refusal, ran } = setUp();
    const inside: Frame = { url: SHELL_URL };
    for (const channel of INVOKE_CHANNELS) {
      const bySender = await refusal(channel, VALID[channel], inside);
      const byArgument = await refusal(channel, BAD);
      // The two checks refuse in words of their own, so which one refused can be told.
      expect(bySender, channel).not.toBe(byArgument);
      // From another frame, a bad argument is refused for the sender: its argument was never looked at.
      expect(await refusal(channel, BAD, inside), channel).toBe(bySender);
    }
    expect(ran).toEqual([]);
  });

  it('never repeats the argument in its error', async () => {
    const { refusal, ran } = setUp();
    const inside: Frame = { url: SHELL_URL };
    const carrying: readonly [InvokeChannel, unknown][] = [
      ['find:query', { id: 'tab-1', query: MARKER }],
      ['nav:go', { id: 'tab-1', url: `https://example.com/${MARKER}` }],
      ['bookmarks:add', { title: MARKER, url: 'https://example.com/' }],
    ];
    for (const [channel, arg] of carrying) {
      expect(INVOKE_GUARDS[channel](arg)).toBe(true);
      expect(await refusal(channel, arg, inside)).not.toContain(MARKER);
    }
    for (const channel of INVOKE_CHANNELS) {
      expect(await refusal(channel, BAD), channel).not.toContain(MARKER);
      expect(await refusal(channel, BAD, inside), channel).not.toContain(MARKER);
      expect(await refusal(channel, MARKER), channel).not.toContain(MARKER);
    }
    expect(ran).toEqual([]);
  });
});
