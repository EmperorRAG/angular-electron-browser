import type { WebContents } from 'electron';
import {
  INVOKE_CHANNELS,
  INVOKE_GUARDS,
  type InvokeArg,
  type InvokeChannel,
  SHELL_URL,
} from '@oriel/contract';
import type { ControlHolder } from '@oriel/contract';
import { describe, expect, it, vi } from 'vitest';
import { vouchedQuestion } from '../extensions/questions';
import type { Ask, Question } from '../extensions/types';
import {
  type InvokeGate,
  type InvokeHandlers,
  closesWindow,
  isWindowUi,
  registerInvokeHandlers,
  verdictOf,
  vouch,
} from './register';
import { commandWords, vouchWords } from './vouch-words';

// P1 writes the question's words; this spec checks that the gate asks with what `vouchedQuestion` makes of the
// extension's name and the request's words, whatever those words are.
vi.mock('../extensions/questions', async (original) => {
  const real = await original<typeof import('../extensions/questions')>();
  return { ...real, vouchedQuestion: vi.fn(real.vouchedQuestion) };
});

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

/** An extension that controls the window. */
const CLAUDE: ControlHolder = { extensionId: 'claude', name: 'Claude' };

/** What the fake gate's `ask` answers: an answer, or a failure. */
type Answer = Awaited<ReturnType<Ask>> | Error;

/**
 * A gate that says who controls the window, whether the run is seeded, and answers each question as told. As the
 * window's does, it counts a question as open from the moment it is asked until it is answered (`asking`).
 */
function fakeGate(
  options: {
    holder?: ControlHolder | null;
    seeded?: boolean;
    answer?: Answer;
    asking?: boolean;
    /** The window's one tab, when it holds one alone. */
    lastTab?: string | null;
  } = {},
) {
  const questions: Question[] = [];
  let holder = options.holder ?? null;
  let answer: Answer =
    options.answer === undefined ? { yes: true, checked: false } : options.answer;
  let open = 0;
  const gate: InvokeGate = {
    controlled: () => holder,
    seeded: options.seeded ?? false,
    asking: () => open > 0 || options.asking === true,
    lastTab: () => options.lastTab ?? null,
    ask: (question) => {
      questions.push(question);
      open += 1;
      const given = answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
      return given.finally(() => {
        open -= 1;
      });
    },
  };
  return {
    gate,
    questions,
    control(next: ControlHolder | null) {
      holder = next;
    },
    answer(next: Answer) {
      answer = next;
    },
  };
}

/** The window UI's view with its own `ipc`, and every handler of the contract recording what it was given. */
function setUp(
  overrides: Partial<Record<InvokeChannel, Handler>> = {},
  gate: InvokeGate = fakeGate().gate,
) {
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
  registerInvokeHandlers(ui as unknown as WebContents, handlers, gate);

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

describe('registerInvokeHandlers, the classes while an extension controls the window', () => {
  /** One request of each class, by the contract's own table. */
  const PERSON_ONLY = 'extensions:enable';
  const VOUCHED = 'data:clear';
  const LEAVES = 'downloads:open';
  const FREE = 'tab:new';

  it('asks nothing, and refuses nothing, while no extension controls the window', async () => {
    const fake = fakeGate({ holder: null });
    const { call, ran } = setUp({}, fake.gate);
    for (const channel of INVOKE_CHANNELS) {
      await expect(call(channel, VALID[channel]), channel).resolves.toEqual({ answer: channel });
    }
    expect(ran).toHaveLength(INVOKE_CHANNELS.length);
    expect(fake.questions).toEqual([]);
  });

  it('asks nothing, and refuses nothing, in a seeded run nobody controls', async () => {
    const fake = fakeGate({ holder: null, seeded: true });
    const { call } = setUp({}, fake.gate);
    await expect(call(LEAVES, VALID[LEAVES])).resolves.toEqual({ answer: LEAVES });
    await expect(call(PERSON_ONLY, VALID[PERSON_ONLY])).resolves.toEqual({ answer: PERSON_ONLY });
    expect(fake.questions).toEqual([]);
  });

  it.each([false, true])(
    'refuses a person-only request, seeded %s, and runs no handler',
    async (seeded) => {
      const fake = fakeGate({ holder: CLAUDE, seeded });
      const { refusal, ran } = setUp({}, fake.gate);
      for (const channel of [
        'extensions:enable',
        'extensions:switch',
        'extensions:restart',
        'extensions:forget-sites',
        'control:hand-over',
        'control:allow-again',
        'ai:add-file',
      ] as const) {
        expect(await refusal(channel, VALID[channel])).toBe(
          `${channel}: refused, an extension controls this window`,
        );
      }
      expect(ran).toEqual([]);
      expect(fake.questions).toEqual([]);
    },
  );

  it('lets a free request by without a question', async () => {
    const fake = fakeGate({ holder: CLAUDE });
    const { call, ran } = setUp({}, fake.gate);
    for (const channel of [
      FREE,
      'control:stop',
      'control:take-back',
      'extensions:command',
    ] as const) {
      await expect(call(channel, VALID[channel])).resolves.toEqual({ answer: channel });
    }
    expect(ran).toHaveLength(4);
    expect(fake.questions).toEqual([]);
  });

  it('asks before a vouched request, with the extension’s name and the request’s words, and runs it on a yes', async () => {
    const fake = fakeGate({ holder: CLAUDE, answer: { yes: true, checked: false } });
    const { call, ran } = setUp({}, fake.gate);
    vi.mocked(vouchedQuestion).mockClear();

    await expect(call(VOUCHED, VALID[VOUCHED])).resolves.toEqual({ answer: VOUCHED });
    const { what, action } = vouchWords(VOUCHED, VALID[VOUCHED]);
    expect(vouchedQuestion).toHaveBeenCalledExactlyOnceWith('Claude', what, action);
    expect(fake.questions).toEqual([vouchedQuestion('Claude', what, action)]);
    expect(fake.questions[0]).toBe(vi.mocked(vouchedQuestion).mock.results[0]?.value);
    expect(ran).toEqual([[VOUCHED, VALID[VOUCHED]]]);
  });

  it.each<[string, Answer]>([
    ['a no', { yes: false, checked: false }],
    ['a no with the box ticked', { yes: false, checked: true }],
    ['a box dismissed, or a window gone', null],
    ['a failure', new Error('the box could not open')],
  ])('refuses a vouched request on %s, and runs no handler', async (_name, answer) => {
    const fake = fakeGate({ holder: CLAUDE, answer });
    const { refusal, ran } = setUp({}, fake.gate);
    expect(await refusal(VOUCHED, VALID[VOUCHED])).toBe(
      `${VOUCHED}: cancelled, the person did not say yes`,
    );
    expect(fake.questions).toHaveLength(1);
    expect(ran).toEqual([]);
  });

  it('runs a vouched request without a question in a seeded run', async () => {
    const fake = fakeGate({ holder: CLAUDE, seeded: true });
    const { call, ran } = setUp({}, fake.gate);
    await expect(call(VOUCHED, VALID[VOUCHED])).resolves.toEqual({ answer: VOUCHED });
    expect(fake.questions).toEqual([]);
    expect(ran).toHaveLength(1);
  });

  it('asks before a request that leaves Oriel, and runs it on a yes alone', async () => {
    const fake = fakeGate({ holder: CLAUDE, answer: { yes: true, checked: false } });
    const { call, refusal, ran } = setUp({}, fake.gate);
    await expect(call(LEAVES, VALID[LEAVES])).resolves.toEqual({ answer: LEAVES });
    const { what, action } = vouchWords(LEAVES, VALID[LEAVES]);
    expect(vouchedQuestion).toHaveBeenLastCalledWith('Claude', what, action);
    fake.answer({ yes: false, checked: false });
    expect(await refusal(LEAVES, VALID[LEAVES])).toBe(
      `${LEAVES}: cancelled, the person did not say yes`,
    );
    expect(ran).toEqual([[LEAVES, VALID[LEAVES]]]);
  });

  it('refuses a request that leaves Oriel in a seeded run, without a question', async () => {
    const fake = fakeGate({ holder: CLAUDE, seeded: true });
    const { refusal, ran } = setUp({}, fake.gate);
    for (const channel of ['downloads:open', 'downloads:show'] as const) {
      expect(await refusal(channel, VALID[channel])).toBe(
        `${channel}: refused, a seeded run opens nothing outside Oriel`,
      );
    }
    expect(await refusal('prompt:external', { id: 'p1', allow: true })).toBe(
      'prompt:external: refused, a seeded run opens nothing outside Oriel',
    );
    expect(ran).toEqual([]);
    expect(fake.questions).toEqual([]);
  });

  it('keeps a page of this computer from the address bar and a new tab, and lets a web address by', async () => {
    const fake = fakeGate({ holder: CLAUDE });
    const { call, refusal, ran } = setUp({}, fake.gate);
    const file = 'file:///Users/someone/.ssh/id_ed25519';
    expect(await refusal('nav:go', { id: 'tab-1', url: file, typed: true })).toBe(
      'nav:go: refused, an extension controls this window',
    );
    expect(await refusal('tab:new', { url: file })).toBe(
      'tab:new: refused, an extension controls this window',
    );
    expect(ran).toEqual([]);
    await expect(call('nav:go', { id: 'tab-1', url: 'https://example.com/' })).resolves.toEqual({
      answer: 'nav:go',
    });
    await expect(call('tab:new', { url: 'https://example.com/' })).resolves.toEqual({
      answer: 'tab:new',
    });
    expect(fake.questions).toEqual([]);

    // The person's own window, which no extension controls, opens it as before.
    const free = setUp({}, fakeGate({ holder: null }).gate);
    await expect(free.call('nav:go', { id: 'tab-1', url: file })).resolves.toEqual({
      answer: 'nav:go',
    });
  });

  it('classes a request by its argument', async () => {
    const fake = fakeGate({ holder: CLAUDE, answer: null });
    const { call, refusal } = setUp({}, fake.gate);
    // A refusal of the site, or a setting that narrows, is free; an allow asks.
    await expect(
      call('prompt:permission', { id: 'p1', allow: false, remember: false }),
    ).resolves.toBeDefined();
    await expect(
      call('permissions:set', {
        origin: 'https://meet.example',
        permission: 'camera',
        setting: 'block',
      }),
    ).resolves.toBeDefined();
    await expect(call('settings:set', { restoreTabs: false })).resolves.toBeDefined();
    expect(fake.questions).toEqual([]);
    expect(
      await refusal('prompt:permission', { id: 'p1', allow: true, remember: false }),
    ).toContain('cancelled');
    expect(await refusal('settings:set', { homepage: 'https://tides.example/' })).toContain(
      'cancelled',
    );
    expect(fake.questions).toHaveLength(2);
  });

  it('checks the sender and the argument before the class, and asks nothing for either', async () => {
    const fake = fakeGate({ holder: CLAUDE });
    const { refusal, ran } = setUp({}, fake.gate);
    const inside = { url: SHELL_URL };
    expect(await refusal(VOUCHED, VALID[VOUCHED], inside)).toBe(
      `${VOUCHED}: refused, the sender is not the window UI`,
    );
    expect(await refusal(VOUCHED, BAD)).toBe(`${VOUCHED}: refused, the argument is not valid`);
    expect(await refusal(PERSON_ONLY, BAD)).toBe(
      `${PERSON_ONLY}: refused, the argument is not valid`,
    );
    expect(fake.questions).toEqual([]);
    expect(ran).toEqual([]);
  });

  it('asks who controls the window at each call', async () => {
    const fake = fakeGate({ holder: null });
    const { call, refusal } = setUp({}, fake.gate);
    await expect(call(PERSON_ONLY, VALID[PERSON_ONLY])).resolves.toBeDefined();
    fake.control(CLAUDE);
    expect(await refusal(PERSON_ONLY, VALID[PERSON_ONLY])).toContain('an extension controls');
    fake.control(null);
    await expect(call(PERSON_ONLY, VALID[PERSON_ONLY])).resolves.toBeDefined();
  });

  it('runs the handler once, after the yes, and not before', async () => {
    let answer: (value: { yes: boolean; checked: boolean }) => void = () => undefined;
    const gate: InvokeGate = {
      controlled: () => CLAUDE,
      seeded: false,
      asking: () => false,
      lastTab: () => null,
      ask: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    };
    const { call, ran } = setUp({}, gate);
    const pending = call(VOUCHED, VALID[VOUCHED]);
    await new Promise((resolve) => setImmediate(resolve));
    expect(ran).toEqual([]);
    answer({ yes: true, checked: false });
    await expect(pending).resolves.toEqual({ answer: VOUCHED });
    expect(ran).toHaveLength(1);
  });
});

describe('closing the window’s last tab while an extension controls the window', () => {
  it('names a close of the window’s one tab alone', () => {
    expect(closesWindow('tab:close', { id: 'tab-1' }, { lastTab: () => 'tab-1' })).toBe(true);
    expect(closesWindow('tab:close', { id: 'tab-2' }, { lastTab: () => 'tab-1' })).toBe(false);
    expect(closesWindow('tab:close', { id: 'tab-1' }, { lastTab: () => null })).toBe(false);
    expect(closesWindow('tab:activate', { id: 'tab-1' }, { lastTab: () => 'tab-1' })).toBe(false);
  });

  it('asks before closing the last tab, in `window.close`’s words, and closes it on a yes', async () => {
    const fake = fakeGate({ holder: CLAUDE, lastTab: 'tab-1' });
    const { call, ran } = setUp({}, fake.gate);
    vi.mocked(vouchedQuestion).mockClear();
    await expect(call('tab:close', { id: 'tab-1' })).resolves.toEqual({ answer: 'tab:close' });
    const { what, action } = commandWords('window.close');
    expect(vouchedQuestion).toHaveBeenCalledExactlyOnceWith('Claude', what, action);
    expect(fake.questions).toHaveLength(1);
    expect(ran).toEqual([['tab:close', { id: 'tab-1' }]]);
  });

  it('keeps the last tab, and so the window, on a no', async () => {
    const fake = fakeGate({
      holder: CLAUDE,
      lastTab: 'tab-1',
      answer: { yes: false, checked: false },
    });
    const { refusal, ran } = setUp({}, fake.gate);
    expect(await refusal('tab:close', { id: 'tab-1' })).toBe(
      'tab:close: cancelled, the person did not say yes',
    );
    expect(ran).toEqual([]);
  });

  it('closes another tab without a question, and the last one without a question while nothing controls the window', async () => {
    const controlled = fakeGate({ holder: CLAUDE, lastTab: 'tab-1' });
    const first = setUp({}, controlled.gate);
    await expect(first.call('tab:close', { id: 'tab-2' })).resolves.toEqual({
      answer: 'tab:close',
    });
    expect(controlled.questions).toEqual([]);
    const free = fakeGate({ holder: null, lastTab: 'tab-1' });
    const second = setUp({}, free.gate);
    await expect(second.call('tab:close', { id: 'tab-1' })).resolves.toEqual({
      answer: 'tab:close',
    });
    expect(free.questions).toEqual([]);
  });

  it('closes the last tab without a question in a seeded run, as `window.close` goes there', async () => {
    const fake = fakeGate({ holder: CLAUDE, lastTab: 'tab-1', seeded: true });
    const { call } = setUp({}, fake.gate);
    await expect(call('tab:close', { id: 'tab-1' })).resolves.toEqual({ answer: 'tab:close' });
    expect(fake.questions).toEqual([]);
  });
});

describe('verdictOf', () => {
  it.each([
    ['free', CLAUDE, false, { kind: 'go' }],
    ['person-only', null, false, { kind: 'go' }],
    ['vouched', null, true, { kind: 'go' }],
    ['person-only', CLAUDE, false, { kind: 'refused', why: 'person-only' }],
    ['person-only', CLAUDE, true, { kind: 'refused', why: 'person-only' }],
    ['vouched', CLAUDE, true, { kind: 'go' }],
    ['leaves', CLAUDE, true, { kind: 'refused', why: 'seeded' }],
    ['vouched', CLAUDE, false, { kind: 'ask', holder: CLAUDE }],
    ['leaves', CLAUDE, false, { kind: 'ask', holder: CLAUDE }],
  ] as const)('%s, held by %j, seeded %s', (reach, holder, seeded, expected) => {
    expect(verdictOf(reach, holder, seeded)).toEqual(expected);
  });

  it.each([
    ['vouched', CLAUDE, false, { kind: 'refused', why: 'asking' }],
    ['leaves', CLAUDE, false, { kind: 'refused', why: 'asking' }],
    ['vouched', CLAUDE, true, { kind: 'go' }],
    ['leaves', CLAUDE, true, { kind: 'refused', why: 'seeded' }],
    ['person-only', CLAUDE, false, { kind: 'refused', why: 'person-only' }],
    ['vouched', null, false, { kind: 'go' }],
    ['free', CLAUDE, false, { kind: 'go' }],
  ] as const)(
    'while a box is open: %s, held by %j, seeded %s',
    (reach, holder, seeded, expected) => {
      expect(verdictOf(reach, holder, seeded, true)).toEqual(expected);
    },
  );
});

describe('one question at a time', () => {
  const VOUCHED = 'data:clear';
  const LEAVES = 'downloads:open';
  const FREE = 'tab:new';

  it('refuses without asking a request that would ask while a box is open on the window', async () => {
    const fake = fakeGate({ holder: CLAUDE, asking: true });
    const { refusal, ran } = setUp({}, fake.gate);
    expect(await refusal(VOUCHED, VALID[VOUCHED])).toBe(
      `${VOUCHED}: refused, a question is open in this window`,
    );
    expect(await refusal(LEAVES, VALID[LEAVES])).toBe(
      `${LEAVES}: refused, a question is open in this window`,
    );
    expect(fake.questions).toEqual([]);
    expect(ran).toEqual([]);
  });

  it('asks once for two requests of the same turn, and refuses the second', async () => {
    const fake = fakeGate({ holder: CLAUDE });
    const { call, ran } = setUp({}, fake.gate);
    const first = call(VOUCHED, VALID[VOUCHED]);
    const second = call(VOUCHED, VALID[VOUCHED]);
    await expect(first).resolves.toEqual({ answer: VOUCHED });
    await expect(second).rejects.toThrow('a question is open in this window');
    expect(fake.questions).toHaveLength(1);
    expect(ran).toHaveLength(1);
  });

  it('asks again once the box is answered', async () => {
    const fake = fakeGate({ holder: CLAUDE });
    const { call } = setUp({}, fake.gate);
    await call(VOUCHED, VALID[VOUCHED]);
    await call(VOUCHED, VALID[VOUCHED]);
    expect(fake.questions).toHaveLength(2);
  });

  it('lets a free request by while a box is open', async () => {
    const fake = fakeGate({ holder: CLAUDE, asking: true });
    const { call } = setUp({}, fake.gate);
    await expect(call(FREE, VALID[FREE])).resolves.toBeDefined();
  });
});

describe('vouch', () => {
  const WORDS = vouchWords('pictures:translate', { id: 'tab-1', from: 'ja' });

  it('answers yes without a question while nothing controls the window', async () => {
    const fake = fakeGate({ holder: null, answer: null });
    await expect(vouch(fake.gate, WORDS)).resolves.toBe(true);
    expect(fake.questions).toEqual([]);
  });

  it('answers yes without a question in a seeded run', async () => {
    const fake = fakeGate({ holder: CLAUDE, seeded: true, answer: null });
    await expect(vouch(fake.gate, WORDS)).resolves.toBe(true);
    expect(fake.questions).toEqual([]);
  });

  it('asks the person with the words it is given, and answers their yes', async () => {
    const fake = fakeGate({ holder: CLAUDE, answer: { yes: true, checked: false } });
    await expect(vouch(fake.gate, WORDS)).resolves.toBe(true);
    expect(fake.questions).toEqual([vouchedQuestion('Claude', WORDS.what, WORDS.action)]);
    expect(vouchedQuestion).toHaveBeenLastCalledWith('Claude', WORDS.what, WORDS.action);
  });

  it.each<[string, Answer]>([
    ['a no', { yes: false, checked: true }],
    ['nothing', null],
    ['a failure', new Error('gone')],
  ])('answers no on %s', async (_name, answer) => {
    const fake = fakeGate({ holder: CLAUDE, answer });
    await expect(vouch(fake.gate, WORDS)).resolves.toBe(false);
  });

  it('answers no without a question while a box is open on the window', async () => {
    const fake = fakeGate({ holder: CLAUDE, asking: true });
    await expect(vouch(fake.gate, WORDS)).resolves.toBe(false);
    expect(fake.questions).toEqual([]);
  });

  it('answers no when the window’s ask throws before it opens a box', async () => {
    const gate: InvokeGate = {
      controlled: () => CLAUDE,
      seeded: false,
      asking: () => false,
      lastTab: () => null,
      ask: () => {
        throw new Error('no box');
      },
    };
    await expect(vouch(gate, WORDS)).resolves.toBe(false);
  });
});
