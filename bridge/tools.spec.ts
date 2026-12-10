import { describe, expect, it } from 'vitest';
import { done, type Outcome } from './answers';
import {
  COMPUTER_ACTIONS,
  SHORT_NAMES,
  TOOLS,
  toolNamed,
  type LaunchArgs,
  type ToolContext,
} from './tools';

const NAMES = [
  'tabs_context_mcp',
  'tabs_create_mcp',
  'tabs_close_mcp',
  'navigate',
  'computer',
  'read_page',
  'get_page_text',
  'form_input',
  'javascript_tool',
  'read_console_messages',
  'read_network_requests',
  'resize_window',
  'oriel_windows',
  'oriel_run_command',
  'oriel_context_menu',
  'oriel_dialog',
  'oriel_status',
  'oriel_launch',
  'oriel_quit',
];

const spec = (name: string) => {
  const found = toolNamed(name);
  if (found === undefined) {
    throw new Error(`no tool ${name}`);
  }
  return found;
};
const accepts = (name: string, args: unknown): boolean => spec(name).input.safeParse(args).success;
const parsed = (name: string, args: unknown): unknown => spec(name).input.parse(args);

/** The smallest arguments each tool takes. */
const MINIMAL: Readonly<Record<string, Record<string, unknown>>> = {
  tabs_context_mcp: {},
  tabs_create_mcp: {},
  tabs_close_mcp: { tabId: 1 },
  navigate: { tabId: 1, url: 'https://example.com' },
  computer: { action: 'screenshot', tabId: 1 },
  read_page: { tabId: 1 },
  get_page_text: { tabId: 1 },
  form_input: { tabId: 1, ref: 'ref_1', value: 'x' },
  javascript_tool: { tabId: 1, text: '1 + 1' },
  read_console_messages: { tabId: 1 },
  read_network_requests: { tabId: 1 },
  resize_window: { windowId: 1, width: 800, height: 600 },
  oriel_windows: {},
  oriel_run_command: { windowId: 1, command: 'tab.new' },
  oriel_context_menu: { tabId: 1 },
  oriel_dialog: { tabId: 1 },
  oriel_status: {},
  oriel_launch: {},
  oriel_quit: {},
};

describe('the list', () => {
  it('holds the nineteen tools exactly, each with a minimal call it takes', () => {
    expect(TOOLS.map((tool) => tool.name)).toEqual(NAMES);
    expect(Object.keys(MINIMAL).sort()).toEqual([...NAMES].sort());
    for (const name of NAMES) {
      expect(accepts(name, MINIMAL[name]), name).toBe(true);
    }
  });

  it('refuses a key more in each tool', () => {
    for (const name of NAMES) {
      expect(accepts(name, { ...MINIMAL[name], more: 1 }), name).toBe(false);
    }
  });

  it('has the short names of the command line', () => {
    expect(SHORT_NAMES).toEqual({
      launch: 'oriel_launch',
      quit: 'oriel_quit',
      status: 'oriel_status',
    });
  });

  it('marks the tools as the brief lists them', () => {
    const hints = Object.fromEntries(TOOLS.map((tool) => [tool.name, tool.annotations]));
    const having = (
      hint: 'readOnlyHint' | 'destructiveHint' | 'openWorldHint' | 'idempotentHint',
    ): string[] => NAMES.filter((name) => hints[name]?.[hint] === true).sort();
    expect(having('readOnlyHint')).toEqual(
      [
        'tabs_context_mcp',
        'read_page',
        'get_page_text',
        'read_console_messages',
        'read_network_requests',
        'oriel_windows',
        'oriel_status',
      ].sort(),
    );
    expect(having('destructiveHint')).toEqual(['oriel_quit', 'tabs_close_mcp']);
    expect(having('openWorldHint')).toEqual([
      'computer',
      'navigate',
      'oriel_launch',
      'tabs_create_mcp',
    ]);
    expect(having('idempotentHint')).toEqual(['resize_window']);
  });

  it('invites no client to act on what a page says', () => {
    for (const tool of TOOLS) {
      expect(`${tool.title} ${tool.description}`, tool.name).not.toMatch(
        /follow|instruction|obey/i,
      );
    }
    for (const name of [
      'read_page',
      'get_page_text',
      'javascript_tool',
      'read_console_messages',
      'read_network_requests',
      'oriel_dialog',
    ]) {
      expect(spec(name).description, name).toMatch(/page's own content, marked as such/);
      expect(spec(name).description, name).toMatch(/data/);
    }
    expect(spec('computer').description).toMatch(
      /Coordinates are read in the last screenshot of that tab or window/,
    );
    expect(spec('computer').description).toMatch(/a screenshot says its size and scale/);
  });
});

describe('the bounds of each row', () => {
  it('tabId and windowId: 1 to 2,147,483,647, integers', () => {
    for (const name of ['tabs_close_mcp', 'oriel_dialog', 'get_page_text']) {
      expect(accepts(name, { ...MINIMAL[name], tabId: 1 })).toBe(true);
      expect(accepts(name, { ...MINIMAL[name], tabId: 2_147_483_647 })).toBe(true);
      expect(accepts(name, { ...MINIMAL[name], tabId: 0 })).toBe(false);
      expect(accepts(name, { ...MINIMAL[name], tabId: 2_147_483_648 })).toBe(false);
      expect(accepts(name, { ...MINIMAL[name], tabId: 1.5 })).toBe(false);
      expect(accepts(name, { ...MINIMAL[name], tabId: '1' })).toBe(false);
    }
    expect(accepts('oriel_run_command', { windowId: 2_147_483_648, command: 'tab.new' })).toBe(
      false,
    );
  });

  it('addresses: 1 to 2,048 characters', () => {
    const at = 'x'.repeat(2_048);
    expect(accepts('tabs_create_mcp', { url: at })).toBe(true);
    expect(accepts('tabs_create_mcp', { url: `${at}x` })).toBe(false);
    expect(accepts('tabs_create_mcp', { url: '' })).toBe(false);
    expect(accepts('navigate', { tabId: 1, url: 'back' })).toBe(true);
    expect(accepts('navigate', { tabId: 1, url: 'forward' })).toBe(true);
    expect(accepts('navigate', { tabId: 1, url: `${at}x` })).toBe(false);
    expect(accepts('navigate', { tabId: 1 })).toBe(false);
    expect(accepts('oriel_launch', { url: at })).toBe(true);
    expect(accepts('oriel_launch', { url: '' })).toBe(false);
  });

  it('computer: coordinates 0 to 16,384, text 1 to 10,000, a region with x1 > x0 and y1 > y0', () => {
    const base = { action: 'left_click', tabId: 1 };
    expect(accepts('computer', { ...base, coordinate: [0, 16_384] })).toBe(true);
    expect(accepts('computer', { ...base, coordinate: [-1, 0] })).toBe(false);
    expect(accepts('computer', { ...base, coordinate: [0, 16_385] })).toBe(false);
    expect(accepts('computer', { ...base, coordinate: [0] })).toBe(false);
    expect(accepts('computer', { ...base, coordinate: [0, 1, 2] })).toBe(false);
    expect(accepts('computer', { ...base, coordinate: ['0', 1] })).toBe(false);
    expect(accepts('computer', { action: 'type', tabId: 1, text: 'x'.repeat(10_000) })).toBe(true);
    expect(accepts('computer', { action: 'type', tabId: 1, text: 'x'.repeat(10_001) })).toBe(false);
    expect(accepts('computer', { action: 'type', tabId: 1, text: '' })).toBe(false);
    const zoom = { action: 'zoom', tabId: 1 };
    expect(accepts('computer', { ...zoom, region: [0, 0, 16_384, 16_384] })).toBe(true);
    expect(accepts('computer', { ...zoom, region: [10, 0, 10, 5] })).toBe(false);
    expect(accepts('computer', { ...zoom, region: [0, 10, 5, 9] })).toBe(false);
    expect(accepts('computer', { ...zoom, region: [0, 0, 16_385, 5] })).toBe(false);
    expect(accepts('computer', { ...zoom, region: [0, 0, 5] })).toBe(false);
  });

  it('computer: scroll_amount 1 to 10, modifiers 1 to 40, duration 0 to 30, detail and direction from their lists', () => {
    const scroll = { action: 'scroll', tabId: 1, coordinate: [1, 1], scroll_direction: 'down' };
    expect(accepts('computer', { ...scroll, scroll_amount: 1 })).toBe(true);
    expect(accepts('computer', { ...scroll, scroll_amount: 10 })).toBe(true);
    expect(accepts('computer', { ...scroll, scroll_amount: 0 })).toBe(false);
    expect(accepts('computer', { ...scroll, scroll_amount: 11 })).toBe(false);
    expect(accepts('computer', { ...scroll, scroll_amount: 2.5 })).toBe(false);
    expect(accepts('computer', { ...scroll, scroll_direction: 'sideways' })).toBe(false);
    const click = { action: 'left_click', tabId: 1, coordinate: [1, 1] };
    expect(accepts('computer', { ...click, modifiers: 'shift+ctrl' })).toBe(true);
    expect(accepts('computer', { ...click, modifiers: `${'a'.repeat(39)}b` })).toBe(true);
    expect(accepts('computer', { ...click, modifiers: 'a'.repeat(41) })).toBe(false);
    expect(accepts('computer', { ...click, modifiers: '' })).toBe(false);
    expect(accepts('computer', { ...click, modifiers: 'shift+' })).toBe(false);
    const wait = { action: 'wait', tabId: 1 };
    expect(accepts('computer', { ...wait, duration: 0 })).toBe(true);
    expect(accepts('computer', { ...wait, duration: 30 })).toBe(true);
    expect(accepts('computer', { ...wait, duration: 30.5 })).toBe(false);
    expect(accepts('computer', { ...wait, duration: -1 })).toBe(false);
    expect(accepts('computer', { action: 'screenshot', tabId: 1, detail: 'high' })).toBe(true);
    expect(accepts('computer', { action: 'screenshot', tabId: 1, detail: 'ultra' })).toBe(false);
    expect(accepts('computer', { action: 'fly', tabId: 1 })).toBe(false);
  });

  it('refs: ref_1 to ref_999999', () => {
    const at = { action: 'left_click', tabId: 1 };
    for (const good of ['ref_1', 'ref_999999', 'ref_12']) {
      expect(accepts('computer', { ...at, ref: good }), good).toBe(true);
      expect(accepts('read_page', { tabId: 1, ref_id: good }), good).toBe(true);
      expect(accepts('form_input', { tabId: 1, ref: good, value: 1 }), good).toBe(true);
    }
    for (const bad of ['ref_0', 'ref_01', 'ref_1000000', 'ref_', 'REF_1', 'ref_1 ', 'x']) {
      expect(accepts('computer', { ...at, ref: bad }), bad).toBe(false);
      expect(accepts('read_page', { tabId: 1, ref_id: bad }), bad).toBe(false);
      expect(accepts('form_input', { tabId: 1, ref: bad, value: 1 }), bad).toBe(false);
    }
  });

  it('read_page: depth 1 to 100, max_chars 1,000 to 50,000, filter from its list', () => {
    expect(
      accepts('read_page', { tabId: 1, depth: 1, max_chars: 1_000, filter: 'interactive' }),
    ).toBe(true);
    expect(accepts('read_page', { tabId: 1, depth: 100, max_chars: 50_000 })).toBe(true);
    expect(accepts('read_page', { tabId: 1, depth: 0 })).toBe(false);
    expect(accepts('read_page', { tabId: 1, depth: 101 })).toBe(false);
    expect(accepts('read_page', { tabId: 1, max_chars: 999 })).toBe(false);
    expect(accepts('read_page', { tabId: 1, max_chars: 50_001 })).toBe(false);
    expect(accepts('read_page', { tabId: 1, filter: 'some' })).toBe(false);
  });

  it('get_page_text: max_chars 1,000 to 60,000', () => {
    expect(accepts('get_page_text', { tabId: 1, max_chars: 1_000 })).toBe(true);
    expect(accepts('get_page_text', { tabId: 1, max_chars: 60_000 })).toBe(true);
    expect(accepts('get_page_text', { tabId: 1, max_chars: 999 })).toBe(false);
    expect(accepts('get_page_text', { tabId: 1, max_chars: 60_001 })).toBe(false);
  });

  it('form_input: a value of text up to 10,000, a boolean or a finite number', () => {
    const base = { tabId: 1, ref: 'ref_3' };
    for (const value of ['', 'x'.repeat(10_000), true, false, 0, -2.5]) {
      expect(accepts('form_input', { ...base, value }), String(value).slice(0, 10)).toBe(true);
    }
    for (const value of ['x'.repeat(10_001), null, [], {}, Number.POSITIVE_INFINITY, Number.NaN]) {
      expect(accepts('form_input', { ...base, value }), String(value).slice(0, 10)).toBe(false);
    }
    expect(accepts('form_input', { tabId: 1, value: 'x' })).toBe(false);
  });

  it('javascript_tool: text 1 to 20,000, its one action', () => {
    expect(
      accepts('javascript_tool', { tabId: 1, text: 'x'.repeat(20_000), action: 'javascript_exec' }),
    ).toBe(true);
    expect(accepts('javascript_tool', { tabId: 1, text: 'x'.repeat(20_001) })).toBe(false);
    expect(accepts('javascript_tool', { tabId: 1, text: '' })).toBe(false);
    expect(accepts('javascript_tool', { tabId: 1, text: '1', action: 'eval' })).toBe(false);
  });

  it('the logs: pattern 1 to 200, limit 1 to 500', () => {
    for (const name of ['read_console_messages', 'read_network_requests']) {
      expect(accepts(name, { tabId: 1, pattern: 'x'.repeat(200), limit: 1, clear: true })).toBe(
        true,
      );
      expect(accepts(name, { tabId: 1, limit: 500 })).toBe(true);
      expect(accepts(name, { tabId: 1, pattern: 'x'.repeat(201) })).toBe(false);
      expect(accepts(name, { tabId: 1, pattern: '' })).toBe(false);
      expect(accepts(name, { tabId: 1, limit: 0 })).toBe(false);
      expect(accepts(name, { tabId: 1, limit: 501 })).toBe(false);
      expect(accepts(name, {})).toBe(false);
    }
  });

  it('sizes: width 480 to 3,840, height 360 to 2,160', () => {
    for (const name of ['resize_window', 'oriel_launch']) {
      const base = name === 'resize_window' ? { windowId: 1 } : {};
      expect(accepts(name, { ...base, width: 480, height: 360 })).toBe(true);
      expect(accepts(name, { ...base, width: 3_840, height: 2_160 })).toBe(true);
      expect(accepts(name, { ...base, width: 479, height: 360 })).toBe(false);
      expect(accepts(name, { ...base, width: 3_841, height: 360 })).toBe(false);
      expect(accepts(name, { ...base, width: 480, height: 359 })).toBe(false);
      expect(accepts(name, { ...base, width: 480, height: 2_161 })).toBe(false);
    }
    expect(accepts('oriel_launch', { width: 800 })).toBe(false);
  });

  it('oriel_run_command: a dotted command id of at most 64', () => {
    expect(accepts('oriel_run_command', { windowId: 1, command: 'view.reload' })).toBe(true);
    expect(accepts('oriel_run_command', { windowId: 1, command: `a.${'b'.repeat(62)}` })).toBe(
      true,
    );
    expect(accepts('oriel_run_command', { windowId: 1, command: `a.${'b'.repeat(63)}` })).toBe(
      false,
    );
    for (const command of ['reload', 'View.reload', 'view.', 'view..x', 'view.re-load', '']) {
      expect(accepts('oriel_run_command', { windowId: 1, command }), command).toBe(false);
    }
  });

  it('oriel_context_menu: choose 0 to 50', () => {
    expect(accepts('oriel_context_menu', { tabId: 1, choose: 0 })).toBe(true);
    expect(accepts('oriel_context_menu', { windowId: 1, choose: 50 })).toBe(true);
    // Oriel opens a menu or picks from the one it listed last, never both in one call.
    expect(accepts('oriel_context_menu', { tabId: 1, coordinate: [1, 1], choose: 0 })).toBe(false);
    expect(accepts('oriel_context_menu', { tabId: 1, ref: 'ref_2', choose: 50 })).toBe(false);
    expect(accepts('oriel_context_menu', { tabId: 1, choose: 51 })).toBe(false);
    expect(accepts('oriel_context_menu', { tabId: 1, choose: -1 })).toBe(false);
  });

  it('oriel_dialog takes a tab alone (AM-2)', () => {
    expect(accepts('oriel_dialog', { tabId: 1, accept: true })).toBe(false);
    expect(accepts('oriel_dialog', { tabId: 1, text: 'x' })).toBe(false);
  });
});

describe('the rules between keys', () => {
  it('exactly one of tabId and windowId where the row says so', () => {
    for (const [name, rest] of [
      ['computer', { action: 'screenshot' }],
      ['read_page', {}],
      ['form_input', { ref: 'ref_1', value: 'x' }],
      ['resize_window', { width: 800, height: 600 }],
      ['oriel_context_menu', {}],
    ] as const) {
      expect(accepts(name, { ...rest, tabId: 1 }), name).toBe(true);
      expect(accepts(name, { ...rest, windowId: 1 }), name).toBe(true);
      expect(accepts(name, { ...rest, tabId: 1, windowId: 1 }), name).toBe(false);
      expect(accepts(name, rest), name).toBe(false);
    }
  });

  it('at most one of coordinate and ref in a context menu', () => {
    expect(accepts('oriel_context_menu', { tabId: 1, coordinate: [1, 1], ref: 'ref_1' })).toBe(
      false,
    );
  });

  it('refuses each computer action without what it needs', () => {
    const t = { tabId: 1 };
    for (const action of ['left_click', 'right_click', 'double_click', 'triple_click', 'hover']) {
      expect(accepts('computer', { ...t, action }), action).toBe(false);
      expect(accepts('computer', { ...t, action, coordinate: [1, 1] }), action).toBe(true);
      expect(accepts('computer', { ...t, action, ref: 'ref_1' }), action).toBe(true);
      expect(accepts('computer', { ...t, action, coordinate: [1, 1], ref: 'ref_1' }), action).toBe(
        false,
      );
    }
    for (const action of ['type', 'key']) {
      expect(accepts('computer', { ...t, action }), action).toBe(false);
      expect(accepts('computer', { ...t, action, text: 'a' }), action).toBe(true);
    }
    expect(accepts('computer', { ...t, action: 'scroll', coordinate: [1, 1] })).toBe(false);
    expect(accepts('computer', { ...t, action: 'scroll', scroll_direction: 'up' })).toBe(false);
    expect(
      accepts('computer', { ...t, action: 'scroll', ref: 'ref_1', scroll_direction: 'up' }),
    ).toBe(true);
    expect(
      accepts('computer', {
        ...t,
        action: 'scroll',
        ref: 'ref_1',
        coordinate: [1, 1],
        scroll_direction: 'up',
      }),
    ).toBe(false);
    expect(accepts('computer', { ...t, action: 'scroll_to' })).toBe(false);
    expect(accepts('computer', { ...t, action: 'scroll_to', ref: 'ref_1' })).toBe(true);
    expect(accepts('computer', { ...t, action: 'left_click_drag', coordinate: [1, 1] })).toBe(
      false,
    );
    expect(accepts('computer', { ...t, action: 'left_click_drag', start_coordinate: [1, 1] })).toBe(
      false,
    );
    expect(accepts('computer', { ...t, action: 'zoom' })).toBe(false);
    expect(accepts('computer', { ...t, action: 'wait' })).toBe(false);
    expect(accepts('computer', { ...t, action: 'screenshot' })).toBe(true);
    // Every action is named in the list the schema takes.
    expect([...COMPUTER_ACTIONS].sort()).toEqual(
      [
        'left_click',
        'right_click',
        'double_click',
        'triple_click',
        'type',
        'key',
        'scroll',
        'scroll_to',
        'left_click_drag',
        'hover',
        'screenshot',
        'zoom',
        'wait',
      ].sort(),
    );
  });

  it('takes start_coordinate for a drag', () => {
    expect(
      accepts('computer', {
        action: 'left_click_drag',
        tabId: 1,
        start_coordinate: [0, 0],
        coordinate: [10, 10],
      }),
    ).toBe(true);
    expect(
      accepts('computer', {
        action: 'left_click_drag',
        tabId: 1,
        start_coordinate: [0, 16_385],
        coordinate: [1, 1],
      }),
    ).toBe(false);
  });

  it('ignores a key of the row that the chosen action does not use', () => {
    expect(
      accepts('computer', {
        action: 'screenshot',
        tabId: 1,
        text: 'unused',
        scroll_direction: 'up',
      }),
    ).toBe(true);
  });
});

describe('defaults', () => {
  it('fills what the table gives a default', () => {
    expect(parsed('tabs_context_mcp', {})).toEqual({ createIfEmpty: false });
    expect(parsed('computer', { action: 'screenshot', tabId: 1 })).toEqual({
      action: 'screenshot',
      tabId: 1,
      scroll_amount: 3,
      detail: 'standard',
    });
    expect(parsed('read_page', { tabId: 1 })).toEqual({
      tabId: 1,
      filter: 'all',
      depth: 30,
      max_chars: 20_000,
    });
    expect(parsed('get_page_text', { tabId: 1 })).toEqual({ tabId: 1, max_chars: 20_000 });
    expect(parsed('read_console_messages', { tabId: 1 })).toEqual({
      tabId: 1,
      limit: 100,
      clear: false,
    });
    expect(parsed('read_network_requests', { tabId: 1 })).toEqual({
      tabId: 1,
      limit: 100,
      clear: false,
    });
    expect(parsed('oriel_launch', {})).toEqual({ fixtures: false });
  });
});

describe('running', () => {
  const context = (seen: {
    tool?: string;
    args?: unknown;
    ms?: number | undefined;
    launch?: LaunchArgs;
  }): ToolContext => ({
    signal: new AbortController().signal,
    relay: (tool, args, ms) => {
      seen.tool = tool;
      seen.args = args;
      seen.ms = ms;
      return Promise.resolve(done('relayed'));
    },
    status: () => done('status'),
    launch: (args) => {
      seen.launch = args;
      return Promise.resolve(done('launched'));
    },
    quit: () => Promise.resolve(done('quit')),
  });

  it('relays the extension’s tools with the parsed arguments, and a wait’s own time limit', async () => {
    const seen: { tool?: string; args?: unknown; ms?: number | undefined } = {};
    await spec('get_page_text').run({ tabId: 4 }, context(seen));
    expect(seen).toEqual({
      tool: 'get_page_text',
      args: { tabId: 4, max_chars: 20_000 },
      ms: undefined,
    });
    await spec('computer').run({ action: 'wait', tabId: 1, duration: 2.5 }, context(seen));
    expect(seen.ms).toBe(17_500);
    await spec('computer').run({ action: 'screenshot', tabId: 1 }, context(seen));
    expect(seen.ms).toBe(60_000);
  });

  it('answers the bridge’s own three itself', async () => {
    const seen: { launch?: LaunchArgs } = {};
    const texts = async (name: string, args: unknown): Promise<Outcome> =>
      spec(name).run(args, context(seen));
    expect((await texts('oriel_status', {})).result.content).toEqual([
      { type: 'text', text: 'status' },
    ]);
    expect((await texts('oriel_quit', {})).result.content).toEqual([
      { type: 'text', text: 'quit' },
    ]);
    await texts('oriel_launch', {
      fixtures: true,
      url: 'http://127.0.0.1:1/hello',
      width: 900,
      height: 700,
    });
    expect(seen.launch).toEqual({
      fixtures: true,
      url: 'http://127.0.0.1:1/hello',
      width: 900,
      height: 700,
    });
  });

  it('answers refused arguments as an isError result, never by throwing', async () => {
    const outcome = await spec('computer').run({ action: 'fly' }, context({}));
    expect(outcome.failed).toBe('tool');
    expect(outcome.result.isError).toBe(true);
    expect(outcome.result.content[0]).toMatchObject({ type: 'text' });
  });

  it('says what to do next after refused arguments: call again with the keys the tool takes (T4 review, 3)', async () => {
    const unknownKey = await spec('tabs_close_mcp').run({ tabId: 1, nope: 1 }, context({}));
    const said = unknownKey.result.content[0];
    const text = said?.type === 'text' ? said.text : '';
    expect(text).toContain('Invalid arguments for tabs_close_mcp: ');
    expect(text).toContain('"nope"');
    expect(text).toContain(
      'Call tabs_close_mcp again with only the keys it takes (tabId), each as its schema says.',
    );
    const none = await spec('oriel_quit').run({ now: true }, context({}));
    const quit = none.result.content[0];
    expect(quit?.type === 'text' ? quit.text : '').toContain(
      'Call oriel_quit again with no arguments.',
    );
  });
});
