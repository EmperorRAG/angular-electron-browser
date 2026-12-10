import { describe, expect, it } from 'vitest';
import { createFakeOriel, createFakeTimers, failure } from './fake-oriel';
import { createSessions } from './sessions';
import { readToolArgs, type ToolName } from './tool-args';
import { createTools, hostOf, ONLY_WEB, webAddress, type Outcome } from './tools';

const program = { name: 'Claude Code', version: '2.1.0' };

function tabEntry(tab: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    tab,
    window: 'w1',
    url: 'https://example.com/',
    title: 'Example',
    how: 'handed',
    onShow: true,
    shows: 'page',
    size: { width: 1280, height: 686 },
    site: 'allow',
    refused: [],
    ...extra,
  };
}

const windowEntry = (window: string, extra: Record<string, unknown> = {}) => ({
  window,
  size: { width: 1440, height: 900 },
  interface: false,
  controlled: false,
  ...extra,
});

const picture = (extra: Record<string, unknown> = {}) => ({
  mime: 'image/jpeg',
  data: 'AAAA',
  width: 1496,
  height: 801,
  viewport: { width: 1280, height: 686 },
  scale: 1496 / 1280,
  notes: [],
  ...extra,
});

function setUp(name = 'work') {
  const fake = createFakeOriel();
  const clock = createFakeTimers();
  const sessions = createSessions({ timers: clock.timers, release: () => undefined });
  const tools = createTools({
    oriel: fake.oriel,
    sessions,
    timers: clock.timers,
    gate: (run) => run(),
  });
  sessions.connect('c1', program, name);
  const standing = sessions.standing('c1');
  if (standing.kind !== 'live') {
    throw new Error('no session');
  }
  const session = standing.session;
  let cancelled = false;
  const stops: (() => void)[] = [];
  const call = {
    cancelled: () => cancelled,
    onCancel: (stop: () => void) => stops.push(stop),
  };
  async function run(tool: ToolName, args: unknown): Promise<Outcome> {
    const read = readToolArgs(tool, args);
    if (!read.ok) {
      throw new Error(read.message);
    }
    return tools.run(session, read.args, call);
  }
  function targets(tabs: unknown[], windows: unknown[] = [windowEntry('w1')]): void {
    fake.answer('targets', () => ({ tabs, windows, stopped: false }));
    tools.changed();
  }
  return {
    fake,
    clock,
    sessions,
    session,
    tools,
    run,
    targets,
    cancel: () => {
      cancelled = true;
      stops.forEach((stop) => stop());
    },
  };
}

function said(outcome: Outcome): string {
  if (!outcome.ok) {
    throw new Error(`${outcome.code}: ${outcome.message}`);
  }
  return outcome.content
    .filter((part) => part.type === 'text')
    .map((part) => (part.type === 'text' ? part.text : ''))
    .join('\n');
}

/** A world with one handed tab, `t1`, claimed by the session as tab 1 (window 2). */
async function withTab(extra: Record<string, unknown> = {}) {
  const world = setUp();
  world.targets([tabEntry('t1', extra)]);
  await world.run('tabs_context_mcp', {});
  world.fake.calls.length = 0;
  return world;
}

describe('addresses', () => {
  it('gives an address without a scheme https, and refuses every scheme but http and https', () => {
    expect(webAddress('example.com/a')).toBe('https://example.com/a');
    expect(webAddress('localhost:3000/x')).toBe('https://localhost:3000/x');
    expect(webAddress('//example.com')).toBe('https://example.com');
    expect(webAddress('http://example.com')).toBe('http://example.com');
    expect(webAddress('HTTPS://example.com')).toBe('HTTPS://example.com');
    for (const url of [
      'javascript:alert(1)',
      'file:///etc/passwd',
      'oriel://settings',
      'data:text/html,x',
      'about:blank',
    ]) {
      expect(webAddress(url), url).toBeNull();
    }
    expect(hostOf('https://user@example.com:8080/a')).toBe('example.com');
    expect(hostOf('https://[::1]:80/')).toBe('[::1]');
    expect(hostOf('nothing')).toBeNull();
  });
});

describe('tabs_context_mcp', () => {
  it('lists the session tabs, claiming handed ones, and says what pages were refused', async () => {
    const world = setUp();
    world.targets([
      tabEntry('t1', { title: 'A "quoted"\ntitle', refused: [{ what: 'download', at: 1 }] }),
      tabEntry('t2', { window: 'w2', onShow: false, url: 'https://b.example/' }),
    ]);
    const text = said(await world.run('tabs_context_mcp', {}));
    expect(world.fake.of('targets')).toEqual([{}]);
    expect(text).toBe(
      [
        'tab 1 (window 2, on show): "A \\"quoted\\"\\ntitle" https://example.com/',
        'tab 3 (window 4): "Example" https://b.example/',
        'While Claude used tab 1, its page asked for "download", and Oriel refused it.',
      ].join('\n'),
    );
    // Main hands a refusal over once; the extension says it once.
    world.targets([tabEntry('t1'), tabEntry('t2', { window: 'w2' })]);
    expect(said(await world.run('tabs_context_mcp', {}))).not.toContain('refused');
  });

  it('never lets a second session see or claim a tab the first claimed', async () => {
    const world = setUp();
    world.targets([tabEntry('t1')]);
    await world.run('tabs_context_mcp', {});
    world.sessions.connect('c2', program, 'other');
    const other = world.sessions.standing('c2');
    if (other.kind !== 'live') throw new Error('no session');
    const read = readToolArgs('tabs_context_mcp', {});
    if (!read.ok) throw new Error('args');
    const outcome = await world.tools.run(other.session, read.args, {
      cancelled: () => false,
      onCancel: () => undefined,
    });
    expect(said(outcome)).toContain('This session has no tabs.');
    const close = readToolArgs('tabs_close_mcp', { tabId: 1 });
    if (!close.ok) throw new Error('args');
    expect(
      await world.tools.run(other.session, close.args, {
        cancelled: () => false,
        onCancel: () => undefined,
      }),
    ).toEqual({
      ok: false,
      code: 'not-yours',
      message: "Tab 1 is not one of this session's tabs; call tabs_context_mcp to see them.",
    });
  });

  it("never lets a second session claim a tab the first is opening, nor a page's popup", async () => {
    const world = setUp();
    world.sessions.connect('c2', program, 'other');
    const other = world.sessions.standing('c2');
    if (other.kind !== 'live') throw new Error('no session');
    const idle = { cancelled: () => false, onCancel: () => undefined };
    const listOther = async (): Promise<Outcome> => {
      const read = readToolArgs('tabs_context_mcp', {});
      if (!read.ok) throw new Error('args');
      return world.tools.run(other.session, read.args, idle);
    };
    // Session work's `open` waits for the page to settle; main already lists the new tab as `opened`.
    let settle: (value: unknown) => void = () => undefined;
    world.fake.answer(
      'open',
      () =>
        new Promise((done) => {
          settle = done;
        }),
    );
    const opening = world.run('tabs_create_mcp', { url: 'https://a.example/' });
    world.targets([
      tabEntry('new1', { how: 'opened', url: 'https://a.example/', title: 'A private page' }),
      tabEntry('popup1', { how: 'opened', url: 'https://b.example/', title: 'A popup' }),
    ]);
    const listed = said(await listOther());
    expect(listed).toBe(
      'This session has no tabs. Open one with tabs_create_mcp, or ask the person to hand one over to Claude in Oriel.',
    );
    expect(listed).not.toContain('A private page');
    expect(world.sessions.ownerOf('new1')).toBeNull();
    settle({ tab: 'new1', url: 'https://a.example/', title: 'A private page' });
    expect(said(await opening)).toBe('Opened tab 1.');
    expect(world.sessions.ownerOf('new1')).toBe('work');
    // The popup, an `opened` tab no session's `open` answered, is listed by neither session.
    world.tools.changed();
    expect(said(await world.run('tabs_context_mcp', {}))).not.toContain('A popup');
    expect(said(await listOther())).not.toContain('A popup');
    expect(world.sessions.ownerOf('popup1')).toBeNull();
  });

  it('answers a failure, not "Opened", when main answers a tab another session holds', async () => {
    const world = setUp();
    world.sessions.connect('c2', program, 'other');
    const other = world.sessions.standing('c2');
    if (other.kind !== 'live') throw new Error('no session');
    expect(world.sessions.adopt(other.session, 'new1', 'handed')).toBe(true);
    world.fake.answer('open', () => ({ tab: 'new1', url: 'https://a.example/', title: 'A' }));
    expect(await world.run('tabs_create_mcp', { url: 'https://a.example/' })).toEqual({
      ok: false,
      code: 'invalid',
      message: 'That did not work in Oriel.',
    });
    expect(world.sessions.ownerOf('new1')).toBe('other');
  });

  it('opens an empty tab for createIfEmpty without tabs and lists it, and answers stopped when the person stopped it', async () => {
    const world = setUp();
    world.targets([]);
    world.fake.answer('open', () => {
      // Main lists the new tab, which shows no web page, from then on.
      world.targets([
        tabEntry('new1', { how: 'opened', url: 'oriel://newtab/', title: '', site: 'block' }),
      ]);
      return { tab: 'new1', url: '', title: '', settled: true };
    });
    // Main's window was numbered first, by the first `targets`.
    expect(said(await world.run('tabs_context_mcp', { createIfEmpty: true }))).toBe(
      'tab 2 (window 1, on show): "" oriel://newtab/',
    );
    expect(world.fake.of('open')).toEqual([{}]);
    expect(world.sessions.howOf(world.session, 'new1')).toBe('opened');
    // With a tab, nothing more is opened.
    expect(said(await world.run('tabs_context_mcp', { createIfEmpty: true }))).toContain('tab 2');
    expect(world.fake.of('open')).toEqual([{}]);
    world.fake.answer('targets', () => ({ tabs: [], windows: [], stopped: true }));
    world.tools.changed();
    expect(await world.run('tabs_context_mcp', {})).toMatchObject({ ok: false, code: 'stopped' });
  });
});

describe('tabs_create_mcp and tabs_close_mcp', () => {
  it('opens a tab that joins the session, and closes it', async () => {
    const world = setUp();
    world.fake.answer('open', () => ({
      tab: 'new1',
      url: 'https://example.com/',
      title: 'Example',
    }));
    expect(said(await world.run('tabs_create_mcp', { url: 'example.com' }))).toBe('Opened tab 1.');
    expect(world.fake.of('open')).toEqual([{ url: 'https://example.com' }]);
    expect(world.sessions.howOf(world.session, 'new1')).toBe('opened');
    expect(said(await world.run('tabs_close_mcp', { tabId: 1 }))).toBe('Closed tab 1.');
    expect(world.fake.of('close')).toEqual([{ tab: 'new1' }]);
    expect(world.fake.of('release')).toEqual([]);
    expect(world.sessions.howOf(world.session, 'new1')).toBeNull();
  });

  it('opens an empty tab without an address, and refuses a scheme that is not the web', async () => {
    const world = setUp();
    expect(await world.run('tabs_create_mcp', { url: 'file:///etc/passwd' })).toEqual({
      ok: false,
      code: 'not-allowed',
      message: ONLY_WEB,
    });
    expect(world.fake.of('open')).toEqual([]);
    world.fake.answer('open', () => ({ tab: 'new1', url: '', title: '', settled: true }));
    expect(said(await world.run('tabs_create_mcp', {}))).toBe(
      'Opened tab 1. It is empty: navigate it to an address.',
    );
    expect(world.fake.of('open')).toEqual([{}]);
    expect(world.sessions.howOf(world.session, 'new1')).toBe('opened');
  });

  it('never calls a new tab empty when main answers the page the person took it to', async () => {
    const world = setUp();
    world.fake.answer('open', () => ({
      tab: 'new1',
      url: 'https://example.com/',
      title: 'Example',
      settled: true,
    }));
    expect(said(await world.run('tabs_create_mcp', {}))).toBe('Opened tab 1.');
    expect(world.fake.of('open')).toEqual([{}]);
  });

  it('answers main’s refusal of an empty tab as a failure, never as opened', async () => {
    const world = setUp();
    // Main answers `not-allowed` when it can open no empty tab (no `openEmpty`).
    world.fake.answer('open', () => failure('failed', 'not-allowed'));
    const outcome = await world.run('tabs_create_mcp', {});
    expect(outcome).toMatchObject({ ok: false, code: 'not-allowed' });
    expect(world.sessions.ownerOf('new1')).toBeNull();
  });

  it('says a download refused in an empty tab in the next answer about that tab', async () => {
    const world = setUp();
    world.fake.answer('open', () => ({ tab: 'new1', url: '', title: '', settled: true }));
    await world.run('tabs_create_mcp', {});
    world.fake.answer('navigate', () => ({
      url: 'https://files.example/',
      title: 'Files',
      settled: true,
    }));
    await world.run('navigate', { tabId: 1, url: 'https://files.example/' });
    // The page began a download, which main refused because the tab is Claude's.
    world.targets([
      tabEntry('new1', {
        how: 'opened',
        url: 'https://files.example/',
        refused: [{ what: 'download', at: 7 }],
      }),
    ]);
    world.fake.answer('capture', () => picture());
    await world.run('computer', { tabId: 1, action: 'screenshot' });
    world.fake.answer('pointer', () => ({ reached: 'page' }));
    expect(
      said(await world.run('computer', { tabId: 1, action: 'left_click', coordinate: [1, 1] })),
    ).toContain('While Claude used tab 1, its page asked for "download", and Oriel refused it.');
    // Main hands a refusal over once; the extension says it once.
    world.targets([tabEntry('new1', { how: 'opened', url: 'https://files.example/' })]);
    expect(
      said(await world.run('computer', { tabId: 1, action: 'left_click', coordinate: [2, 2] })),
    ).not.toContain('refused');
  });

  it('says that main left the last tab of its window open, the person’s, and forgets it', async () => {
    const world = setUp();
    world.fake.answer('open', () => ({
      tab: 'new1',
      url: 'https://example.com/',
      title: 'Example',
    }));
    await world.run('tabs_create_mcp', { url: 'example.com' });
    world.fake.answer('close', () => ({ closed: false }));
    expect(said(await world.run('tabs_close_mcp', { tabId: 1 }))).toBe(
      'Tab 1 was the last tab of its window, so Oriel left it open and gave it to the person; only the person closes a window.',
    );
    expect(world.fake.of('close')).toEqual([{ tab: 'new1' }]);
    expect(world.sessions.howOf(world.session, 'new1')).toBeNull();
  });

  it('releases a handed tab instead of closing it', async () => {
    const world = await withTab();
    expect(said(await world.run('tabs_close_mcp', { tabId: 1 }))).toBe(
      'Tab 1 was handed back to the person; Claude closes only the tabs it opened.',
    );
    expect(world.fake.of('release')).toEqual([{ tab: 't1' }]);
    expect(world.fake.of('close')).toEqual([]);
    expect(world.sessions.tabsOf(world.session)).toEqual([]);
  });

  it('names the site in a site question of the destination', async () => {
    const world = setUp();
    world.fake.answer('open', () => failure('permission', 'site-asked'));
    expect(await world.run('tabs_create_mcp', { url: 'https://news.example/' })).toMatchObject({
      ok: false,
      code: 'site-asked',
      message: expect.stringContaining('Claude may not use news.example'),
    });
  });
});

describe('navigate', () => {
  it('goes back and forward by step', async () => {
    const world = await withTab();
    world.fake.answer('navigate', () => ({ url: 'https://example.com/prev', title: 'Prev' }));
    expect(said(await world.run('navigate', { tabId: 1, url: 'back' }))).toBe(
      'Tab 1 is at https://example.com/prev, titled "Prev".',
    );
    await world.run('navigate', { tabId: 1, url: 'forward' });
    expect(world.fake.of('navigate')).toEqual([
      { tab: 't1', step: 'back' },
      { tab: 't1', step: 'forward' },
    ]);
  });

  it('gives an address https and refuses other schemes before main', async () => {
    const world = await withTab();
    world.fake.answer('navigate', () => ({ url: 'https://a.example/', title: '', settled: false }));
    expect(said(await world.run('navigate', { tabId: 1, url: 'a.example' }))).toBe(
      'Tab 1 is at https://a.example/, titled "".\nThe page had not finished loading.',
    );
    expect(world.fake.of('navigate')).toEqual([{ tab: 't1', url: 'https://a.example' }]);
    for (const url of ['javascript:alert(1)', 'file:///etc/hosts', 'chrome://settings']) {
      expect(await world.run('navigate', { tabId: 1, url }), url).toEqual({
        ok: false,
        code: 'not-allowed',
        message: ONLY_WEB,
      });
    }
    expect(world.fake.of('navigate')).toHaveLength(1);
  });

  it('takes the address and title from targets when the answer lacks them', async () => {
    const world = await withTab({ url: 'https://example.com/here', title: 'Here' });
    world.fake.answer('navigate', () => ({}));
    expect(said(await world.run('navigate', { tabId: 1, url: 'https://example.com/here' }))).toBe(
      'Tab 1 is at https://example.com/here, titled "Here".',
    );
  });

  it('answers not-yours for a tab of no session, and a gone tab leaves the session', async () => {
    const world = await withTab();
    expect(await world.run('navigate', { tabId: 9, url: 'back' })).toMatchObject({
      code: 'not-yours',
    });
    world.fake.answer('navigate', () => failure('failed', 'gone'));
    expect(await world.run('navigate', { tabId: 1, url: 'back' })).toEqual({
      ok: false,
      code: 'gone',
      message: 'Tab 1 is closed.',
    });
    expect(world.sessions.tabsOf(world.session)).toEqual([]);
  });
});

describe('computer', () => {
  it('takes a screenshot at the standard and the high fit, and keeps its frame', async () => {
    const world = await withTab();
    world.fake.answer('capture', () => picture({ notes: ['The page of tab 1 is grey.'] }));
    const outcome = await world.run('computer', { tabId: 1, action: 'screenshot' });
    expect(world.fake.of('capture')).toEqual([
      {
        target: { tab: 't1' },
        fit: { maxEdge: 1568, maxTokens: 1568 },
        format: 'jpeg',
        quality: 80,
      },
    ]);
    expect(outcome.ok && outcome.content[0]).toEqual({
      type: 'image',
      mime: 'image/jpeg',
      data: 'AAAA',
    });
    expect(said(outcome)).toBe(
      "Screenshot of tab 1: 1496×801 pixels; one of the view's points is 1.1688 pixels of this picture. Coordinates you give for this tab are read in this picture.\nThe page of tab 1 is grey.",
    );
    expect(world.sessions.frame(world.session, 'tab:t1')).toEqual({
      width: 1496,
      height: 801,
      viewport: { width: 1280, height: 686 },
      scale: 1496 / 1280,
    });
    await world.run('computer', { tabId: 1, action: 'screenshot', detail: 'high' });
    expect(world.fake.of('capture')[1]).toMatchObject({ fit: { maxEdge: 2576, maxTokens: 4784 } });
  });

  it('clicks at a coordinate of the last screenshot, turned into points', async () => {
    const world = await withTab();
    world.fake.answer('capture', () => picture({ width: 2560, height: 1372, scale: 2 }));
    await world.run('computer', { tabId: 1, action: 'screenshot' });
    world.fake.answer('pointer', () => ({ reached: 'page' }));
    expect(
      said(await world.run('computer', { tabId: 1, action: 'left_click', coordinate: [200, 100] })),
    ).toBe('Clicked at (200, 100) in tab 1.');
    await world.run('computer', {
      tabId: 1,
      action: 'right_click',
      coordinate: [2, 2],
      modifiers: 'shift',
    });
    await world.run('computer', { tabId: 1, action: 'double_click', coordinate: [2, 2] });
    await world.run('computer', { tabId: 1, action: 'triple_click', coordinate: [2, 2] });
    await world.run('computer', { tabId: 1, action: 'hover', coordinate: [4, 6] });
    expect(world.fake.of('pointer')).toEqual([
      { target: { tab: 't1' }, action: 'click', at: { x: 100, y: 50 }, button: 'left', clicks: 1 },
      {
        target: { tab: 't1' },
        action: 'click',
        at: { x: 1, y: 1 },
        button: 'right',
        clicks: 1,
        modifiers: ['shift'],
      },
      { target: { tab: 't1' }, action: 'click', at: { x: 1, y: 1 }, button: 'left', clicks: 2 },
      { target: { tab: 't1' }, action: 'click', at: { x: 1, y: 1 }, button: 'left', clicks: 3 },
      { target: { tab: 't1' }, action: 'move', at: { x: 2, y: 3 } },
    ]);
  });

  it('says what covered a press, as a quoted name', async () => {
    const world = await withTab();
    world.fake.answer('pointer', () => ({ reached: 'page', covered: 'button "Accept"\nall' }));
    expect(
      said(await world.run('computer', { tabId: 1, action: 'left_click', ref: 'ref_4' })),
    ).toBe('Clicked ref_4 in tab 1.\nIt was covered by "button \\"Accept\\"\\nall".');
    expect(world.fake.of('pointer')[0]).toMatchObject({ at: { ref: 'ref_4' } });
  });

  it('answers stale-shot without a frame and after the view changed size; a ref needs no frame', async () => {
    const world = await withTab();
    expect(
      await world.run('computer', { tabId: 1, action: 'left_click', coordinate: [1, 1] }),
    ).toMatchObject({
      ok: false,
      code: 'stale-shot',
      message:
        "Take a screenshot of tab 1 first: coordinates are read in the last screenshot's picture.",
    });
    world.fake.answer('capture', () => picture());
    await world.run('computer', { tabId: 1, action: 'screenshot' });
    world.targets([tabEntry('t1', { size: { width: 1000, height: 686 } })]);
    expect(
      await world.run('computer', { tabId: 1, action: 'left_click', coordinate: [1, 1] }),
    ).toEqual({
      ok: false,
      code: 'stale-shot',
      message: 'Tab 1 has changed size since the last screenshot; take a screenshot again.',
    });
    expect(world.fake.of('pointer')).toEqual([]);
    expect((await world.run('computer', { tabId: 1, action: 'left_click', ref: 'ref_1' })).ok).toBe(
      true,
    );
  });

  it('refuses a coordinate outside the picture', async () => {
    const world = await withTab();
    world.fake.answer('capture', () => picture());
    await world.run('computer', { tabId: 1, action: 'screenshot' });
    expect(
      await world.run('computer', { tabId: 1, action: 'left_click', coordinate: [1497, 1] }),
    ).toMatchObject({
      ok: false,
      code: 'arguments',
    });
  });

  it('zooms into a region turned into points, and leaves the frame as it was', async () => {
    const world = await withTab();
    world.fake.answer('capture', () => picture({ width: 2560, height: 1372, scale: 2 }));
    await world.run('computer', { tabId: 1, action: 'screenshot' });
    world.fake.answer('capture', () => picture({ width: 800, height: 400, scale: 8 }));
    const zoom = await world.run('computer', {
      tabId: 1,
      action: 'zoom',
      region: [100, 100, 300, 200],
    });
    expect(world.fake.of('capture')[1]).toEqual({
      target: { tab: 't1' },
      region: { x: 50, y: 50, width: 100, height: 50 },
      fit: { maxEdge: 1568, maxTokens: 1568 },
      format: 'jpeg',
      quality: 80,
    });
    expect(said(zoom)).toContain('800×400 pixels');
    expect(world.sessions.frame(world.session, 'tab:t1')?.scale).toBe(2);
    await world.run('computer', { tabId: 1, action: 'left_click', coordinate: [10, 10] });
    expect(world.fake.of('pointer')[0]).toMatchObject({ at: { x: 5, y: 5 } });
  });

  it('answers zoom without a frame as stale-shot', async () => {
    const world = await withTab();
    expect(
      await world.run('computer', { tabId: 1, action: 'zoom', region: [0, 0, 1, 1] }),
    ).toMatchObject({
      code: 'stale-shot',
    });
  });

  it('drags, types, presses keys, scrolls and reveals', async () => {
    const world = await withTab();
    world.fake.answer('capture', () => picture({ width: 1280, height: 686, scale: 1 }));
    await world.run('computer', { tabId: 1, action: 'screenshot' });
    await world.run('computer', {
      tabId: 1,
      action: 'left_click_drag',
      start_coordinate: [1, 2],
      coordinate: [30, 40],
    });
    expect(world.fake.of('pointer')).toEqual([
      {
        target: { tab: 't1' },
        action: 'drag',
        from: { x: 1, y: 2 },
        at: { x: 30, y: 40 },
        button: 'left',
      },
    ]);
    expect(said(await world.run('computer', { tabId: 1, action: 'type', text: 'héllo' }))).toBe(
      'Typed 5 characters in tab 1.',
    );
    expect(world.fake.of('text')).toEqual([{ target: { tab: 't1' }, text: 'héllo' }]);
    world.fake.answer('keys', () => ({
      sent: 2,
      commands: [{ chord: 'Ctrl+T', id: 'tab.new', ran: false }],
    }));
    expect(
      said(await world.run('computer', { tabId: 1, action: 'key', text: 'ctrl+a Return' })),
    ).toBe("Pressed Ctrl+A Enter in tab 1.\nCtrl+T is Oriel's command tab.new, which did not run.");
    expect(world.fake.of('keys')).toEqual([{ target: { tab: 't1' }, chords: ['Ctrl+A', 'Enter'] }]);
    await world.run('computer', {
      tabId: 1,
      action: 'scroll',
      coordinate: [10, 10],
      scroll_direction: 'down',
    });
    await world.run('computer', {
      tabId: 1,
      action: 'scroll',
      ref: 'ref_2',
      scroll_direction: 'left',
      scroll_amount: 2,
    });
    expect(world.fake.of('scroll')).toEqual([
      { target: { tab: 't1' }, at: { x: 10, y: 10 }, dx: 0, dy: 300 },
      { target: { tab: 't1' }, at: { ref: 'ref_2' }, dx: -200, dy: 0 },
    ]);
    await world.run('computer', { tabId: 1, action: 'scroll_to', ref: 'ref_7' });
    expect(world.fake.of('reveal')).toEqual([{ target: { tab: 't1' }, ref: 'ref_7' }]);
  });

  it('refuses every clipboard chord with nothing sent to keys', async () => {
    const world = await withTab();
    for (const text of [
      'ctrl+c',
      'cmd+v',
      'Meta+X',
      'shift+Insert',
      'ctrl+Insert',
      'shift+Delete',
    ]) {
      expect(await world.run('computer', { tabId: 1, action: 'key', text }), text).toEqual({
        ok: false,
        code: 'not-allowed',
        message:
          'Copy, cut and paste are not available to Claude in Oriel. Type text with the type action instead.',
      });
    }
    expect(world.fake.of('keys')).toEqual([]);
  });

  it('words a refused chord of main', async () => {
    const world = await withTab();
    world.fake.answer('keys', () => failure('permission', 'not-allowed'));
    expect(await world.run('computer', { tabId: 1, action: 'key', text: 'ctrl+t' })).toMatchObject({
      code: 'not-allowed',
      message: expect.stringContaining("That chord is a command of Oriel's"),
    });
  });

  it('waits with the timers, and a cancel ends the wait', async () => {
    const world = await withTab();
    const waiting = world.run('computer', { tabId: 1, action: 'wait', duration: 2 });
    world.clock.advance(2_000);
    expect(said(await waiting)).toBe('Waited 2 seconds.');
    const cancelled = world.run('computer', { tabId: 1, action: 'wait', duration: 30 });
    world.cancel();
    await cancelled;
    expect(world.clock.pending()).toBe(0);
  });

  it('works on a window it numbered, and refuses a window it does not know', async () => {
    const world = await withTab();
    world.fake.answer('capture', () => picture());
    expect((await world.run('computer', { windowId: 2, action: 'screenshot' })).ok).toBe(true);
    expect(world.fake.of('capture')[0]).toMatchObject({ target: { window: 'w1' } });
    expect(await world.run('computer', { windowId: 1, action: 'screenshot' })).toEqual({
      ok: false,
      code: 'not-yours',
      message: 'Window 1 is not one Claude may see; call oriel_windows.',
    });
    world.fake.answer('capture', () => failure('permission'));
    expect(await world.run('computer', { windowId: 2, action: 'screenshot' })).toMatchObject({
      code: 'not-allowed',
      message: expect.stringContaining("Claude may not control Oriel's own window"),
    });
  });
});

describe('the other tools', () => {
  it('read_page sends tree with its arguments', async () => {
    const world = await withTab();
    world.fake.answer('tree', () => ({
      outline: '- button "Go" [ref_1]',
      refs: 1,
      truncated: true,
    }));
    const text = said(
      await world.run('read_page', { tabId: 1, filter: 'interactive', ref_id: 'ref_3' }),
    );
    expect(world.fake.of('tree')).toEqual([
      { target: { tab: 't1' }, filter: 'interactive', depth: 30, maxChars: 20_000, from: 'ref_3' },
    ]);
    expect(text).toContain('- button "Go" [ref_1]');
    expect(text).toContain('The outline was cut.');
  });

  it('get_page_text sends pageText', async () => {
    const world = await withTab();
    world.fake.answer('pageText', () => ({
      title: 'T',
      url: 'https://example.com/',
      text: 'Body',
      truncated: false,
    }));
    await world.run('get_page_text', { tabId: 1, max_chars: 5_000 });
    expect(world.fake.of('pageText')).toEqual([{ tab: 't1', maxChars: 5_000 }]);
  });

  it('form_input sends setValue and says the value read back as a JSON string', async () => {
    const world = await withTab();
    world.fake.answer('setValue', () => ({ value: 'a"b' }));
    expect(said(await world.run('form_input', { tabId: 1, ref: 'ref_2', value: 'a"b' }))).toBe(
      'Set ref_2 in tab 1; it now reads "a\\"b".',
    );
    expect(world.fake.of('setValue')).toEqual([
      { target: { tab: 't1' }, ref: 'ref_2', value: 'a"b' },
    ]);
  });

  it('javascript_tool sends evaluate with 30 seconds, and frames the JSON text of its result as it is', async () => {
    const world = await withTab();
    world.fake.answer('evaluate', () => ({ result: '{"n":2}', truncated: false }));
    const text = said(await world.run('javascript_tool', { tabId: 1, text: '({n: 1+1})' }));
    expect(text.split('\n')).toContain('{"n":2}');
    expect(text).not.toContain('\\"');
    expect(text).not.toContain('"result"');
    expect(text).not.toContain('cut at');
    expect(world.fake.of('evaluate')).toEqual([
      { tab: 't1', code: '({n: 1+1})', timeoutMs: 30_000 },
    ]);
    world.fake.answer('evaluate', () => ({ result: '"' + 'a'.repeat(49_999), truncated: true }));
    expect(said(await world.run('javascript_tool', { tabId: 1, text: 'x' }))).toContain(
      'The result was cut at 50000 characters.',
    );
    world.fake.answer('evaluate', () => ({ value: { n: 2 } }));
    expect(await world.run('javascript_tool', { tabId: 1, text: 'x' })).toEqual({
      ok: false,
      code: 'invalid',
      message: 'That did not work in Oriel.',
    });
  });

  it('read_console_messages filters by a pattern compiled in the worker, and cuts to the last limit', async () => {
    const world = await withTab();
    world.fake.answer('console', () => ({
      entries: [
        { level: 'log', text: 'one error', at: 1 },
        { level: 'warn', text: 'two', at: 2 },
        { level: 'error', text: 'three error', at: 3 },
        { level: 'error', text: 'four error', at: 4 },
      ],
    }));
    const text = said(
      await world.run('read_console_messages', {
        tabId: 1,
        pattern: 'err(or)?',
        limit: 2,
        clear: true,
      }),
    );
    expect(world.fake.of('console')).toEqual([{ target: { tab: 't1' }, clear: true }]);
    expect(text).toContain('error: three error\nerror: four error');
    expect(text).not.toContain('one error');
    expect(text).not.toContain('two');
  });

  it('refuses a pattern that does not compile, before asking main', async () => {
    const world = await withTab();
    expect(await world.run('read_console_messages', { tabId: 1, pattern: '([' })).toMatchObject({
      ok: false,
      code: 'arguments',
    });
    expect(world.fake.of('console')).toEqual([]);
  });

  it('read_network_requests writes one line a request, and says when Oriel does not offer it', async () => {
    const world = await withTab();
    world.fake.answer('requests', () => ({
      entries: [{ url: 'https://example.com/a.js', method: 'GET', status: 200, kind: 'script' }],
    }));
    expect(said(await world.run('read_network_requests', { tabId: 1 }))).toContain(
      'GET 200 script https://example.com/a.js',
    );
    expect(world.fake.of('requests')).toEqual([{ tab: 't1', clear: false }]);
    world.fake.answer('requests', () => failure('unknown'));
    expect(await world.run('read_network_requests', { tabId: 1 })).toEqual({
      ok: false,
      code: 'unknown-tool',
      message: 'Oriel does not offer read_network_requests in this version.',
    });
  });

  it('read_network_requests says when Oriel began recording with this call, and only then', async () => {
    const world = await withTab();
    world.fake.answer('requests', () => ({ entries: [], began: true }));
    expect(said(await world.run('read_network_requests', { tabId: 1 }))).toBe(
      'Tab 1 has no network requests. Oriel began recording its network requests with this call, so none before it are known; load the page again or let it fetch, then call again.',
    );
    world.fake.answer('requests', () => ({ entries: [], began: false }));
    expect(said(await world.run('read_network_requests', { tabId: 1 }))).toBe(
      'Tab 1 has no network requests.',
    );
    world.fake.answer('console', () => ({ entries: [], began: true }));
    expect(said(await world.run('read_console_messages', { tabId: 1 }))).toBe(
      'Tab 1 has no console messages.',
    );
  });

  it("resize_window resizes the tab's window", async () => {
    const world = await withTab();
    world.fake.answer('resize', () => ({ width: 800, height: 600 }));
    expect(said(await world.run('resize_window', { tabId: 1, width: 800, height: 600 }))).toBe(
      'Window 2 is now 800×600 points.',
    );
    expect(world.fake.of('resize')).toEqual([{ window: 'w1', width: 800, height: 600 }]);
  });

  it('oriel_windows says each window, its switch, and the session tabs in it', async () => {
    const world = await withTab();
    world.targets(
      [tabEntry('t1')],
      [windowEntry('w1', { interface: true, controlled: true }), windowEntry('w9')],
    );
    const text = said(await world.run('oriel_windows', {}));
    expect(text).toBe(
      [
        'window 2: 1440×900 points.',
        "Claude may control this window's own interface (windowId).",
        'Claude controls its interface now.',
        '  tab 1 (window 2, on show): "Example" https://example.com/',
        '',
        'window 3: 1440×900 points.',
        "Claude may not control this window's own interface: the person has not turned that on.",
      ].join('\n'),
    );
  });

  it('oriel_run_command sends command to the window', async () => {
    const world = await withTab();
    expect(said(await world.run('oriel_run_command', { windowId: 2, command: 'tab.new' }))).toBe(
      "Ran Oriel's command tab.new in window 2.",
    );
    expect(world.fake.of('command')).toEqual([{ window: 'w1', id: 'tab.new' }]);
  });

  it('oriel_context_menu lists items, and chooses one', async () => {
    const world = await withTab();
    world.fake.answer('menu', () => ({
      items: [
        { index: 0, id: 'back', label: 'Back', enabled: true },
        { index: 1, id: 'x', label: 'Search "x"', enabled: false },
      ],
    }));
    const text = said(await world.run('oriel_context_menu', { tabId: 1, ref: 'ref_1' }));
    expect(world.fake.of('menu')).toEqual([{ target: { tab: 't1' }, at: { ref: 'ref_1' } }]);
    expect(text).toContain('0: "Back"\n1: "Search \\"x\\"", disabled');
    expect(said(await world.run('oriel_context_menu', { tabId: 1, choose: 0 }))).toBe(
      'Chose item 0 of the menu in tab 1: "Back".',
    );
    expect(world.fake.of('menu')[1]).toEqual({ target: { tab: 't1' }, choose: 0 });
    world.fake.answer('menu', () => ({ items: [], covered: 'dialog "Cookies"' }));
    expect(said(await world.run('oriel_context_menu', { tabId: 1, ref: 'ref_1' }))).toBe(
      'No menu is open in tab 1. It was covered by "dialog \\"Cookies\\"".',
    );
  });

  it('oriel_dialog reports the dialog, or that none is open', async () => {
    const world = await withTab();
    world.fake.answer('dialog', () => null);
    expect(said(await world.run('oriel_dialog', { tabId: 1 }))).toBe('No dialog is open in tab 1.');
    expect(world.fake.of('dialog')).toEqual([{ tab: 't1' }]);
    world.fake.answer('dialog', () => ({ type: 'confirm', message: 'Sure?', open: true }));
    expect(said(await world.run('oriel_dialog', { tabId: 1 }))).toContain(
      'A confirm dialog of the page is open in tab 1; only the person can answer it.',
    );
  });

  it('answers an exception of its own as invalid', async () => {
    const world = await withTab();
    world.fake.answer('tree', () => {
      throw new TypeError('boom');
    });
    expect(await world.run('read_page', { tabId: 1 })).toEqual({
      ok: false,
      code: 'invalid',
      message: 'That did not work in Oriel.',
    });
  });

  it('says what a page was refused in the next answer about its tab', async () => {
    const world = await withTab();
    world.targets([tabEntry('t1', { refused: [{ what: 'file-chooser', at: 5 }] })]);
    world.fake.answer('capture', () => picture());
    await world.run('computer', { tabId: 1, action: 'screenshot' });
    world.fake.answer('pointer', () => ({ reached: 'page' }));
    expect(
      said(await world.run('computer', { tabId: 1, action: 'left_click', coordinate: [1, 1] })),
    ).toContain(
      'While Claude used tab 1, its page asked for "file-chooser", and Oriel refused it.',
    );
  });
});
