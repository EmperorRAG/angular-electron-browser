import { describe, expect, it } from 'vitest';
import { readToolArgs, TOOL_NAMES, type ToolName } from './tool-args';

const MAX_ID = 2_147_483_647;

function ok(tool: ToolName, args: unknown): unknown {
  const read = readToolArgs(tool, args);
  if (!read.ok) {
    throw new Error(`${tool} refused ${JSON.stringify(args)}: ${read.message}`);
  }
  return read.args;
}

function refused(tool: ToolName, args: unknown): string {
  const read = readToolArgs(tool, args);
  if (read.ok) {
    throw new Error(`${tool} took ${JSON.stringify(args)}`);
  }
  return read.message;
}

describe('readToolArgs', () => {
  it("knows the sixteen tools of the table, and not the bridge's own", () => {
    expect(TOOL_NAMES).toHaveLength(16);
    expect(TOOL_NAMES).not.toContain('oriel_status');
    expect(TOOL_NAMES).not.toContain('oriel_launch');
    expect(TOOL_NAMES).not.toContain('oriel_quit');
  });

  it('refuses a key not in the row for every tool, and what is no plain object', () => {
    for (const tool of TOOL_NAMES) {
      expect(refused(tool, { stray: 1 }), tool).toContain('"stray"');
      expect(refused(tool, null), tool).toContain('must be an object');
      expect(refused(tool, [1]), tool).toContain('must be an object');
    }
    expect(
      refused('oriel_dialog', JSON.parse('{"tabId":1,"__proto__":{"accept":true}}')),
    ).toContain('__proto__');
    expect(refused('oriel_dialog', { tabId: 1, accept: true })).toContain('"accept"');
    expect(refused('oriel_dialog', { tabId: 1, text: 'x' })).toContain('"text"');
  });

  it('holds every tabId and windowId to 1 .. 2,147,483,647, whole', () => {
    expect(ok('tabs_close_mcp', { tabId: 1 })).toEqual({ tool: 'tabs_close_mcp', tabId: 1 });
    expect(ok('tabs_close_mcp', { tabId: MAX_ID })).toEqual({
      tool: 'tabs_close_mcp',
      tabId: MAX_ID,
    });
    for (const tabId of [0, MAX_ID + 1, 1.5, '1', -1, Number.NaN]) {
      expect(refused('tabs_close_mcp', { tabId }), String(tabId)).toContain('tabId');
    }
    expect(refused('tabs_close_mcp', {})).toContain('tabId is required');
    expect(refused('oriel_run_command', { windowId: 0, command: 'tab.new' })).toContain('windowId');
  });

  it('tabs_context_mcp and tabs_create_mcp', () => {
    expect(ok('tabs_context_mcp', {})).toEqual({ tool: 'tabs_context_mcp', createIfEmpty: false });
    expect(ok('tabs_context_mcp', { createIfEmpty: true })).toEqual({
      tool: 'tabs_context_mcp',
      createIfEmpty: true,
    });
    expect(refused('tabs_context_mcp', { createIfEmpty: 'yes' })).toContain('true or false');
    expect(ok('tabs_create_mcp', {})).toEqual({ tool: 'tabs_create_mcp', url: null });
    expect(ok('tabs_create_mcp', { url: 'a'.repeat(2048) })).toMatchObject({
      url: 'a'.repeat(2048),
    });
    expect(refused('tabs_create_mcp', { url: 'a'.repeat(2049) })).toContain('url');
    expect(refused('tabs_create_mcp', { url: '' })).toContain('url');
  });

  it('navigate', () => {
    expect(ok('navigate', { tabId: 2, url: 'back' })).toEqual({
      tool: 'navigate',
      tabId: 2,
      url: 'back',
    });
    expect(refused('navigate', { tabId: 2 })).toContain('url');
    expect(refused('navigate', { url: 'x' })).toContain('tabId');
    expect(refused('navigate', { tabId: 2, url: 'x'.repeat(2049) })).toContain('url');
  });

  it('computer: exactly one of tabId and windowId', () => {
    expect(refused('computer', { action: 'screenshot' })).toContain(
      'exactly one of tabId and windowId',
    );
    expect(refused('computer', { action: 'screenshot', tabId: 1, windowId: 1 })).toContain(
      'exactly one of tabId and windowId',
    );
    expect(ok('computer', { action: 'screenshot', windowId: 3 })).toEqual({
      tool: 'computer',
      target: { kind: 'window', n: 3 },
      do: { action: 'screenshot', detail: 'standard' },
    });
    expect(refused('computer', { tabId: 1 })).toContain('needs an action');
    expect(refused('computer', { tabId: 1, action: 'press' })).toContain('action must be one of');
  });

  it('computer: every action without what it needs', () => {
    const tab = { tabId: 1 };
    for (const action of ['left_click', 'right_click', 'double_click', 'triple_click', 'hover']) {
      expect(refused('computer', { ...tab, action }), action).toContain(
        'exactly one of coordinate and ref',
      );
      expect(
        refused('computer', { ...tab, action, coordinate: [1, 1], ref: 'ref_1' }),
        action,
      ).toContain('exactly one of coordinate and ref');
      expect(ok('computer', { ...tab, action, ref: 'ref_1' }), action).toMatchObject({
        do: { action, at: { ref: 'ref_1' }, modifiers: [] },
      });
    }
    expect(refused('computer', { ...tab, action: 'type' })).toContain('needs text');
    expect(refused('computer', { ...tab, action: 'key' })).toContain('needs text');
    expect(refused('computer', { ...tab, action: 'scroll', ref: 'ref_1' })).toContain(
      'needs scroll_direction',
    );
    expect(refused('computer', { ...tab, action: 'scroll', scroll_direction: 'up' })).toContain(
      'exactly one of coordinate and ref',
    );
    expect(refused('computer', { ...tab, action: 'scroll_to' })).toContain('needs ref');
    expect(
      refused('computer', { ...tab, action: 'left_click_drag', coordinate: [1, 1] }),
    ).toContain('needs start_coordinate');
    expect(
      refused('computer', { ...tab, action: 'left_click_drag', start_coordinate: [1, 1] }),
    ).toContain('needs coordinate');
    expect(refused('computer', { ...tab, action: 'zoom' })).toContain('needs region');
    expect(refused('computer', { ...tab, action: 'wait' })).toContain('needs duration');
  });

  it('computer: what each action takes, with the defaults filled in', () => {
    const tab = { tabId: 1 };
    expect(
      ok('computer', {
        ...tab,
        action: 'left_click',
        coordinate: [0, 16384],
        modifiers: 'ctrl+shift',
      }),
    ).toEqual({
      tool: 'computer',
      target: { kind: 'tab', n: 1 },
      do: { action: 'left_click', at: { coordinate: [0, 16384] }, modifiers: ['control', 'shift'] },
    });
    expect(
      ok('computer', { ...tab, action: 'scroll', coordinate: [5, 5], scroll_direction: 'down' }),
    ).toMatchObject({
      do: { action: 'scroll', direction: 'down', amount: 3, modifiers: [] },
    });
    expect(
      ok('computer', {
        ...tab,
        action: 'left_click_drag',
        start_coordinate: [1, 2],
        coordinate: [3, 4],
      }),
    ).toMatchObject({ do: { action: 'left_click_drag', from: [1, 2], to: [3, 4] } });
    expect(
      ok('computer', { ...tab, action: 'zoom', region: [0, 0, 10, 10], detail: 'high' }),
    ).toMatchObject({
      do: { action: 'zoom', region: [0, 0, 10, 10], detail: 'high' },
    });
    expect(ok('computer', { ...tab, action: 'wait', duration: 0 })).toMatchObject({
      do: { duration: 0 },
    });
    expect(ok('computer', { ...tab, action: 'wait', duration: 30 })).toMatchObject({
      do: { duration: 30 },
    });
    // A key of the row that the action does not use is ignored.
    expect(
      ok('computer', { ...tab, action: 'screenshot', text: 'x', coordinate: [1, 1] }),
    ).toMatchObject({
      do: { action: 'screenshot' },
    });
  });

  it('computer: each argument at and past its bounds', () => {
    const click = { tabId: 1, action: 'left_click' };
    for (const coordinate of [
      [-1, 0],
      [0, 16385],
      [1],
      [1, 2, 3],
      [Number.NaN, 1],
      ['1', 1],
      'x',
    ]) {
      expect(refused('computer', { ...click, coordinate }), JSON.stringify(coordinate)).toContain(
        'coordinate',
      );
    }
    for (const bad of ['ref_0', 'ref_1234567', 'ref_x', 'REF_1', 'ref_01']) {
      expect(refused('computer', { ...click, ref: bad }), bad).toContain('ref');
    }
    expect(ok('computer', { ...click, ref: 'ref_123456' })).toBeTruthy();
    const typed = { tabId: 1, action: 'type' };
    expect(ok('computer', { ...typed, text: 'x'.repeat(10_000) })).toBeTruthy();
    expect(refused('computer', { ...typed, text: 'x'.repeat(10_001) })).toContain('text');
    expect(refused('computer', { ...typed, text: '' })).toContain('text');
    const zoom = { tabId: 1, action: 'zoom' };
    expect(refused('computer', { ...zoom, region: [10, 0, 10, 5] })).toContain(
      'x1 greater than x0',
    );
    expect(refused('computer', { ...zoom, region: [0, 5, 10, 5] })).toContain('y1 greater than y0');
    expect(refused('computer', { ...zoom, region: [0, 0, 16385, 5] })).toContain('region');
    const scroll = { tabId: 1, action: 'scroll', ref: 'ref_1', scroll_direction: 'up' };
    expect(ok('computer', { ...scroll, scroll_amount: 1 })).toMatchObject({ do: { amount: 1 } });
    expect(ok('computer', { ...scroll, scroll_amount: 10 })).toMatchObject({ do: { amount: 10 } });
    for (const amount of [0, 11, 1.5]) {
      expect(refused('computer', { ...scroll, scroll_amount: amount })).toContain('scroll_amount');
    }
    expect(refused('computer', { ...scroll, scroll_direction: 'sideways' })).toContain(
      'scroll_direction',
    );
    expect(refused('computer', { ...click, ref: 'ref_1', modifiers: 'x'.repeat(41) })).toContain(
      'modifiers',
    );
    expect(refused('computer', { ...click, ref: 'ref_1', modifiers: 'hyper' })).toContain(
      'modifiers',
    );
    const wait = { tabId: 1, action: 'wait' };
    for (const duration of [-0.1, 30.1, Number.POSITIVE_INFINITY, '1']) {
      expect(refused('computer', { ...wait, duration }), String(duration)).toContain('duration');
    }
    expect(refused('computer', { tabId: 1, action: 'screenshot', detail: 'low' })).toContain(
      'detail',
    );
  });

  it('read_page', () => {
    expect(ok('read_page', { tabId: 1 })).toEqual({
      tool: 'read_page',
      target: { kind: 'tab', n: 1 },
      filter: 'all',
      depth: 30,
      maxChars: 20_000,
      refId: null,
    });
    expect(
      ok('read_page', {
        windowId: 1,
        filter: 'interactive',
        depth: 100,
        max_chars: 50_000,
        ref_id: 'ref_3',
      }),
    ).toMatchObject({
      filter: 'interactive',
      depth: 100,
      maxChars: 50_000,
      refId: 'ref_3',
    });
    expect(ok('read_page', { tabId: 1, depth: 1, max_chars: 1_000 })).toMatchObject({
      depth: 1,
      maxChars: 1_000,
    });
    expect(refused('read_page', { tabId: 1, depth: 0 })).toContain('depth');
    expect(refused('read_page', { tabId: 1, depth: 101 })).toContain('depth');
    expect(refused('read_page', { tabId: 1, max_chars: 999 })).toContain('max_chars');
    expect(refused('read_page', { tabId: 1, max_chars: 50_001 })).toContain('max_chars');
    expect(refused('read_page', { tabId: 1, filter: 'some' })).toContain('filter');
    expect(refused('read_page', { tabId: 1, ref_id: 'ref' })).toContain('ref_id');
    expect(refused('read_page', {})).toContain('exactly one of tabId and windowId');
  });

  it('get_page_text', () => {
    expect(ok('get_page_text', { tabId: 1 })).toEqual({
      tool: 'get_page_text',
      tabId: 1,
      maxChars: 20_000,
    });
    expect(ok('get_page_text', { tabId: 1, max_chars: 60_000 })).toMatchObject({
      maxChars: 60_000,
    });
    expect(refused('get_page_text', { tabId: 1, max_chars: 60_001 })).toContain('max_chars');
    expect(refused('get_page_text', { tabId: 1, max_chars: 999 })).toContain('max_chars');
    expect(refused('get_page_text', { windowId: 1 })).toContain('windowId');
  });

  it('form_input', () => {
    for (const value of ['', 'x'.repeat(10_000), true, false, 0, -3.5]) {
      expect(ok('form_input', { tabId: 1, ref: 'ref_2', value }), String(value)).toMatchObject({
        value,
      });
    }
    expect(refused('form_input', { tabId: 1, ref: 'ref_2', value: 'x'.repeat(10_001) })).toContain(
      'value',
    );
    expect(refused('form_input', { tabId: 1, ref: 'ref_2', value: null })).toContain('value');
    expect(refused('form_input', { tabId: 1, ref: 'ref_2', value: Number.NaN })).toContain('value');
    expect(refused('form_input', { tabId: 1, ref: 'ref_2' })).toContain('needs value');
    expect(refused('form_input', { tabId: 1, value: 'x' })).toContain('needs ref');
    expect(refused('form_input', { tabId: 1, windowId: 2, ref: 'ref_2', value: 'x' })).toContain(
      'exactly one of tabId and windowId',
    );
  });

  it('javascript_tool', () => {
    expect(ok('javascript_tool', { tabId: 1, text: '1+1' })).toEqual({
      tool: 'javascript_tool',
      tabId: 1,
      text: '1+1',
    });
    expect(
      ok('javascript_tool', { tabId: 1, text: 'x'.repeat(20_000), action: 'javascript_exec' }),
    ).toBeTruthy();
    expect(refused('javascript_tool', { tabId: 1, text: 'x'.repeat(20_001) })).toContain('text');
    expect(refused('javascript_tool', { tabId: 1, text: '1', action: 'eval' })).toContain('action');
    expect(refused('javascript_tool', { tabId: 1 })).toContain('needs text');
    expect(refused('javascript_tool', { windowId: 1, text: '1' })).toContain('windowId');
  });

  it('read_console_messages and read_network_requests', () => {
    for (const tool of ['read_console_messages', 'read_network_requests'] as const) {
      expect(ok(tool, { tabId: 1 })).toEqual({
        tool,
        tabId: 1,
        pattern: null,
        limit: 100,
        clear: false,
      });
      expect(
        ok(tool, { tabId: 1, pattern: 'x'.repeat(200), limit: 500, clear: true }),
      ).toMatchObject({
        limit: 500,
        clear: true,
      });
      expect(ok(tool, { tabId: 1, limit: 1 })).toMatchObject({ limit: 1 });
      expect(refused(tool, { tabId: 1, pattern: 'x'.repeat(201) })).toContain('pattern');
      expect(refused(tool, { tabId: 1, pattern: '' })).toContain('pattern');
      expect(refused(tool, { tabId: 1, limit: 0 })).toContain('limit');
      expect(refused(tool, { tabId: 1, limit: 501 })).toContain('limit');
      expect(refused(tool, { tabId: 1, clear: 1 })).toContain('clear');
    }
  });

  it('resize_window', () => {
    expect(ok('resize_window', { tabId: 1, width: 480, height: 360 })).toEqual({
      tool: 'resize_window',
      target: { kind: 'tab', n: 1 },
      width: 480,
      height: 360,
    });
    expect(ok('resize_window', { windowId: 1, width: 3840, height: 2160 })).toBeTruthy();
    expect(refused('resize_window', { windowId: 1, width: 479, height: 360 })).toContain('width');
    expect(refused('resize_window', { windowId: 1, width: 3841, height: 360 })).toContain('width');
    expect(refused('resize_window', { windowId: 1, width: 500, height: 359 })).toContain('height');
    expect(refused('resize_window', { windowId: 1, width: 500, height: 2161 })).toContain('height');
    expect(refused('resize_window', { windowId: 1, width: 500 })).toContain('needs height');
  });

  it('oriel_windows, oriel_run_command, oriel_context_menu and oriel_dialog', () => {
    expect(ok('oriel_windows', {})).toEqual({ tool: 'oriel_windows' });
    expect(ok('oriel_run_command', { windowId: 1, command: 'tab.new' })).toEqual({
      tool: 'oriel_run_command',
      windowId: 1,
      command: 'tab.new',
    });
    expect(ok('oriel_run_command', { windowId: 1, command: `a.${'b'.repeat(62)}` })).toBeTruthy();
    expect(refused('oriel_run_command', { windowId: 1, command: `a.${'b'.repeat(63)}` })).toContain(
      'command',
    );
    for (const command of ['tab', 'Tab.new', 'tab.', 'tab..new', 'tab.new!', '1.a']) {
      expect(refused('oriel_run_command', { windowId: 1, command }), command).toContain('command');
    }
    expect(refused('oriel_run_command', { tabId: 1, command: 'tab.new' })).toContain('tabId');
    expect(ok('oriel_context_menu', { tabId: 1 })).toEqual({
      tool: 'oriel_context_menu',
      target: { kind: 'tab', n: 1 },
      at: null,
      choose: null,
    });
    expect(ok('oriel_context_menu', { windowId: 1, coordinate: [1, 2] })).toMatchObject({
      at: { coordinate: [1, 2] },
      choose: null,
    });
    expect(ok('oriel_context_menu', { tabId: 1, ref: 'ref_1' })).toMatchObject({
      at: { ref: 'ref_1' },
      choose: null,
    });
    expect(ok('oriel_context_menu', { windowId: 1, choose: 50 })).toMatchObject({
      at: null,
      choose: 50,
    });
    // Oriel opens a menu or picks from the one it listed last, never both: the pair is refused with what to do.
    expect(refused('oriel_context_menu', { windowId: 1, coordinate: [1, 2], choose: 0 })).toBe(
      'choose picks an item of the menu listed last: give it alone, without coordinate or ref.',
    );
    expect(refused('oriel_context_menu', { tabId: 1, ref: 'ref_1', choose: 0 })).toBe(
      'choose picks an item of the menu listed last: give it alone, without coordinate or ref.',
    );
    expect(refused('oriel_context_menu', { tabId: 1, ref: 'ref_1', coordinate: [1, 1] })).toContain(
      'at most one of coordinate and ref',
    );
    expect(refused('oriel_context_menu', { tabId: 1, choose: 51 })).toContain('choose');
    expect(ok('oriel_dialog', { tabId: 5 })).toEqual({ tool: 'oriel_dialog', tabId: 5 });
    expect(refused('oriel_dialog', { windowId: 5 })).toContain('windowId');
  });
});
