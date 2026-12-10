/**
 * The automation service over the real modules it is made of (`hit.ts`, `input.ts`, `chords.ts`, `refs.ts`,
 * `outline.ts`, `capture.ts`, `picture.ts`, …): nothing of Oriel's own is mocked. The fakes stand only at the true
 * edges: the doors, the extensions service, the image kit and the timers (`automationRig`).
 */
import { NO_CONTROL } from '@oriel/contract';
import { describe, expect, it } from 'vitest';
import {
  automationRig,
  EPOCH,
  type FakeTabDoor,
  fakeMenu,
  type Rig,
  settleMicrotasks,
} from '../../testing/automation-fakes';
import { siteQuestion } from '../extensions/questions';
import { createAutomation } from './automation';
import { OPENING_MS, REST_GAP_MS, REST_MS } from './automation-ops';
import type { Picture, ViewInput } from './doors';

const SITE = 'https://example.com';
/** A tab's first settle, with a poll to spare. */
const QUIET = 600;
/** `Accessibility.getFullAXTree`'s answer as the protocol gives it: a root web area with one button under it. */
const TREE = {
  nodes: [
    {
      nodeId: '1',
      ignored: false,
      role: { type: 'internalRole', value: 'RootWebArea' },
      name: { type: 'computedString', value: '' },
      childIds: ['2'],
      backendDOMNodeId: 1_000,
    },
    {
      nodeId: '2',
      parentId: '1',
      ignored: false,
      role: { type: 'role', value: 'button' },
      name: { type: 'computedString', value: 'Go' },
      childIds: [],
      backendDOMNodeId: 5,
    },
  ],
};

function rigged(options: Parameters<typeof automationRig>[1] = {}): Rig {
  return automationRig(createAutomation, options);
}

function answerPage(door: FakeTabDoor): void {
  door.protocol.answers.set('Page.getFrameTree', { frameTree: { frame: { id: 'main' } } });
  door.protocol.answers.set('Accessibility.getFullAXTree', TREE);
}

/**
 * A press that stays in flight for as long as its call lasts: the tab is not on show, and its door's `fit`, which
 * every press of a tab not on show awaits first (AM-3), never ends. (A page that never answers the protocol does
 * not keep a press in flight: each protocol step has five seconds, and `nodeAt` without an answer lets it go on.)
 */
function hangPresses(door: FakeTabDoor): void {
  door.state.onShow = false;
  door.fit = () => {
    door.calls.push('fit');
    return new Promise<void>(() => undefined);
  };
}

/**
 * A press held in flight as `hangPresses` holds it, until the test lets the tab's `fit` end: the page's late answer,
 * which comes after the call has been answered, so that the test can see it press nothing.
 */
function stallPresses(door: FakeTabDoor): () => void {
  door.state.onShow = false;
  let release = (): void => undefined;
  door.fit = () => {
    door.calls.push('fit');
    return new Promise<void>((resolve) => (release = resolve));
  };
  return () => release();
}

/**
 * The view refuses the first event `when` picks by throwing, as Electron's `sendInputEvent` may: what went down
 * before it stays held (`input.ts` notes an event once it is sent), for Stop, a time limit or the next holder to
 * let go of.
 */
function breakAt(door: FakeTabDoor, when: (event: ViewInput) => boolean): void {
  const input = door.input.bind(door);
  let broken = false;
  door.input = (event) => {
    if (!broken && when(event)) {
      broken = true;
      throw new Error('The view refused the event.');
    }
    return input(event);
  };
}

/** Leaves the key A held on the tab: its key down went, its character did not. */
async function holdKey(rig: Rig, door: FakeTabDoor, tab = 't1'): Promise<void> {
  breakAt(door, (event) => event.kind === 'char');
  expect(await rig.call('keys', { target: { tab }, chords: ['a'] })).toEqual({
    ok: false,
    error: 'failed',
    detail: 'gone',
  });
}

/** Leaves the left button held on the tab: a drag whose first move with the button down did not go. */
async function holdButton(rig: Rig, door: FakeTabDoor, tab = 't1'): Promise<void> {
  breakAt(door, (event) => event.kind === 'move' && event.held.includes('left'));
  expect(
    await rig.call('pointer', {
      target: { tab },
      action: 'drag',
      from: { x: 1, y: 1 },
      at: { x: 5, y: 5 },
    }),
  ).toEqual({ ok: false, error: 'failed', detail: 'gone' });
}

/** A tab of `w1` handed to `ext`, its site allowed for it. */
async function handed(
  rig: Rig,
  tabId = 't1',
  ext = 'claude',
  url = `${SITE}/`,
): Promise<FakeTabDoor> {
  const door = rig.addTab(tabId, { url });
  answerPage(door);
  rig.extensions.sites.set(`${ext} ${new URL(url).origin}`, 'allow');
  rig.automation.handOver(tabId, ext);
  // Attached once its first load has stopped: a quiet half second of its document.
  await rig.clock.advance(QUIET);
  return door;
}

const tree = (target: object): object => ({ target, filter: 'all', depth: 5, maxChars: 1_000 });
const shot = (target: object): object => ({
  target,
  fit: { maxEdge: 1_568, maxTokens: 1_568 },
  format: 'jpeg',
});

describe('each call, step by step', () => {
  it('answers unknown for an operation that is not an own key of the table', async () => {
    const rig = rigged();
    expect(await rig.call('toString', {})).toEqual({ ok: false, error: 'unknown' });
    expect(await rig.call('nothing', {})).toEqual({ ok: false, error: 'unknown' });
  });

  it('answers arguments with invalid when the guard refuses', async () => {
    const rig = rigged();
    expect(await rig.call('targets', { extra: 1 })).toEqual({
      ok: false,
      error: 'arguments',
      detail: 'invalid',
    });
  });
});

describe('permissions', () => {
  it('refuses an extension without automation, with no detail', async () => {
    const rig = rigged({ granted: { claude: [] } });
    expect(await rig.call('targets', {})).toEqual({ ok: false, error: 'permission' });
  });

  it('refuses a window target without interface switched on, with no detail', async () => {
    const rig = rigged();
    expect(await rig.call('tree', tree({ window: 'w1' }))).toEqual({
      ok: false,
      error: 'permission',
    });
    expect(rig.window.ui.protocol.attaches).toBe(0);
  });

  it('refuses command without interface, with no detail', async () => {
    const rig = rigged();
    expect(await rig.call('command', { window: 'w1', id: 'find.open' })).toEqual({
      ok: false,
      error: 'permission',
    });
    expect(rig.window.commands).toEqual([]);
  });

  it('asks interface of a resize only when the window shows none of its tabs', async () => {
    const rig = rigged();
    const resize = { window: 'w1', width: 800, height: 600 };
    expect(await rig.call('resize', resize)).toEqual({ ok: false, error: 'permission' });
    await handed(rig);
    rig.window.state.activeTab = 't1';
    expect(await rig.call('resize', resize)).toEqual({
      ok: true,
      value: { width: 800, height: 600 },
    });
  });

  it("answers not-yours for another extension's tab, and for a tab never handed", async () => {
    const rig = rigged({ granted: { claude: ['automation'], other: ['automation'] } });
    await handed(rig, 't1', 'other');
    rig.addTab('t2');
    expect(await rig.call('tree', tree({ tab: 't1' }))).toEqual({
      ok: false,
      error: 'permission',
      detail: 'not-yours',
    });
    expect(await rig.call('tree', tree({ tab: 't2' }))).toEqual({
      ok: false,
      error: 'permission',
      detail: 'not-yours',
    });
  });

  it('never lists a private window: no door is handed for it, and nothing finds it', async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    const answer = await rig.call('targets', {});
    expect(answer).toEqual({
      ok: true,
      value: {
        tabs: [],
        windows: [
          {
            window: 'w1',
            size: { width: 1000, height: 700 },
            interface: true,
            controlled: false,
          },
        ],
        stopped: false,
      },
    });
    expect(await rig.call('tree', tree({ window: 'private-1' }))).toEqual({
      ok: false,
      error: 'failed',
      detail: 'gone',
    });
    expect(await rig.call('tree', tree({ tab: 'private-tab' }))).toEqual({
      ok: false,
      error: 'failed',
      detail: 'gone',
    });
  });
});

describe('the site question', () => {
  async function asked(rig: Rig): Promise<FakeTabDoor> {
    const door = rig.addTab('t1', { url: 'https://asked.test/page' });
    answerPage(door);
    rig.automation.handOver('t1', 'claude');
    await rig.clock.advance(QUIET);
    return door;
  }

  it("opens one question in the tab's window with P1's words and answers site-asked at once", async () => {
    const rig = rigged();
    await asked(rig);
    expect(await rig.call('tree', tree({ tab: 't1' }))).toEqual({
      ok: false,
      error: 'permission',
      detail: 'site-asked',
    });
    expect(rig.window.asks).toHaveLength(1);
    expect(rig.window.asks[0]?.question).toEqual(
      siteQuestion('Name of claude', 'https://asked.test'),
    );
    expect(await rig.call('capture', shot({ tab: 't1' }))).toMatchObject({ detail: 'site-asked' });
    expect(rig.window.asks).toHaveLength(1);
  });

  it('keeps allow when the person says yes with the box', async () => {
    const rig = rigged();
    await asked(rig);
    await rig.call('tree', tree({ tab: 't1' }));
    rig.window.asks[0]?.answer({ yes: true, checked: true });
    await settleMicrotasks();
    expect(rig.extensions.kept).toEqual([
      { id: 'claude', origin: 'https://asked.test', setting: 'allow' },
    ]);
    expect(await rig.call('tree', tree({ tab: 't1' }))).toMatchObject({ ok: true });
    expect(rig.extensions.delivered).toContainEqual({ id: 'claude', name: 'automation.changed' });
  });

  it('keeps block when the person says no with the box', async () => {
    const rig = rigged();
    await asked(rig);
    await rig.call('tree', tree({ tab: 't1' }));
    rig.window.asks[0]?.answer({ yes: false, checked: true });
    await settleMicrotasks();
    expect(rig.extensions.kept).toEqual([
      { id: 'claude', origin: 'https://asked.test', setting: 'block' },
    ]);
    expect(await rig.call('tree', tree({ tab: 't1' }))).toMatchObject({ detail: 'site-refused' });
  });

  it('lets a yes without the box pass for the run, and keeps nothing', async () => {
    const rig = rigged();
    await asked(rig);
    await rig.call('tree', tree({ tab: 't1' }));
    rig.window.asks[0]?.answer({ yes: true, checked: false });
    await settleMicrotasks();
    expect(rig.extensions.kept).toEqual([]);
    expect(await rig.call('tree', tree({ tab: 't1' }))).toMatchObject({ ok: true });
    expect(rig.window.asks).toHaveLength(1);
  });

  it('refuses for the run after a no without the box', async () => {
    const rig = rigged();
    await asked(rig);
    await rig.call('tree', tree({ tab: 't1' }));
    rig.window.asks[0]?.answer({ yes: false, checked: false });
    await settleMicrotasks();
    expect(rig.extensions.kept).toEqual([]);
    expect(await rig.call('tree', tree({ tab: 't1' }))).toMatchObject({ detail: 'site-refused' });
  });

  it('forgets a yes for the run once the code under the id changes or goes, and asks again', async () => {
    const rig = rigged();
    await asked(rig);
    await rig.call('tree', tree({ tab: 't1' }));
    rig.window.asks[0]?.answer({ yes: true, checked: false });
    await settleMicrotasks();
    expect(await rig.call('tree', tree({ tab: 't1' }))).toMatchObject({ ok: true });
    // Part C: another folder's code now holds the id (or it was removed, and loaded again).
    rig.automation.forget('claude');
    expect(await rig.call('tree', tree({ tab: 't1' }))).toMatchObject({ detail: 'site-asked' });
    expect(rig.window.asks).toHaveLength(2);
  });

  it('dismisses an open site question when the code changes, and keeps nothing of a late answer', async () => {
    const rig = rigged();
    await asked(rig);
    await rig.call('tree', tree({ tab: 't1' }));
    const question = rig.window.asks[0];
    rig.automation.forget('claude');
    expect(question?.signal?.aborted).toBe(true);
    // An answer that comes after all is about the code that went.
    question?.answer({ yes: true, checked: true });
    await settleMicrotasks();
    expect(rig.extensions.kept).toEqual([]);
    expect(await rig.call('tree', tree({ tab: 't1' }))).toMatchObject({ detail: 'site-asked' });
    expect(rig.window.asks).toHaveLength(2);
  });

  it('asks again after a dismissed question', async () => {
    const rig = rigged();
    await asked(rig);
    await rig.call('tree', tree({ tab: 't1' }));
    rig.window.asks[0]?.answer(null);
    await settleMicrotasks();
    expect(await rig.call('tree', tree({ tab: 't1' }))).toMatchObject({ detail: 'site-asked' });
    expect(rig.window.asks).toHaveLength(2);
  });

  it('asks nothing while every-site is on (and so in a seeded run, where the record says allow)', async () => {
    const rig = rigged();
    await asked(rig);
    rig.extensions.sites.set('claude https://asked.test', 'allow');
    expect(await rig.call('tree', tree({ tab: 't1' }))).toMatchObject({ ok: true });
    expect(rig.window.asks).toEqual([]);
    // A seeded run asks the extension's record as any run does: `extensions.site` answers allow for the seeded
    // extension, and the service allows nothing beyond the record (a kept block stays a block).
    const seeded = rigged({ seeded: true });
    await asked(seeded);
    seeded.extensions.sites.set('claude https://asked.test', 'allow');
    expect(await seeded.call('tree', tree({ tab: 't1' }))).toMatchObject({ ok: true });
    seeded.extensions.sites.set('claude https://asked.test', 'block');
    expect(await seeded.call('tree', tree({ tab: 't1' }))).toMatchObject({
      detail: 'site-refused',
    });
    expect(seeded.window.asks).toEqual([]);
  });

  it('answers site-asked, not asking, while its own question about that site is the box on the window', async () => {
    const rig = rigged();
    await asked(rig);
    rig.addTab('t2', { url: 'https://example.com/' });
    rig.extensions.sites.set('claude https://example.com', 'allow');
    rig.automation.handOver('t2', 'claude');
    await rig.clock.advance(QUIET);
    expect(await rig.call('tree', tree({ tab: 't1' }))).toMatchObject({ detail: 'site-asked' });
    expect(rig.window.asking()).toBe(true);
    // The same site again: what it waits for.
    expect(await rig.call('tree', tree({ tab: 't1' }))).toMatchObject({ detail: 'site-asked' });
    expect(await rig.call('open', { url: 'https://asked.test/other' })).toMatchObject({
      detail: 'site-asked',
    });
    // Another site in that window: the box is open, and the window takes nothing.
    expect(await rig.call('tree', tree({ tab: 't2' }))).toEqual({
      ok: false,
      error: 'busy',
      detail: 'asking',
    });
    expect(rig.window.asks).toHaveLength(1);
  });
});

describe('the site check before and after', () => {
  it('answers a tree whose tab moved to a site not allowed with the code and no data', async () => {
    const rig = rigged();
    const door = await handed(rig);
    door.protocol.answers.set('Accessibility.getFullAXTree', () => {
      door.moveDocument('https://elsewhere.test/');
      return TREE;
    });
    expect(await rig.call('tree', tree({ tab: 't1' }))).toEqual({
      ok: false,
      error: 'permission',
      detail: 'site-asked',
    });
    // The question is a box of the system's on the window: while it is open the window takes nothing.
    rig.window.asks[0]?.answer(null);
    await settleMicrotasks();
    rig.extensions.sites.set('claude https://blocked.test', 'block');
    door.state.url = `${SITE}/`;
    door.protocol.answers.set('Accessibility.getFullAXTree', () => {
      door.moveDocument('https://blocked.test/');
      return TREE;
    });
    expect(await rig.call('tree', tree({ tab: 't1' }))).toEqual({
      ok: false,
      error: 'permission',
      detail: 'site-refused',
    });
  });

  it('answers a capture whose tab moved with the code and no data', async () => {
    const rig = rigged();
    const door = await handed(rig);
    const picture = door.state.picture;
    door.capture = () => {
      door.moveDocument('https://blocked.test/');
      return Promise.resolve(picture);
    };
    rig.extensions.sites.set('claude https://blocked.test', 'block');
    expect(await rig.call('capture', shot({ tab: 't1' }))).toEqual({
      ok: false,
      error: 'permission',
      detail: 'site-refused',
    });
  });

  it('refuses a page that is not a web page, and a file: page, as not-allowed', async () => {
    const rig = rigged();
    const door = await handed(rig);
    door.state.shows = 'internal';
    expect(await rig.call('tree', tree({ tab: 't1' }))).toMatchObject({ detail: 'not-allowed' });
    door.state.shows = 'web';
    door.state.url = 'file:///Users/someone/a.html';
    expect(await rig.call('tree', tree({ tab: 't1' }))).toMatchObject({ detail: 'not-allowed' });
  });

  it.each([
    'file:///etc/hosts',
    'oriel://settings/',
    'javascript:alert(1)',
    'data:text/html,x',
    'blob:https://example.com/1',
    'view-source:https://example.com/',
    'devtools://devtools/x',
    'about:blank',
  ])('answers open and navigate to %s not-allowed, never calling the door', async (url) => {
    const rig = rigged();
    const door = await handed(rig);
    expect(await rig.call('open', { url })).toEqual({
      ok: false,
      error: 'permission',
      detail: 'not-allowed',
    });
    expect(await rig.call('navigate', { tab: 't1', url })).toEqual({
      ok: false,
      error: 'permission',
      detail: 'not-allowed',
    });
    expect(rig.opened).toEqual([]);
    expect(door.calls.filter((call) => call.startsWith('navigate'))).toEqual([]);
  });
});

describe("Stop's order", () => {
  it('stops at once, answers the press in flight, lets go, detaches, dismisses, releases, then publishes once', async () => {
    const rig = rigged();
    const t1 = await handed(rig, 't1');
    // An opened tab.
    const opening = rig.call('open', { url: `${SITE}/new` });
    await rig.clock.advance(1_000);
    const opened = await opening;
    expect(opened).toMatchObject({ ok: true, value: { tab: 'new1' } });
    // A menu its page offered after automation's right-click.
    expect(
      await rig.call('pointer', {
        target: { tab: 'new1' },
        action: 'click',
        at: { x: 5, y: 5 },
        button: 'right',
      }),
    ).toEqual({ ok: true, value: { reached: 'page' } });
    expect(rig.automation.takesMenu('new1')).toBe(true);
    const menu = fakeMenu(['Back', 'Reload']);
    rig.automation.offerMenu('new1', menu);
    expect(await rig.call('menu', { target: { tab: 'new1' } })).toMatchObject({
      ok: true,
      value: { items: [{ label: 'Back' }, { label: 'Reload' }] },
    });
    rig.automation.offerMenu('new1', menu);
    // A key and a button held: two calls the view broke off between a key's down and its up, and a drag's down
    // and its up.
    await holdKey(rig, t1);
    await holdButton(rig, t1);
    expect(t1.inputs.map((event) => event.kind)).toEqual(['keyDown', 'move', 'down']);
    // An open site question, in a window of its own (the box keeps every call out of its window).
    const w2 = rig.addWindow('w2');
    const t3 = rig.addTab('t3', { url: 'https://asked.test/', windowId: 'w2' });
    answerPage(t3);
    rig.automation.handOver('t3', 'claude');
    await rig.clock.advance(QUIET);
    expect(await rig.call('tree', tree({ tab: 't3' }))).toMatchObject({ detail: 'site-asked' });
    const question = w2.asks[0];
    // A press in flight.
    hangPresses(t1);
    const press = rig.call('pointer', {
      target: { tab: 't1' },
      action: 'click',
      at: { x: 5, y: 5 },
    });
    await settleMicrotasks();
    rig.log.length = 0;

    rig.automation.stop('claude');
    expect(await rig.call('targets', {})).toEqual({
      ok: false,
      error: 'stopped',
      detail: 'stopped',
    });
    expect(await press).toEqual({ ok: false, error: 'stopped', detail: 'stopped' });
    await rig.clock.advance(0);

    const at = (entry: string): number => rig.log.indexOf(entry);
    const released = Math.max(at('input:t1:keyUp'), at('input:t1:up'));
    expect(at('input:t1:keyUp')).toBeGreaterThanOrEqual(0);
    expect(at('input:t1:up')).toBeGreaterThanOrEqual(0);
    // Let go through `input.ts`'s own record: the button where the pointer last was, then the key, once each.
    expect(t1.inputs.slice(3)).toEqual([
      { kind: 'up', x: 1, y: 1, button: 'left', clicks: 1, modifiers: [] },
      { kind: 'keyUp', keyCode: 'A', modifiers: [] },
    ]);
    const focus = at('send:t1:Emulation.setFocusEmulationEnabled');
    const metrics = at('send:t1:Emulation.clearDeviceMetricsOverride');
    const detached = at('detach:t1');
    const dismissed = at('dismiss:w2');
    const published = at('publish:w1');
    expect(released).toBeLessThan(focus);
    expect(focus).toBeLessThan(metrics);
    expect(metrics).toBeLessThan(detached);
    expect(detached).toBeLessThan(dismissed);
    expect(dismissed).toBeLessThan(published);
    // One publish a window, at the end.
    expect(rig.log.filter((entry) => entry.startsWith('publish:'))).toEqual([
      'publish:w1',
      'publish:w2',
    ]);
    expect(
      t1.protocol.sent.filter((call) => call.method === 'Emulation.setFocusEmulationEnabled').at(-1)
        ?.params,
    ).toEqual({ enabled: false });
    expect(rig.log).toContain('detach:new1');
    expect(rig.log).toContain('detach:t3');
    expect(question?.signal?.aborted).toBe(true);
    expect(rig.automation.control('w1')).toEqual({
      tabs: {},
      window: null,
      stopped: [{ extensionId: 'claude', name: 'Name of claude' }],
    });
    expect(rig.extensions.holding.get('claude')).toBe(0);
    expect(rig.extensions.delivered.at(-1)).toEqual({ id: 'claude', name: 'automation.changed' });

    rig.automation.allowAgain('claude');
    expect(await rig.call('targets', {})).toMatchObject({ ok: true, value: { stopped: false } });
    expect(rig.automation.control('w1')).toBe(NO_CONTROL);
    // The offered menu went with the Stop: handed over again, the tab offers nothing, and nothing was chosen.
    rig.automation.handOver('new1', 'claude');
    await rig.clock.advance(QUIET);
    expect(await rig.call('menu', { target: { tab: 'new1' } })).toEqual({
      ok: true,
      value: { items: [] },
    });
    expect(await rig.call('menu', { target: { tab: 'new1' }, choose: 0 })).toMatchObject({
      ok: false,
    });
    expect(menu.chosen).toEqual([]);
  });

  it('stops every extension when no id is given', async () => {
    const rig = rigged({ granted: { claude: ['automation'], other: ['automation'] } });
    await handed(rig, 't1', 'claude');
    await handed(rig, 't2', 'other');
    rig.automation.stop();
    await rig.clock.advance(0);
    expect(await rig.call('targets', {})).toMatchObject({ detail: 'stopped' });
    expect(await rig.call('targets', {}, { ext: 'other' })).toMatchObject({ detail: 'stopped' });
    expect(rig.automation.control('w1').stopped.map((holder) => holder.extensionId)).toEqual([
      'claude',
      'other',
    ]);
    expect(rig.automation.control('w1').tabs).toEqual({});
  });

  it('ends without the stopped list when the host ends', async () => {
    const rig = rigged();
    await handed(rig);
    rig.automation.ended('claude');
    await rig.clock.advance(0);
    expect(rig.automation.control('w1')).toBe(NO_CONTROL);
    expect(rig.log).toContain('detach:t1');
    expect(await rig.call('targets', {})).toMatchObject({ ok: true });
  });
});

describe('a crash, and the developer tools', () => {
  it('answers crashed until a navigate or reload', async () => {
    const rig = rigged();
    const door = await handed(rig);
    door.state.shows = 'crashed';
    expect(await rig.call('tree', tree({ tab: 't1' }))).toEqual({
      ok: false,
      error: 'failed',
      detail: 'crashed',
    });
    const reload = rig.call('navigate', { tab: 't1', step: 'reload' });
    door.state.shows = 'web';
    door.moveDocument();
    await rig.clock.advance(1_000);
    expect(await reload).toMatchObject({ ok: true, value: { settled: true } });
    expect(door.calls).toContain('reload');
    expect(await rig.call('tree', tree({ tab: 't1' }))).toMatchObject({ ok: true });
  });

  it('answers devtools while the person holds the page, and attaches again once they close', async () => {
    const rig = rigged();
    const door = await handed(rig);
    door.protocol.attachAnswer = 'busy';
    door.protocol.lose('devtools');
    expect(await rig.call('tree', tree({ tab: 't1' }))).toEqual({
      ok: false,
      error: 'failed',
      detail: 'devtools',
    });
    door.protocol.attachAnswer = 'attached';
    expect(await rig.call('tree', tree({ tab: 't1' }))).toMatchObject({ ok: true });
    expect(door.protocol.attached).toBe(true);
  });
});

describe('a close', () => {
  it('answers a call in flight gone when its tab goes', async () => {
    const rig = rigged();
    const door = await handed(rig);
    hangPresses(door);
    const press = rig.call('pointer', {
      target: { tab: 't1' },
      action: 'click',
      at: { x: 1, y: 1 },
    });
    await settleMicrotasks();
    rig.automation.tabGone('t1');
    expect(await press).toEqual({ ok: false, error: 'failed', detail: 'gone' });
    expect(rig.automation.control('w1')).toBe(NO_CONTROL);
  });

  it('answers close of a handed tab not-yours, and closes an opened one through its door', async () => {
    const rig = rigged();
    const door = await handed(rig);
    expect(await rig.call('close', { tab: 't1' })).toEqual({
      ok: false,
      error: 'permission',
      detail: 'not-yours',
    });
    expect(door.calls).not.toContain('close');
    const opening = rig.call('open', { url: `${SITE}/x` });
    await rig.clock.advance(1_000);
    await opening;
    expect(await rig.call('close', { tab: 'new1' })).toEqual({ ok: true, value: { closed: true } });
    expect(rig.tabs.get('new1')?.calls).toContain('close');
  });

  it('leaves an opened tab that is the last of its window open, the person’s, and closes the window by no tab', async () => {
    const rig = rigged();
    rig.extensions.sites.set(`claude ${SITE}`, 'allow');
    rig.addWindow('w2');
    const opening = rig.call('open', { url: `${SITE}/x`, window: 'w2' });
    await rig.clock.advance(1_000);
    expect(await opening).toMatchObject({ ok: true, value: { tab: 'new1' } });
    expect(rig.automation.controlled('new1')).toBe(true);
    expect(await rig.call('close', { tab: 'new1' })).toEqual({
      ok: true,
      value: { closed: false },
    });
    expect(rig.tabs.get('new1')?.calls).not.toContain('close');
    // Released: the tab is the person's now, and no longer the extension's.
    expect(rig.automation.controlled('new1')).toBe(false);
    expect(await rig.call('close', { tab: 'new1' })).toEqual({
      ok: false,
      error: 'permission',
      detail: 'not-yours',
    });
  });

  it("ends the window's control when the window goes", async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    rig.window.ui.protocol.answers.set('Accessibility.getFullAXTree', TREE);
    expect(await rig.call('tree', tree({ window: 'w1' }))).toMatchObject({ ok: true });
    expect(rig.automation.control('w1').window).toEqual({
      extensionId: 'claude',
      name: 'Name of claude',
    });
    rig.log.length = 0;
    rig.automation.windowGone('w1');
    expect(rig.automation.control('w1')).toBe(NO_CONTROL);
    expect(rig.extensions.holding.get('claude')).toBe(0);
  });
});

describe('time limits', () => {
  it('ends an operation whose door never answers at its limit, with timeout, the held input let go', async () => {
    const rig = rigged();
    const door = await handed(rig);
    await holdKey(rig, door);
    await holdButton(rig, door);
    const late = stallPresses(door);
    const press = rig.call('pointer', {
      target: { tab: 't1' },
      action: 'click',
      at: { x: 1, y: 1 },
    });
    let answered = false;
    void press.then(() => (answered = true));
    await rig.clock.advance(9_999);
    expect(answered).toBe(false);
    await rig.clock.advance(1);
    expect(await press).toEqual({ ok: false, error: 'timeout', detail: 'timeout' });
    expect(door.inputs.slice(-2)).toEqual([
      { kind: 'up', x: 1, y: 1, button: 'left', clicks: 1, modifiers: [] },
      { kind: 'keyUp', keyCode: 'A', modifiers: [] },
    ]);
    // Nothing more is held, and nothing of the press that timed out was sent, even once the page answers late.
    expect(door.calls).toContain('fit');
    late();
    await settleMicrotasks();
    await rig.clock.advance(10_000);
    expect(door.inputs.map((event) => event.kind)).toEqual([
      'keyDown',
      'move',
      'down',
      'up',
      'keyUp',
    ]);
  });

  it.each([
    ['evaluate', { tab: 't1', code: '1', timeoutMs: 30_000 }, 30_000],
    ['pageText', { tab: 't1', maxChars: 1_000 }, 10_000],
  ] as const)('ends %s at its own limit', async (op, args, ms) => {
    const rig = rigged();
    const door = await handed(rig);
    door.protocol.hanging.add('Runtime.evaluate');
    door.isolated = () => new Promise(() => undefined);
    const call = rig.call(op, args);
    let answered = false;
    void call.then(() => (answered = true));
    await rig.clock.advance(ms - 1);
    expect(answered).toBe(false);
    await rig.clock.advance(1);
    expect(await call).toEqual({ ok: false, error: 'timeout', detail: 'timeout' });
  });

  it("ends an operation when the caller's signal aborts", async () => {
    const rig = rigged();
    const door = await handed(rig);
    const late = stallPresses(door);
    const caller = new AbortController();
    const press = rig.call(
      'pointer',
      { target: { tab: 't1' }, action: 'click', at: { x: 1, y: 1 } },
      { signal: caller.signal },
    );
    await settleMicrotasks();
    caller.abort();
    expect(await press).toEqual({ ok: false, error: 'timeout', detail: 'timeout' });
    // The page's late answer presses nothing.
    expect(door.calls).toContain('fit');
    late();
    await settleMicrotasks();
    await rig.clock.advance(10_000);
    expect(door.inputs).toEqual([]);
  });

  it('answers the fifth call at once busy', async () => {
    const rig = rigged();
    const door = await handed(rig);
    hangPresses(door);
    const press = { target: { tab: 't1' }, action: 'click', at: { x: 1, y: 1 } };
    const four = [1, 2, 3, 4].map(() => rig.call('pointer', press));
    await settleMicrotasks();
    expect(await rig.call('pointer', press)).toEqual({ ok: false, error: 'busy', detail: 'busy' });
    await rig.clock.advance(10_000);
    expect(await Promise.all(four)).toEqual(
      [1, 2, 3, 4].map(() => ({ ok: false, error: 'timeout', detail: 'timeout' })),
    );
  });
});

describe("the window's five idle minutes", () => {
  it('ends the control five minutes after the last operation, and an operation moves the end', async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    rig.window.ui.protocol.answers.set('Accessibility.getFullAXTree', TREE);
    await rig.call('tree', tree({ window: 'w1' }));
    expect(rig.automation.control('w1').window?.extensionId).toBe('claude');
    await rig.clock.advance(200_000);
    await rig.call('tree', tree({ window: 'w1' }));
    await rig.clock.advance(299_999);
    expect(rig.automation.control('w1').window?.extensionId).toBe('claude');
    rig.log.length = 0;
    await rig.clock.advance(1);
    expect(rig.automation.control('w1').window).toBeNull();
    expect(rig.log).toContain('publish:w1');
    expect(rig.log).toContain('detach:ui:w1');
    expect(rig.extensions.holding.get('claude')).toBe(0);
  });

  it('says a tab is acting while an operation runs and for five seconds after', async () => {
    const rig = rigged();
    await handed(rig);
    await rig.call('tree', tree({ tab: 't1' }));
    expect(rig.automation.control('w1').tabs['t1']?.acting).toBe(true);
    await rig.clock.advance(4_999);
    expect(rig.automation.control('w1').tabs['t1']?.acting).toBe(true);
    rig.log.length = 0;
    await rig.clock.advance(1);
    expect(rig.automation.control('w1').tabs['t1']?.acting).toBe(false);
    expect(rig.log).toEqual(['publish:w1']);
  });
});

describe('what a call sends reaches only the page its site was checked on', () => {
  const OTHER = 'https://other.test';

  /** The page moves to `url` (another document) while the press asks what lies under its point. */
  function moveWhilePressing(door: FakeTabDoor, url: string): void {
    door.protocol.answers.set('Page.getLayoutMetrics', () => {
      door.moveDocument(url);
      return {};
    });
  }

  /** The page moves to `url` while a tab not on show is given the page area's size, before any key or text. */
  function moveWhileFitting(door: FakeTabDoor, url: string): void {
    door.state.onShow = false;
    door.fit = () => {
      door.calls.push('fit');
      door.moveDocument(url);
      return Promise.resolve();
    };
  }

  it('sends no press into a site the extension may not use, reached during the press’s awaits', async () => {
    const rig = rigged();
    const door = await handed(rig);
    moveWhilePressing(door, `${OTHER}/`);
    const answer = await rig.call('pointer', {
      target: { tab: 't1' },
      action: 'click',
      at: { x: 5, y: 5 },
    });
    expect(answer).toEqual({ ok: false, error: 'permission', detail: 'site-refused' });
    expect(door.inputs).toEqual([]);
    // Nobody was asked about the other site for it: the check right before a send never asks.
    expect(rig.window.asks).toEqual([]);
  });

  it('sends no press into another document of the same site either: the page changed under it', async () => {
    const rig = rigged();
    const door = await handed(rig);
    moveWhilePressing(door, `${SITE}/next`);
    const answer = await rig.call('pointer', {
      target: { tab: 't1' },
      action: 'click',
      at: { x: 5, y: 5 },
    });
    expect(answer).toEqual({ ok: false, error: 'failed', detail: 'stale-ref' });
    expect(door.inputs).toEqual([]);
  });

  it('presses as before when the page stays', async () => {
    const rig = rigged();
    const door = await handed(rig);
    const answer = await rig.call('pointer', {
      target: { tab: 't1' },
      action: 'click',
      at: { x: 5, y: 5 },
    });
    expect(answer).toMatchObject({ ok: true });
    expect(door.inputs.map((event) => event.kind)).toEqual(['move', 'down', 'up']);
  });

  it('sends no key, scroll or text after the page moved to a refused site', async () => {
    const rig = rigged();
    const door = await handed(rig);
    moveWhileFitting(door, `${OTHER}/a`);
    expect(await rig.call('keys', { target: { tab: 't1' }, chords: ['a'] })).toEqual({
      ok: false,
      error: 'permission',
      detail: 'site-refused',
    });
    expect(door.inputs).toEqual([]);

    door.moveDocument(`${SITE}/`);
    moveWhileFitting(door, `${OTHER}/b`);
    expect(
      await rig.call('scroll', { target: { tab: 't1' }, at: { x: 5, y: 5 }, dx: 0, dy: 100 }),
    ).toEqual({ ok: false, error: 'permission', detail: 'site-refused' });
    expect(door.inputs).toEqual([]);

    door.moveDocument(`${SITE}/`);
    moveWhileFitting(door, `${OTHER}/c`);
    expect(await rig.call('text', { target: { tab: 't1' }, text: 'secret' })).toEqual({
      ok: false,
      error: 'permission',
      detail: 'site-refused',
    });
    expect(door.protocol.sent.map((call) => call.method)).not.toContain('Input.insertText');
  });

  it('runs no caller’s script in a document other than the one checked', async () => {
    const rig = rigged({ granted: { claude: ['automation', 'scripting'] } });
    const door = await handed(rig);
    // The page moves on while the call is attached again (the debugger came off meanwhile).
    door.protocol.detach();
    door.protocol.answers.set('Page.enable', () => {
      door.moveDocument(`${OTHER}/`);
      return {};
    });
    const answer = await rig.call('evaluate', { tab: 't1', code: '1', timeoutMs: 1_000 });
    expect(answer).toMatchObject({ ok: false, error: 'permission' });
    expect(door.protocol.sent.map((call) => call.method)).not.toContain('Runtime.evaluate');
  });
});

describe('a page the window’s controller may not see', () => {
  it('is hidden from the window’s own interface: another site, a refused one, a file, Oriel’s own page', async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    rig.extensions.sites.set(`claude ${SITE}`, 'allow');
    rig.extensions.sites.set('claude https://bank.test', 'block');
    rig.addTab('allowed', { url: `${SITE}/` });
    rig.addTab('asked', { url: 'https://mail.test/inbox' });
    rig.addTab('refused', { url: 'https://bank.test/' });
    rig.addTab('file', { url: 'file:///Users/someone/.ssh/id_ed25519' });
    rig.addTab('settings', { url: 'oriel://settings/', shows: 'internal' });
    const ids = ['allowed', 'asked', 'refused', 'file', 'settings'];
    const hidden = (): boolean[] => ids.map((id) => rig.automation.pageHidden(id));

    // Nobody controls the window: the person's find band works on every page.
    expect(hidden()).toEqual([false, false, false, false, false]);

    rig.window.ui.protocol.answers.set('Accessibility.getFullAXTree', TREE);
    expect(await rig.call('tree', tree({ window: 'w1' }))).toMatchObject({ ok: true });
    expect(rig.automation.control('w1').window).toMatchObject({ extensionId: 'claude' });
    expect(hidden()).toEqual([false, true, true, true, true]);

    // A tab that goes to a site the controller may not use is hidden from then on.
    rig.tabs.get('allowed')?.moveDocument('https://mail.test/');
    expect(rig.automation.pageHidden('allowed')).toBe(true);
    // A tab automation does not know of (a private window's) is none of its business.
    expect(rig.automation.pageHidden('private-tab')).toBe(false);
  });
});

describe('what targets tells of a tab', () => {
  it('tells the whole address only of a site the extension may use; else its origin, or nothing', async () => {
    const rig = rigged();
    const door = await handed(rig, 't1', 'claude', `${SITE}/start?q=1#top`);
    const urlOf = async (): Promise<unknown> => {
      const answer = (await rig.call('targets', {})) as unknown as {
        value: { tabs: { url: string; title: string; site: string }[] };
      };
      const tab = answer.value.tabs[0];
      return tab && { url: tab.url, title: tab.title === '' ? '' : 'titled', site: tab.site };
    };
    door.state.title = 'Start';
    expect(await urlOf()).toEqual({ url: `${SITE}/start?q=1#top`, title: 'titled', site: 'allow' });

    // The site sends the tab on to one the extension may not use, with a code in its address.
    door.state.url = 'https://idp.example/callback?code=secret#token=also';
    expect(await urlOf()).toEqual({ url: 'https://idp.example', title: '', site: 'ask' });
    rig.extensions.sites.set('claude https://idp.example', 'block');
    expect(await urlOf()).toEqual({ url: 'https://idp.example', title: '', site: 'block' });

    // A page on this computer, handed over by the person: not even its path.
    door.state.url = 'file:///Users/someone/.ssh/id_ed25519';
    door.state.shows = 'web';
    expect(await urlOf()).toEqual({ url: '', title: '', site: 'block' });
    // One of Oriel's own pages.
    door.state.url = 'oriel://settings/';
    door.state.shows = 'internal';
    expect(await urlOf()).toEqual({ url: '', title: '', site: 'block' });
  });
});

describe('the list of what was refused', () => {
  it('lists a file chooser, the whole screen and a dialog once, and empties at the next targets', async () => {
    const rig = rigged();
    const door = await handed(rig);
    rig.addTab('t2');
    door.protocol.emit('Page.fileChooserOpened', { mode: 'selectSingle' });
    expect(rig.automation.pageFullscreen('t1')).toBe(true);
    expect(rig.automation.pageFullscreen('t2')).toBe(false);
    door.protocol.emit('Page.javascriptDialogOpening', { type: 'alert', message: 'Hi' });
    door.protocol.emit('Page.javascriptDialogClosed', { result: true });
    const first = await rig.call('targets', {});
    expect(first).toMatchObject({
      ok: true,
      value: {
        tabs: [
          {
            tab: 't1',
            refused: [
              { what: 'file-chooser', at: EPOCH + rig.clock.timers.now() },
              { what: 'fullscreen', at: EPOCH + rig.clock.timers.now() },
              { what: 'dialog', at: EPOCH + rig.clock.timers.now() },
            ],
          },
        ],
      },
    });
    expect(await rig.call('targets', {})).toMatchObject({ value: { tabs: [{ refused: [] }] } });
  });

  it('keeps 20 entries at most', async () => {
    const rig = rigged();
    const door = await handed(rig);
    for (let i = 0; i < 25; i += 1) {
      door.protocol.emit('Page.fileChooserOpened', {});
    }
    const answer = await rig.call('targets', {});
    const tabs = (answer as unknown as { value: { tabs: { refused: unknown[] }[] } }).value.tabs;
    expect(tabs[0]?.refused).toHaveLength(20);
  });
});

describe('controlled, agentInput and takesMenu', () => {
  it('says controlled for a held tab, and for the active tab of a window under control', async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    await handed(rig);
    rig.addTab('t2');
    rig.addTab('t3');
    expect(rig.automation.controlled('t1')).toBe(true);
    expect(rig.automation.controlled('t2')).toBe(false);
    rig.window.state.activeTab = 't2';
    rig.window.ui.protocol.answers.set('Accessibility.getFullAXTree', TREE);
    await rig.call('tree', tree({ window: 'w1' }));
    expect(rig.automation.controlled('t2')).toBe(true);
    expect(rig.automation.controlled('t3')).toBe(false);
    expect(rig.automation.controlled('nothing')).toBe(false);
  });

  it("says agentInput only inside a door's input call", async () => {
    const rig = rigged();
    const door = await handed(rig);
    const seen: boolean[] = [];
    const input = door.input.bind(door);
    door.input = (event) => {
      seen.push(rig.automation.agentInput('t1'));
      return input(event);
    };
    await rig.call('pointer', { target: { tab: 't1' }, action: 'click', at: { x: 1, y: 1 } });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every(Boolean)).toBe(true);
    expect(rig.automation.agentInput('t1')).toBe(false);
  });

  it("says takesMenu after automation's right-click until the next context menu, two seconds at most", async () => {
    const rig = rigged();
    await handed(rig);
    expect(rig.automation.takesMenu('t1')).toBe(false);
    const right = {
      target: { tab: 't1' },
      action: 'click',
      at: { x: 1, y: 1 },
      button: 'right',
    };
    await rig.call('pointer', right);
    expect(rig.automation.takesMenu('t1')).toBe(true);
    expect(rig.automation.takesMenu('t1')).toBe(false);
    await rig.call('pointer', right);
    await rig.clock.advance(2_000);
    expect(rig.automation.takesMenu('t1')).toBe(false);
  });
});

describe('opening, handing over, taking back', () => {
  it("makes a tab opened by the page of a held tab right after automation's press the same extension's", async () => {
    const rig = rigged();
    await handed(rig);
    await rig.call('pointer', { target: { tab: 't1' }, action: 'click', at: { x: 1, y: 1 } });
    rig.addTab('popup', { opener: 't1' });
    expect(rig.automation.control('w1').tabs['popup']).toMatchObject({ how: 'opened' });
    await rig.clock.advance(1_001);
    rig.addTab('late', { opener: 't1' });
    expect(rig.automation.control('w1').tabs['late']).toBeUndefined();
  });

  it('takes a tab back: calls in flight answer not-yours, and the tab is let go of', async () => {
    const rig = rigged();
    const door = await handed(rig);
    hangPresses(door);
    const press = rig.call('pointer', {
      target: { tab: 't1' },
      action: 'click',
      at: { x: 1, y: 1 },
    });
    await settleMicrotasks();
    rig.automation.takeBack('t1');
    expect(await press).toEqual({ ok: false, error: 'permission', detail: 'not-yours' });
    await rig.clock.advance(0);
    expect(rig.log).toContain('detach:t1');
    expect(rig.automation.control('w1')).toBe(NO_CONTROL);
  });

  it('keeps the host held while it holds something, and lets go after', async () => {
    const rig = rigged();
    await handed(rig);
    expect(rig.extensions.holding.get('claude')).toBe(1);
    expect(await rig.call('release', { tab: 't1' })).toEqual({
      ok: true,
      value: { released: true },
    });
    expect(rig.extensions.holding.get('claude')).toBe(0);
  });

  it('refuses every call after close', async () => {
    const rig = rigged();
    await handed(rig);
    rig.automation.close();
    await rig.clock.advance(0);
    expect(await rig.call('targets', {})).toMatchObject({ detail: 'stopped' });
    expect(rig.clock.pending()).toBe(0);
  });
});

describe('after the review of U7', () => {
  it.each(['caller', 'deadline', 'stop'] as const)(
    'sends nothing once the %s has ended a call whose hidden tab was being fitted',
    async (end) => {
      const rig = rigged();
      const door = await handed(rig);
      door.state.onShow = false;
      let fitted: () => void = () => undefined;
      door.fit = () =>
        new Promise<void>((resolve) => {
          fitted = resolve;
        });
      const caller = new AbortController();
      const typing = rig.call(
        'text',
        { target: { tab: 't1' }, text: 'typed late' },
        { signal: caller.signal },
      );
      await settleMicrotasks();
      if (end === 'caller') {
        caller.abort();
      } else if (end === 'deadline') {
        await rig.clock.advance(10_000);
      } else {
        rig.automation.stop('claude');
      }
      expect(await typing).toMatchObject({
        ok: false,
        detail: end === 'stop' ? 'stopped' : 'timeout',
      });
      const attaches = door.protocol.attaches;
      fitted();
      await rig.clock.advance(1_000);
      expect(door.protocol.sent.map((call) => call.method)).not.toContain('Input.insertText');
      expect(door.protocol.attaches).toBe(attaches);
    },
  );

  it('neither attaches again nor runs the operation when Stop comes while the attach is under way', async () => {
    const rig = rigged();
    const door = rig.addTab('t1', { url: `${SITE}/` });
    answerPage(door);
    rig.extensions.sites.set(`claude ${SITE}`, 'allow');
    door.protocol.hanging.add('Page.enable');
    rig.automation.handOver('t1', 'claude');
    await rig.clock.advance(QUIET);
    const typing = rig.call('text', { target: { tab: 't1' }, text: 'typed late' });
    await settleMicrotasks();
    rig.automation.stop('claude');
    expect(await typing).toEqual({ ok: false, error: 'stopped', detail: 'stopped' });
    await rig.clock.advance(2_000);
    expect(door.protocol.attached).toBe(false);
    expect(door.protocol.attaches).toBe(1);
    expect(door.protocol.sent.map((call) => call.method)).not.toContain('Input.insertText');
  });

  it('attaches a handed tab only once its first load has stopped, and a call meanwhile waits for it', async () => {
    const rig = rigged();
    const door = rig.addTab('t1', { url: `${SITE}/` });
    answerPage(door);
    rig.extensions.sites.set(`claude ${SITE}`, 'allow');
    rig.automation.handOver('t1', 'claude');
    await settleMicrotasks();
    expect(door.protocol.attaches).toBe(0);
    for (let step = 0; step < 5; step += 1) {
      door.moveDocument();
      await rig.clock.advance(300);
    }
    expect(door.protocol.attaches).toBe(0);
    const reading = rig.call('tree', tree({ tab: 't1' }));
    await rig.clock.advance(QUIET);
    expect(await reading).toMatchObject({ ok: true });
    expect(door.protocol.attaches).toBe(1);
  });

  it('answers an opened tab that never settles unattached, settled false', async () => {
    const rig = rigged();
    rig.extensions.sites.set(`claude ${SITE}`, 'allow');
    const opening = rig.call('open', { url: `${SITE}/slow` });
    await settleMicrotasks();
    const door = rig.tabs.get('new1');
    for (let time = 0; time < 30_000; time += 300) {
      door?.moveDocument();
      await rig.clock.advance(300);
    }
    expect(await opening).toMatchObject({ ok: true, value: { tab: 'new1', settled: false } });
    expect(door?.protocol.attaches).toBe(0);
  });

  it('keeps the window while calls on it overlap and an operation comes every minute', async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    rig.window.ui.protocol.answers.set('Accessibility.getFullAXTree', TREE);
    rig.window.ui.protocol.hanging.add('Accessibility.getFullAXTree');
    const slow = rig.call('tree', tree({ window: 'w1' }));
    await settleMicrotasks();
    expect(await rig.call('capture', shot({ window: 'w1' }))).toMatchObject({ ok: true });
    await rig.clock.advance(15_000);
    await slow;
    rig.window.ui.protocol.hanging.delete('Accessibility.getFullAXTree');
    for (let minute = 1; minute <= 7; minute += 1) {
      await rig.clock.advance(60_000);
      expect(await rig.call('tree', tree({ window: 'w1' }))).toMatchObject({ ok: true });
      expect(rig.automation.control('w1').window?.extensionId).toBe('claude');
    }
    expect(rig.log).not.toContain('detach:ui:w1');
    await rig.clock.advance(300_000);
    expect(rig.automation.control('w1').window).toBeNull();
  });

  it('stops every extension with no id: one between calls, and one that has not called yet', async () => {
    const rig = rigged({ granted: { claude: ['automation'], other: ['automation'], none: [] } });
    expect(await rig.call('targets', {})).toMatchObject({ ok: true });
    rig.automation.stop();
    await rig.clock.advance(0);
    expect(await rig.call('targets', {})).toMatchObject({ detail: 'stopped' });
    expect(await rig.call('open', { url: `${SITE}/` })).toMatchObject({ detail: 'stopped' });
    expect(await rig.call('targets', {}, { ext: 'other' })).toMatchObject({ detail: 'stopped' });
    expect(rig.opened).toEqual([]);
    expect(rig.automation.control('w1').stopped.map((holder) => holder.extensionId)).toEqual([
      'claude',
      'other',
    ]);
  });

  it('answers open without a window asking while a box is open on the window the person used last', async () => {
    const rig = rigged();
    rig.window.state.asking = true;
    expect(await rig.call('open', { url: 'https://new.test/' })).toEqual({
      ok: false,
      error: 'busy',
      detail: 'asking',
    });
    expect(rig.window.asks).toEqual([]);
    expect(rig.opened).toEqual([]);
  });

  it('answers a resize busy while another extension controls the window, though it shows its tab', async () => {
    const rig = rigged({
      granted: { claude: ['automation'], other: ['automation', 'interface'] },
    });
    await handed(rig);
    rig.window.state.activeTab = 't1';
    rig.window.ui.protocol.answers.set('Accessibility.getFullAXTree', TREE);
    expect(await rig.call('tree', tree({ window: 'w1' }), { ext: 'other' })).toMatchObject({
      ok: true,
    });
    expect(await rig.call('resize', { window: 'w1', width: 800, height: 600 })).toEqual({
      ok: false,
      error: 'busy',
      detail: 'busy',
    });
  });
});

describe("a picture of the window right after automation's input opened an overlay", () => {
  it('waits until the overlay has grown in, and only when the interface is raised', async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    expect(await rig.call('capture', shot({ window: 'w1' }))).toMatchObject({ ok: true });
    expect(await rig.call('keys', { target: { window: 'w1' }, chords: ['Enter'] })).toMatchObject({
      ok: true,
    });
    rig.window.state.account = { ...rig.window.state.account, raised: true };
    let answered = false;
    const picture = rig.call('capture', shot({ window: 'w1' })).then((answer) => {
      answered = true;
      return answer;
    });
    await rig.clock.advance(OPENING_MS - 100);
    expect(answered).toBe(false);
    // Then the interface rests: a second picture REST_GAP_MS later is the same.
    await rig.clock.advance(100 + REST_GAP_MS);
    expect(await picture).toMatchObject({ ok: true });
    // Long after the input the picture is taken at once.
    await rig.clock.advance(REST_MS);
    expect(await rig.call('capture', shot({ window: 'w1' }))).toMatchObject({ ok: true });
  });

  it('does not hang on the raise: one that comes while the picture waits gives the overlay its whole time', async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    expect(await rig.call('capture', shot({ window: 'w1' }))).toMatchObject({ ok: true });
    await rig.clock.advance(1_000);
    expect(await rig.call('keys', { target: { window: 'w1' }, chords: ['Enter'] })).toMatchObject({
      ok: true,
    });
    // The press has gone, and the interface has not said yet that it is raised: a slow renderer's raise comes
    // after the picture's call.
    let answered = false;
    const picture = rig.call('capture', shot({ window: 'w1' })).then((answer) => {
      answered = true;
      return answer;
    });
    await rig.clock.advance(200);
    expect(answered).toBe(false);
    rig.window.state.account = { ...rig.window.state.account, raised: true };
    await rig.clock.advance(OPENING_MS - 100);
    expect(answered).toBe(false);
    await rig.clock.advance(150 + REST_GAP_MS);
    expect(await picture).toMatchObject({ ok: true });
  });
});

describe("a picture of the window while an overlay automation's input opened may still be moving", () => {
  /** The rig's window picture with its first byte set to `mark`: a picture that differs from the others. */
  function frame(rig: Rig, mark: number): Picture {
    const base = rig.window.state.picture;
    if (base === null) {
      throw new Error('The rig has no window picture.');
    }
    const bitmap = new Uint8Array(base.bitmap);
    bitmap[0] = mark;
    return { ...base, bitmap };
  }

  /** The UI's pictures from `frames` in turn (the last again once they run out), counted. */
  function framed(rig: Rig, frames: readonly Picture[]): { taken: number } {
    const counter = { taken: 0 };
    Object.assign(rig.window.ui, {
      capture: () => {
        const picture = frames[Math.min(counter.taken, frames.length - 1)] ?? null;
        counter.taken += 1;
        return Promise.resolve(picture);
      },
    });
    return counter;
  }

  async function pressed(rig: Rig): Promise<void> {
    expect(await rig.call('capture', shot({ window: 'w1' }))).toMatchObject({ ok: true });
    await rig.clock.advance(1_000);
    expect(await rig.call('keys', { target: { window: 'w1' }, chords: ['Enter'] })).toMatchObject({
      ok: true,
    });
    rig.window.state.account = { ...rig.window.state.account, raised: true };
  }

  it('goes out once two pictures REST_GAP_MS apart are the same: one that changes twice, then rests', async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    await pressed(rig);
    const counter = framed(rig, [frame(rig, 1), frame(rig, 2), frame(rig, 3), frame(rig, 3)]);
    let answered = false;
    const picture = rig.call('capture', shot({ window: 'w1' })).then((answer) => {
      answered = true;
      return answer;
    });
    await rig.clock.advance(OPENING_MS + 2 * REST_GAP_MS);
    expect(answered).toBe(false);
    await rig.clock.advance(REST_GAP_MS);
    expect(await picture).toMatchObject({ ok: true });
    expect(counter.taken).toBe(4);
  });

  it('goes out at REST_MS after the input when the picture never rests', async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    await pressed(rig);
    const counter = framed(
      rig,
      Array.from({ length: 40 }, (_, i) => frame(rig, i + 1)),
    );
    let answered = false;
    const picture = rig.call('capture', shot({ window: 'w1' })).then((answer) => {
      answered = true;
      return answer;
    });
    await rig.clock.advance(REST_MS - 100);
    expect(answered).toBe(false);
    await rig.clock.advance(100);
    expect(await picture).toMatchObject({ ok: true });
    // The first at OPENING_MS, then one every REST_GAP_MS up to REST_MS.
    expect(counter.taken).toBe(1 + Math.floor((REST_MS - OPENING_MS) / REST_GAP_MS));
  });

  it('takes no second picture when nothing is raised, or the input is old', async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    await pressed(rig);
    rig.window.state.account = { ...rig.window.state.account, raised: false };
    const counter = framed(
      rig,
      Array.from({ length: 40 }, (_, i) => frame(rig, i + 1)),
    );
    const notRaised = rig.call('capture', shot({ window: 'w1' }));
    await rig.clock.advance(OPENING_MS);
    expect(await notRaised).toMatchObject({ ok: true });
    expect(counter.taken).toBe(1);
    // Raised, and the input long past.
    rig.window.state.account = { ...rig.window.state.account, raised: true };
    await rig.clock.advance(REST_MS);
    expect(await rig.call('capture', shot({ window: 'w1' }))).toMatchObject({ ok: true });
    expect(counter.taken).toBe(2);
  });

  it('answers at once when the call is stopped while the picture waits to rest', async () => {
    const rig = rigged({ granted: { claude: ['automation', 'interface'] } });
    await pressed(rig);
    const counter = framed(
      rig,
      Array.from({ length: 40 }, (_, i) => frame(rig, i + 1)),
    );
    const picture = rig.call('capture', shot({ window: 'w1' }));
    await rig.clock.advance(OPENING_MS + REST_GAP_MS);
    rig.automation.stop();
    const answer = await picture;
    expect(answer.ok).toBe(false);
    const taken = counter.taken;
    await rig.clock.advance(REST_MS);
    expect(counter.taken).toBe(taken);
  });
});

describe('a picture of a tab whose window has not measured its page area', () => {
  it('keeps the window UI drawing until the tab has its size, and takes the picture then', async () => {
    const rig = rigged();
    const door = await handed(rig);
    door.state.size = null;
    let kept = 0;
    let released = 0;
    Object.assign(rig.window.ui, {
      keepDrawing: () => {
        kept += 1;
        return () => {
          released += 1;
        };
      },
    });
    const picture = rig.call('capture', shot({ tab: 't1' }));
    await rig.clock.advance(100);
    door.state.size = { width: 800, height: 600 };
    await rig.clock.advance(100);
    expect(await picture).toMatchObject({ ok: true });
    expect([kept, released]).toEqual([1, 1]);
  });

  it('answers busy, not gone, for a tab that is there and still has no size', async () => {
    const rig = rigged();
    const door = await handed(rig);
    door.state.size = null;
    door.capture = () => Promise.resolve(null);
    expect(await rig.call('capture', shot({ tab: 't1' }))).toEqual({
      ok: false,
      error: 'busy',
      detail: 'busy',
    });
  });
});
