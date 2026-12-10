import { describe, expect, it } from 'vitest';
import {
  CALL_RATE,
  createBucket,
  createClaude,
  createGate,
  FOUR_OPEN,
  TOO_LARGE,
  UNKNOWN_PROGRAM,
} from './claude';
import { createFakeOriel, createFakeTimers } from './fake-oriel';
import { SECOND_CLIENT, SESSIONS_FULL } from './sessions';
import { TOOL_NAMES } from './tool-args';

async function flush(): Promise<void> {
  for (let n = 0; n < 5; n += 1) {
    await new Promise<void>((done) => setTimeout(done, 0));
  }
}

function setUp() {
  const fake = createFakeOriel();
  const clock = createFakeTimers();
  createClaude({ oriel: fake.oriel, timers: clock.timers }).listen();
  const connect = (client: string, session = client, name = 'Claude Code', version = '2.1.0') =>
    fake.fire('endpoint.connected', { client, name, version, session });
  const call = (client: string, id: number, tool: string, args: unknown = {}) =>
    fake.fire('endpoint.message', { client, data: { op: 'call', id, tool, args } });
  const answers = (client: string) =>
    fake.sent.filter((entry) => entry.client === client).map((entry) => entry.data);
  return { fake, clock, connect, call, answers };
}

/** Makes `targets` hang until the returned function answers it. */
function hangTargets(fake: ReturnType<typeof createFakeOriel>): () => void {
  const waiting: ((value: unknown) => void)[] = [];
  fake.answer('targets', () => new Promise((done) => waiting.push(done)));
  return () => waiting.splice(0).forEach((done) => done({ tabs: [], windows: [], stopped: false }));
}

describe('createClaude', () => {
  it('calls nothing of oriel at load, and listens to the four events', () => {
    const fake = createFakeOriel();
    const claude = createClaude({ oriel: fake.oriel, timers: createFakeTimers().timers });
    expect(fake.touched()).toBe(0);
    claude.listen();
    expect(fake.touched()).toBe(0);
    for (const name of [
      'endpoint.connected',
      'endpoint.message',
      'endpoint.gone',
      'automation.changed',
    ] as const) {
      expect(fake.listeners(name), name).toBe(1);
    }
  });

  it('routes a call to its tool and answers the client that made it', async () => {
    const { fake, connect, call, answers } = setUp();
    connect('c1');
    connect('c2');
    call('c1', 1, 'tabs_context_mcp');
    await flush();
    expect(fake.of('targets')).toEqual([{}]);
    expect(answers('c1')).toEqual([
      {
        op: 'result',
        id: 1,
        content: [
          {
            type: 'text',
            text: 'This session has no tabs. Open one with tabs_create_mcp, or ask the person to hand one over to Claude in Oriel.',
          },
        ],
      },
    ]);
    expect(answers('c2')).toEqual([]);
  });

  it('answers a fifth open call busy', async () => {
    const { fake, connect, call, answers } = setUp();
    const release = hangTargets(fake);
    connect('c1');
    for (let id = 1; id <= 5; id += 1) {
      call('c1', id, 'tabs_context_mcp');
    }
    await flush();
    expect(answers('c1')).toEqual([{ op: 'error', id: 5, code: 'busy', message: FOUR_OPEN }]);
    release();
    await flush();
    expect(
      answers('c1')
        .map((data) => (data as { id: number }).id)
        .sort(),
    ).toEqual([1, 2, 3, 4, 5]);
  });

  it('refuses an id that is open already', async () => {
    const { fake, connect, call, answers } = setUp();
    hangTargets(fake);
    connect('c1');
    call('c1', 7, 'tabs_context_mcp');
    call('c1', 7, 'tabs_context_mcp');
    await flush();
    expect(answers('c1')).toEqual([
      {
        op: 'error',
        id: 7,
        code: 'arguments',
        message: 'Call 7 is open already; give each call an id of its own.',
      },
    ]);
  });

  it('answers an unknown tool with the list of tools, the bridge own among the unknown', async () => {
    const { connect, call, answers } = setUp();
    connect('c1');
    call('c1', 1, 'find');
    call('c1', 2, 'oriel_status');
    await flush();
    const said = answers('c1') as { code: string; message: string }[];
    expect(said.map((data) => data.code)).toEqual(['unknown-tool', 'unknown-tool']);
    expect(said[0]?.message).toBe(
      `Claude in Oriel has no tool "find". Its tools are: ${TOOL_NAMES.join(', ')}.`,
    );
  });

  it('answers arguments a tool does not take, in words', async () => {
    const { fake, connect, call, answers } = setUp();
    connect('c1');
    call('c1', 1, 'navigate', { tabId: 0, url: 'x' });
    await flush();
    expect(answers('c1')).toEqual([
      {
        op: 'error',
        id: 1,
        code: 'arguments',
        message: 'tabId must be a whole number from 1 to 2147483647.',
      },
    ]);
    expect(fake.calls).toEqual([]);
  });

  it('drops what is not a message, unanswered', async () => {
    const { fake, connect, answers } = setUp();
    connect('c1');
    for (const data of [
      null,
      'call',
      { op: 'call', id: 0, tool: 'navigate', args: {} },
      { op: 'call', id: 1, tool: 'navigate' },
    ]) {
      fake.fire('endpoint.message', { client: 'c1', data });
    }
    await flush();
    expect(answers('c1')).toEqual([]);
  });

  it('drops the answer of a cancelled call, and sends nothing for it', async () => {
    const { fake, connect, call, answers } = setUp();
    const release = hangTargets(fake);
    connect('c1');
    call('c1', 1, 'tabs_context_mcp');
    call('c1', 2, 'tabs_context_mcp');
    fake.fire('endpoint.message', { client: 'c1', data: { op: 'cancel', id: 1 } });
    fake.fire('endpoint.message', { client: 'c1', data: { op: 'cancel', id: 99 } });
    release();
    await flush();
    expect(answers('c1').map((data) => (data as { id: number }).id)).toEqual([2]);
  });

  it('keeps a cancelled call among the four until it settles, and starts nothing of it after the cancel', async () => {
    const { fake, connect, call, answers } = setUp();
    const handed = {
      tabs: [
        {
          tab: 't1',
          window: 'w1',
          url: 'https://example.com/',
          title: 'Example',
          how: 'handed',
          onShow: true,
          size: { width: 10, height: 10 },
          refused: [],
        },
      ],
      windows: [],
      stopped: false,
    };
    fake.answer('targets', () => handed);
    fake.answer('capture', () => ({
      mime: 'image/png',
      data: 'A',
      width: 10,
      height: 10,
      viewport: { width: 10, height: 10 },
      scale: 1,
      notes: [],
    }));
    connect('c1');
    call('c1', 1, 'tabs_context_mcp');
    await flush();
    call('c1', 2, 'computer', { tabId: 1, action: 'screenshot' });
    await flush();
    expect(answers('c1').map((data) => (data as { op: string }).op)).toEqual(['result', 'result']);
    // Each click first asks targets for the view's size, which now hangs; then it would press.
    const waiting: ((value: unknown) => void)[] = [];
    fake.answer('targets', () => new Promise((done) => waiting.push(done)));
    for (let id = 3; id <= 6; id += 1) {
      call('c1', id, 'computer', { tabId: 1, action: 'left_click', coordinate: [5, 5] });
      fake.fire('endpoint.message', { client: 'c1', data: { op: 'cancel', id } });
    }
    call('c1', 7, 'computer', { tabId: 1, action: 'left_click', coordinate: [5, 5] });
    await flush();
    expect(answers('c1').slice(2)).toEqual([
      { op: 'error', id: 7, code: 'busy', message: FOUR_OPEN },
    ]);
    // An id still counted is still open.
    call('c1', 3, 'tabs_context_mcp');
    await flush();
    expect(answers('c1')[3]).toMatchObject({ op: 'error', id: 3, code: 'busy' });
    waiting.splice(0).forEach((done) => done(handed));
    await flush();
    expect(fake.of('pointer')).toEqual([]);
    expect(answers('c1')).toHaveLength(4);
    // Settled, the cancelled calls free their places.
    fake.answer('targets', () => handed);
    fake.answer('pointer', () => ({ reached: 'page' }));
    call('c1', 8, 'computer', { tabId: 1, action: 'left_click', coordinate: [5, 5] });
    await flush();
    expect(answers('c1')[4]).toMatchObject({ op: 'result', id: 8 });
    expect(fake.of('pointer')).toHaveLength(1);
  });

  it('takes at most the burst of calls at once and the rate after, dropping the rest unanswered', async () => {
    const { clock, connect, call, answers } = setUp();
    connect('c1');
    for (let id = 1; id <= CALL_RATE.burst + 10; id += 1) {
      call('c1', id, 'find');
    }
    await flush();
    expect(answers('c1')).toHaveLength(CALL_RATE.burst);
    clock.advance(1_000);
    for (let id = 100; id < 100 + CALL_RATE.burst; id += 1) {
      call('c1', id, 'find');
    }
    await flush();
    expect(answers('c1')).toHaveLength(CALL_RATE.burst + CALL_RATE.perSecond);
  });

  it('sends nothing for the calls of a client that went, and its session notes it', async () => {
    const { fake, connect, call, answers } = setUp();
    const release = hangTargets(fake);
    connect('c1');
    call('c1', 1, 'tabs_context_mcp');
    fake.fire('endpoint.gone', { client: 'c1' });
    release();
    await flush();
    expect(answers('c1')).toEqual([]);
  });

  it('replaces an answer too large to send by an arguments error', async () => {
    const { fake, connect, call, answers } = setUp();
    fake.sendAnswer((data) => ((data as { op: string }).op === 'result' ? 'too-large' : 'sent'));
    connect('c1');
    call('c1', 3, 'tabs_context_mcp');
    await flush();
    expect(answers('c1')).toEqual([
      expect.objectContaining({ op: 'result', id: 3 }),
      { op: 'error', id: 3, code: 'arguments', message: TOO_LARGE },
    ]);
  });

  it('answers invalid when a listener meets an exception, and keeps going', async () => {
    const { fake, connect, call, answers } = setUp();
    connect('c1');
    const hostile = new Proxy(
      { op: 'call', id: 4, tool: 'tabs_context_mcp', args: {} },
      {
        get(target, key) {
          if (key === 'args') {
            throw new Error('boom');
          }
          return Reflect.get(target, key);
        },
      },
    );
    expect(() => fake.fire('endpoint.message', { client: 'c1', data: hostile })).not.toThrow();
    await flush();
    expect(answers('c1')).toEqual([
      { op: 'error', id: 4, code: 'invalid', message: 'That did not work in Oriel.' },
    ]);
    call('c1', 5, 'tabs_context_mcp');
    await flush();
    expect(answers('c1')[1]).toMatchObject({ op: 'result', id: 5 });
    expect(() => fake.fire('endpoint.connected', null)).not.toThrow();
    expect(() => fake.fire('endpoint.gone', 42)).not.toThrow();
  });

  it('answers a second program of the same session busy', async () => {
    const { connect, call, answers } = setUp();
    connect('c1', 'work');
    connect('c2', 'work');
    call('c2', 1, 'tabs_context_mcp');
    await flush();
    expect(answers('c2')).toEqual([
      { op: 'error', id: 1, code: 'busy', message: SECOND_CLIENT('work') },
    ]);
    expect(SECOND_CLIENT('work')).toBe(
      'Session work is in use by another program. Give this one another session name (ORIEL_AGENT_SESSION, or --session on the command line).',
    );
  });

  it('answers busy when eight sessions have live programs, and a program it does not know invalid', async () => {
    const { connect, call, answers } = setUp();
    for (let n = 1; n <= 9; n += 1) {
      connect(`c${n}`);
    }
    call('c9', 1, 'tabs_context_mcp');
    call('stranger', 1, 'tabs_context_mcp');
    await flush();
    expect(answers('c9')).toEqual([{ op: 'error', id: 1, code: 'busy', message: SESSIONS_FULL }]);
    expect(answers('stranger')).toEqual([
      { op: 'error', id: 1, code: 'invalid', message: UNKNOWN_PROGRAM },
    ]);
  });

  it('updates the view when a program connects and when it goes', async () => {
    const { fake, connect } = setUp();
    connect('c1', 's1', 'Claude Code', '2.1.0');
    connect('c2', 's2', 'oriel-agent', '1.0.0');
    fake.fire('endpoint.gone', { client: 'c1' });
    fake.fire('endpoint.gone', { client: 'c2' });
    await flush();
    expect(fake.views).toEqual([
      {
        lines: [{ text: 'Claude Code 2.1.0 is connected.', tone: 'normal' }],
        buttons: [],
        badge: '1',
      },
      {
        lines: [
          { text: 'Claude Code 2.1.0 is connected.', tone: 'normal' },
          { text: 'oriel-agent 1.0.0 is connected.', tone: 'normal' },
        ],
        buttons: [],
        badge: '2',
      },
      {
        lines: [{ text: 'oriel-agent 1.0.0 is connected.', tone: 'normal' }],
        buttons: [],
        badge: '1',
      },
      { lines: [{ text: 'No program is connected.', tone: 'muted' }], buttons: [], badge: null },
    ]);
  });

  it('asks targets anew after automation.changed', async () => {
    const { fake, connect, call } = setUp();
    connect('c1');
    fake.answer('capture', () => ({
      mime: 'image/png',
      data: 'A',
      width: 10,
      height: 10,
      viewport: { width: 10, height: 10 },
      scale: 1,
      notes: [],
    }));
    call('c1', 1, 'tabs_context_mcp');
    await flush();
    call('c1', 2, 'oriel_windows');
    await flush();
    fake.fire('automation.changed', {});
    call('c1', 3, 'oriel_windows');
    await flush();
    expect(fake.of('targets')).toHaveLength(3);
  });

  it('releases the tabs of a session dropped 30 minutes after its last program left', async () => {
    const { fake, clock, connect, call } = setUp();
    fake.answer('open', () => ({ tab: 'x1', url: 'https://example.com/', title: '' }));
    connect('c1');
    call('c1', 1, 'tabs_create_mcp', { url: 'https://example.com/' });
    await flush();
    fake.fire('endpoint.gone', { client: 'c1' });
    clock.advance(1_800_000);
    await flush();
    expect(fake.of('release')).toEqual([{ tab: 'x1' }]);
  });
});

describe('createBucket', () => {
  it('gives the burst at once, then refills at the rate, never past the burst', () => {
    let now = 0;
    const bucket = createBucket({ perSecond: 2, burst: 3 }, () => now);
    expect([bucket.take(), bucket.take(), bucket.take(), bucket.take()]).toEqual([
      true,
      true,
      true,
      false,
    ]);
    now = 499;
    expect(bucket.take()).toBe(false);
    now = 500;
    expect(bucket.take()).toBe(true);
    now = 60_000;
    expect([bucket.take(), bucket.take(), bucket.take(), bucket.take()]).toEqual([
      true,
      true,
      true,
      false,
    ]);
  });
});

describe('createGate', () => {
  it('runs at most so many at once, the rest in order', async () => {
    const gate = createGate(2);
    const started: number[] = [];
    const finishers: (() => void)[] = [];
    const task = (n: number) => () =>
      new Promise<number>((done) => {
        started.push(n);
        finishers.push(() => done(n));
      });
    const all = [1, 2, 3, 4].map((n) => gate(task(n)));
    expect(started).toEqual([1, 2]);
    finishers[0]?.();
    await flush();
    expect(started).toEqual([1, 2, 3]);
    finishers.slice(1).forEach((finish) => finish());
    await flush();
    finishers.slice(3).forEach((finish) => finish());
    expect(await Promise.all(all)).toEqual([1, 2, 3, 4]);
  });

  it('passes a failure on and frees its place', async () => {
    const gate = createGate(1);
    await expect(gate(() => Promise.reject(new Error('no')))).rejects.toThrow('no');
    await expect(
      gate(() => {
        throw new Error('sync');
      }),
    ).rejects.toThrow('sync');
    expect(await gate(() => Promise.resolve(3))).toBe(3);
  });
});
