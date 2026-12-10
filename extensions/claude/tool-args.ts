/**
 * The arguments of every tool (plan A.10), checked again without a library: the bridge checks the same table with
 * zod, but the extension never trusts a program. Every object is strict: a key not in its tool's row refuses the
 * call. A key of the row that the chosen action does not use is ignored. Integers are safe integers; numbers are
 * finite. A refusal says what is wrong, in words a model can act on.
 *
 * Pure: imports only its own folder.
 */
import { modifiersOf, type PointerModifier } from './keys';

/** The tools of the table, in its order. The bridge's own (`oriel_status`, `oriel_launch`, `oriel_quit`) never reach the extension. */
export const TOOL_NAMES = [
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
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export function isToolName(value: string): value is ToolName {
  return (TOOL_NAMES as readonly string[]).includes(value);
}

export const ARG_LIMITS = {
  id: 2_147_483_647,
  url: 2_048,
  coordinate: 16_384,
  text: 10_000,
  code: 20_000,
  pattern: 200,
  modifiers: 40,
  command: 64,
} as const;

/** `ref_12`, as A.7's guard of references has it. */
export const REF = /^ref_[1-9]\d{0,5}$/;
/** A command of Oriel's: `tab.new`, `view.zoomIn`. */
export const COMMAND = /^[a-z][A-Za-z0-9]*(\.[a-z][A-Za-z0-9]*)+$/;

/** A tab or a window, by the extension's number for it. */
export type TargetArg =
  { readonly kind: 'tab'; readonly n: number } | { readonly kind: 'window'; readonly n: number };
export type Pair = readonly [number, number];
export type Quad = readonly [number, number, number, number];
/** Where a pointer goes: a coordinate of the last screenshot, or a reference. */
export type PlaceArg = { readonly coordinate: Pair } | { readonly ref: string };

export type ClickAction = 'left_click' | 'right_click' | 'double_click' | 'triple_click' | 'hover';
export const COMPUTER_ACTIONS = [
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
] as const;
export type ComputerActionName = (typeof COMPUTER_ACTIONS)[number];
export type Direction = 'up' | 'down' | 'left' | 'right';
export type Detail = 'standard' | 'high';

export type ComputerAction =
  | {
      readonly action: ClickAction;
      readonly at: PlaceArg;
      readonly modifiers: readonly PointerModifier[];
    }
  | { readonly action: 'type' | 'key'; readonly text: string }
  | {
      readonly action: 'scroll';
      readonly at: PlaceArg;
      readonly direction: Direction;
      readonly amount: number;
      readonly modifiers: readonly PointerModifier[];
    }
  | { readonly action: 'scroll_to'; readonly ref: string }
  | {
      readonly action: 'left_click_drag';
      readonly from: Pair;
      readonly to: Pair;
      readonly modifiers: readonly PointerModifier[];
    }
  | { readonly action: 'screenshot'; readonly detail: Detail }
  | { readonly action: 'zoom'; readonly region: Quad; readonly detail: Detail }
  | { readonly action: 'wait'; readonly duration: number };

export type LogTool = 'read_console_messages' | 'read_network_requests';

export type ToolArgs =
  | { readonly tool: 'tabs_context_mcp'; readonly createIfEmpty: boolean }
  | { readonly tool: 'tabs_create_mcp'; readonly url: string | null }
  | { readonly tool: 'tabs_close_mcp'; readonly tabId: number }
  | { readonly tool: 'navigate'; readonly tabId: number; readonly url: string }
  | { readonly tool: 'computer'; readonly target: TargetArg; readonly do: ComputerAction }
  | {
      readonly tool: 'read_page';
      readonly target: TargetArg;
      readonly filter: 'all' | 'interactive';
      readonly depth: number;
      readonly maxChars: number;
      readonly refId: string | null;
    }
  | { readonly tool: 'get_page_text'; readonly tabId: number; readonly maxChars: number }
  | {
      readonly tool: 'form_input';
      readonly target: TargetArg;
      readonly ref: string;
      readonly value: string | boolean | number;
    }
  | { readonly tool: 'javascript_tool'; readonly tabId: number; readonly text: string }
  | {
      readonly tool: LogTool;
      readonly tabId: number;
      readonly pattern: string | null;
      readonly limit: number;
      readonly clear: boolean;
    }
  | {
      readonly tool: 'resize_window';
      readonly target: TargetArg;
      readonly width: number;
      readonly height: number;
    }
  | { readonly tool: 'oriel_windows' }
  | { readonly tool: 'oriel_run_command'; readonly windowId: number; readonly command: string }
  | {
      readonly tool: 'oriel_context_menu';
      readonly target: TargetArg;
      readonly at: PlaceArg | null;
      readonly choose: number | null;
    }
  | { readonly tool: 'oriel_dialog'; readonly tabId: number };

export type ArgsRead =
  { readonly ok: true; readonly args: ToolArgs } | { readonly ok: false; readonly message: string };

/** The keys of each tool's row. */
const ROWS: Readonly<Record<ToolName, readonly string[]>> = {
  tabs_context_mcp: ['createIfEmpty'],
  tabs_create_mcp: ['url'],
  tabs_close_mcp: ['tabId'],
  navigate: ['tabId', 'url'],
  computer: [
    'action',
    'tabId',
    'windowId',
    'coordinate',
    'start_coordinate',
    'ref',
    'text',
    'region',
    'scroll_direction',
    'scroll_amount',
    'modifiers',
    'duration',
    'detail',
  ],
  read_page: ['tabId', 'windowId', 'filter', 'depth', 'max_chars', 'ref_id'],
  get_page_text: ['tabId', 'max_chars'],
  form_input: ['tabId', 'windowId', 'ref', 'value'],
  javascript_tool: ['tabId', 'text', 'action'],
  read_console_messages: ['tabId', 'pattern', 'limit', 'clear'],
  read_network_requests: ['tabId', 'pattern', 'limit', 'clear'],
  resize_window: ['tabId', 'windowId', 'width', 'height'],
  oriel_windows: [],
  oriel_run_command: ['windowId', 'command'],
  oriel_context_menu: ['tabId', 'windowId', 'coordinate', 'ref', 'choose'],
  oriel_dialog: ['tabId'],
};

/** A refusal, thrown inside this module only and caught by `readToolArgs`. */
interface Refusal {
  readonly refusal: string;
}

function refuse(message: string): never {
  const refusal: Refusal = { refusal: message };
  throw refusal;
}

function isRefusal(value: unknown): value is Refusal {
  return (
    typeof value === 'object' &&
    value !== null &&
    Object.hasOwn(value, 'refusal') &&
    typeof (value as Refusal).refusal === 'string'
  );
}

function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** The arguments object of one tool, read by own keys alone. */
function rowOf(tool: ToolName, args: unknown): Readonly<Record<string, unknown>> {
  if (!isPlainObject(args)) {
    refuse(`The arguments of ${tool} must be an object.`);
  }
  const allowed = ROWS[tool];
  for (const key of Reflect.ownKeys(args)) {
    if (typeof key !== 'string' || !allowed.includes(key)) {
      const named = typeof key === 'string' ? JSON.stringify(key) : 'a symbol';
      const known = allowed.length === 0 ? 'it takes none' : `it takes ${allowed.join(', ')}`;
      refuse(`${tool} does not take the argument ${named}; ${known}.`);
    }
  }
  return args;
}

function has(row: Readonly<Record<string, unknown>>, key: string): boolean {
  return Object.hasOwn(row, key);
}

function integer(
  row: Readonly<Record<string, unknown>>,
  key: string,
  min: number,
  max: number,
): number {
  const value = row[key];
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
    refuse(`${key} must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

function optionalInteger(
  row: Readonly<Record<string, unknown>>,
  key: string,
  min: number,
  max: number,
  fallback: number,
): number {
  return has(row, key) ? integer(row, key, min, max) : fallback;
}

function finite(value: unknown, key: string, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
    refuse(`${key} must be a number from ${min} to ${max}.`);
  }
  return value;
}

function text(
  row: Readonly<Record<string, unknown>>,
  key: string,
  min: number,
  max: number,
): string {
  const value = row[key];
  if (typeof value !== 'string' || value.length < min || value.length > max) {
    refuse(`${key} must be a text of ${min} to ${max} characters.`);
  }
  return value;
}

function optionalText(
  row: Readonly<Record<string, unknown>>,
  key: string,
  min: number,
  max: number,
): string | null {
  return has(row, key) ? text(row, key, min, max) : null;
}

function bool(row: Readonly<Record<string, unknown>>, key: string, fallback: boolean): boolean {
  if (!has(row, key)) {
    return fallback;
  }
  const value = row[key];
  if (typeof value !== 'boolean') {
    refuse(`${key} must be true or false.`);
  }
  return value;
}

function oneOf<T extends string>(
  row: Readonly<Record<string, unknown>>,
  key: string,
  values: readonly T[],
): T {
  const value = row[key];
  if (typeof value !== 'string' || !(values as readonly string[]).includes(value)) {
    refuse(`${key} must be one of ${values.join(', ')}.`);
  }
  return value as T;
}

function optionalOneOf<T extends string>(
  row: Readonly<Record<string, unknown>>,
  key: string,
  values: readonly T[],
  fallback: T,
): T {
  return has(row, key) ? oneOf(row, key, values) : fallback;
}

function ref(row: Readonly<Record<string, unknown>>, key: string): string {
  const value = row[key];
  if (typeof value !== 'string' || !REF.test(value)) {
    refuse(`${key} must be a reference as read_page writes it, such as ref_12.`);
  }
  return value;
}

function numbers(row: Readonly<Record<string, unknown>>, key: string, count: 2 | 4): number[] {
  const value = row[key];
  const shape = count === 2 ? '[x, y]' : '[x0, y0, x1, y1]';
  if (!Array.isArray(value) || value.length !== count) {
    refuse(`${key} must be ${shape}, numbers from 0 to ${ARG_LIMITS.coordinate}.`);
  }
  const list: readonly unknown[] = value;
  return list.map((each) => finite(each, key, 0, ARG_LIMITS.coordinate));
}

function pair(row: Readonly<Record<string, unknown>>, key: string): Pair {
  const [x = 0, y = 0] = numbers(row, key, 2);
  return [x, y];
}

function quad(row: Readonly<Record<string, unknown>>, key: string): Quad {
  const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = numbers(row, key, 4);
  if (!(x1 > x0) || !(y1 > y0)) {
    refuse(`${key} must have x1 greater than x0 and y1 greater than y0.`);
  }
  return [x0, y0, x1, y1];
}

function tabId(row: Readonly<Record<string, unknown>>): number {
  if (!has(row, 'tabId')) {
    refuse('tabId is required: the number tabs_context_mcp gives a tab.');
  }
  return integer(row, 'tabId', 1, ARG_LIMITS.id);
}

/** Exactly one of `tabId` and `windowId`. */
function target(row: Readonly<Record<string, unknown>>): TargetArg {
  const tab = has(row, 'tabId');
  const window = has(row, 'windowId');
  if (tab === window) {
    refuse('Give exactly one of tabId and windowId.');
  }
  return tab
    ? { kind: 'tab', n: integer(row, 'tabId', 1, ARG_LIMITS.id) }
    : { kind: 'window', n: integer(row, 'windowId', 1, ARG_LIMITS.id) };
}

/** Exactly one of `coordinate` and `ref`. */
function place(row: Readonly<Record<string, unknown>>, action: string): PlaceArg {
  const coordinate = has(row, 'coordinate');
  const reference = has(row, 'ref');
  if (coordinate === reference) {
    refuse(`${action} needs exactly one of coordinate and ref.`);
  }
  return coordinate ? { coordinate: pair(row, 'coordinate') } : { ref: ref(row, 'ref') };
}

function modifiers(row: Readonly<Record<string, unknown>>): readonly PointerModifier[] {
  if (!has(row, 'modifiers')) {
    return [];
  }
  const written = text(row, 'modifiers', 1, ARG_LIMITS.modifiers);
  const read = modifiersOf(written);
  if (read === null) {
    refuse('modifiers must be modifier names joined by +: ctrl, shift, alt, cmd (or meta).');
  }
  return read;
}

function needs(row: Readonly<Record<string, unknown>>, key: string, action: string): void {
  if (!has(row, key)) {
    refuse(`The ${action} action needs ${key}.`);
  }
}

function computer(row: Readonly<Record<string, unknown>>): ToolArgs {
  if (!has(row, 'action')) {
    refuse(`computer needs an action: one of ${COMPUTER_ACTIONS.join(', ')}.`);
  }
  const action = oneOf(row, 'action', COMPUTER_ACTIONS);
  const at = target(row);
  const detail = optionalOneOf<Detail>(row, 'detail', ['standard', 'high'], 'standard');
  const done = (step: ComputerAction): ToolArgs => ({ tool: 'computer', target: at, do: step });
  switch (action) {
    case 'left_click':
    case 'right_click':
    case 'double_click':
    case 'triple_click':
    case 'hover':
      return done({ action, at: place(row, action), modifiers: modifiers(row) });
    case 'type':
    case 'key':
      needs(row, 'text', action);
      return done({ action, text: text(row, 'text', 1, ARG_LIMITS.text) });
    case 'scroll': {
      const where = place(row, action);
      needs(row, 'scroll_direction', action);
      return done({
        action,
        at: where,
        direction: oneOf<Direction>(row, 'scroll_direction', ['up', 'down', 'left', 'right']),
        amount: optionalInteger(row, 'scroll_amount', 1, 10, 3),
        modifiers: modifiers(row),
      });
    }
    case 'scroll_to':
      needs(row, 'ref', action);
      return done({ action, ref: ref(row, 'ref') });
    case 'left_click_drag':
      needs(row, 'start_coordinate', action);
      needs(row, 'coordinate', action);
      return done({
        action,
        from: pair(row, 'start_coordinate'),
        to: pair(row, 'coordinate'),
        modifiers: modifiers(row),
      });
    case 'screenshot':
      return done({ action, detail });
    case 'zoom':
      needs(row, 'region', action);
      return done({ action, region: quad(row, 'region'), detail });
    case 'wait':
      needs(row, 'duration', action);
      return done({ action, duration: finite(row['duration'], 'duration', 0, 30) });
  }
}

function logTool(tool: LogTool, row: Readonly<Record<string, unknown>>): ToolArgs {
  return {
    tool,
    tabId: tabId(row),
    pattern: optionalText(row, 'pattern', 1, ARG_LIMITS.pattern),
    limit: optionalInteger(row, 'limit', 1, 500, 100),
    clear: bool(row, 'clear', false),
  };
}

function read(tool: ToolName, row: Readonly<Record<string, unknown>>): ToolArgs {
  switch (tool) {
    case 'tabs_context_mcp':
      return { tool, createIfEmpty: bool(row, 'createIfEmpty', false) };
    case 'tabs_create_mcp':
      return { tool, url: optionalText(row, 'url', 1, ARG_LIMITS.url) };
    case 'tabs_close_mcp':
      return { tool, tabId: tabId(row) };
    case 'navigate': {
      const tab = tabId(row);
      needs(row, 'url', tool);
      return { tool, tabId: tab, url: text(row, 'url', 1, ARG_LIMITS.url) };
    }
    case 'computer':
      return computer(row);
    case 'read_page':
      return {
        tool,
        target: target(row),
        filter: optionalOneOf(row, 'filter', ['all', 'interactive'], 'all'),
        depth: optionalInteger(row, 'depth', 1, 100, 30),
        maxChars: optionalInteger(row, 'max_chars', 1_000, 50_000, 20_000),
        refId: has(row, 'ref_id') ? ref(row, 'ref_id') : null,
      };
    case 'get_page_text':
      return {
        tool,
        tabId: tabId(row),
        maxChars: optionalInteger(row, 'max_chars', 1_000, 60_000, 20_000),
      };
    case 'form_input': {
      const at = target(row);
      needs(row, 'ref', tool);
      const reference = ref(row, 'ref');
      needs(row, 'value', tool);
      const value = row['value'];
      if (typeof value === 'string') {
        if (value.length > ARG_LIMITS.text) {
          refuse(`value must be a text of at most ${ARG_LIMITS.text} characters.`);
        }
      } else if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
          refuse('value must be a finite number.');
        }
      } else if (typeof value !== 'boolean') {
        refuse('value must be a text, a number, or true or false.');
      }
      return { tool, target: at, ref: reference, value };
    }
    case 'javascript_tool':
      if (has(row, 'action')) {
        oneOf(row, 'action', ['javascript_exec']);
      }
      needs(row, 'text', tool);
      return { tool, tabId: tabId(row), text: text(row, 'text', 1, ARG_LIMITS.code) };
    case 'read_console_messages':
    case 'read_network_requests':
      return logTool(tool, row);
    case 'resize_window':
      needs(row, 'width', tool);
      needs(row, 'height', tool);
      return {
        tool,
        target: target(row),
        width: integer(row, 'width', 480, 3_840),
        height: integer(row, 'height', 360, 2_160),
      };
    case 'oriel_windows':
      return { tool };
    case 'oriel_run_command': {
      needs(row, 'windowId', tool);
      const windowId = integer(row, 'windowId', 1, ARG_LIMITS.id);
      needs(row, 'command', tool);
      const command = text(row, 'command', 1, ARG_LIMITS.command);
      if (!COMMAND.test(command)) {
        refuse('command must be the id of a command of Oriel, such as tab.new.');
      }
      return { tool, windowId, command };
    }
    case 'oriel_context_menu': {
      const at = target(row);
      if (has(row, 'coordinate') && has(row, 'ref')) {
        refuse('Give at most one of coordinate and ref.');
      }
      // Oriel opens a menu or picks from the one it listed last, never both in one call.
      if (has(row, 'choose') && (has(row, 'coordinate') || has(row, 'ref'))) {
        refuse(
          'choose picks an item of the menu listed last: give it alone, without coordinate or ref.',
        );
      }
      const where: PlaceArg | null = has(row, 'coordinate')
        ? { coordinate: pair(row, 'coordinate') }
        : has(row, 'ref')
          ? { ref: ref(row, 'ref') }
          : null;
      return {
        tool,
        target: at,
        at: where,
        choose: has(row, 'choose') ? integer(row, 'choose', 0, 50) : null,
      };
    }
    case 'oriel_dialog':
      return { tool, tabId: tabId(row) };
  }
}

/** The arguments of `tool` read and checked, with their defaults filled in; or what is wrong. Never throws. */
export function readToolArgs(tool: ToolName, args: unknown): ArgsRead {
  try {
    return { ok: true, args: read(tool, rowOf(tool, args)) };
  } catch (error) {
    if (isRefusal(error)) {
      return { ok: false, message: error.refusal };
    }
    return { ok: false, message: `The arguments of ${tool} could not be read.` };
  }
}
