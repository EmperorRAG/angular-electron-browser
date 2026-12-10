/**
 * The automation part of the API (plan A.7): named operations with checked arguments, never the DevTools
 * protocol itself. A window target always needs `interface` as well, which main checks for each call.
 *
 * Every guard reads a plain object (no prototype but `Object.prototype` or none, data properties alone, no symbol
 * key) and refuses a key it does not name. The folder imports only itself, so the numbers it checks are its own:
 * `AUTOMATION_LIMITS` below, and the few bounds the limits do not hold (`GUARD_LIMITS`).
 */
import type { EventSpec, Operation } from './ext-protocol';

export const AUTOMATION_LIMITS = {
  url: 2_048,
  text: 10_000,
  code: 20_000,
  result: 50_000,
  chords: 50,
  chord: 40,
  treeDepth: 100,
  treeNodes: 50_000,
  treeChars: 50_000,
  pageText: 60_000,
  refs: 10_000,
  logEntries: 500,
  logEntry: 2_000,
  edge: [200, 2_576],
  tokens: [100, 4_784],
  dragSteps: 50,
  coordinate: 16_384,
  callsOpen: 4,
  capturesPerSecond: 2,
  window: { min: { width: 480, height: 360 }, max: { width: 3_840, height: 2_160 } },
  menuMs: 30_000,
  windowIdleMs: 5 * 60_000,
} as const;

/** A tab, or a window's own interface. A window always needs `interface`. */
export type Target = { readonly tab: string } | { readonly window: string };
/** A point in the last picture's frame, or a reference to a node of the accessibility tree (`ref_12`). */
export type At = { readonly x: number; readonly y: number } | { readonly ref: string };
export type PointerButton = 'left' | 'right' | 'middle';
export type PointerModifier = 'shift' | 'control' | 'alt' | 'meta';
export interface Region {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export type TargetsArgs = Readonly<Record<string, never>>;
/** Without `url`: the tab the person's new-tab command opens, which shows no web page. */
export interface OpenArgs {
  readonly url?: string;
  readonly window?: string;
  readonly background?: boolean;
}
export interface TabArgs {
  readonly tab: string;
}
export interface NavigateArgs {
  readonly tab: string;
  readonly url?: string;
  readonly step?: 'back' | 'forward' | 'reload';
}
export interface CaptureArgs {
  readonly target: Target;
  readonly region?: Region;
  readonly fit: { readonly maxEdge: number; readonly maxTokens: number };
  readonly format: 'jpeg' | 'png';
  readonly quality?: number;
}
export interface PointerArgs {
  readonly target: Target;
  readonly action: 'move' | 'click' | 'drag';
  readonly at: At;
  readonly from?: At;
  readonly button?: PointerButton;
  readonly clicks?: 1 | 2 | 3;
  readonly modifiers?: readonly PointerModifier[];
}
export interface KeysArgs {
  readonly target: Target;
  readonly chords: readonly string[];
}
export interface TextArgs {
  readonly target: Target;
  readonly text: string;
}
export interface ScrollArgs {
  readonly target: Target;
  readonly at: At;
  readonly dx: number;
  readonly dy: number;
}
export interface RevealArgs {
  readonly target: Target;
  readonly ref: string;
}
export interface TreeArgs {
  readonly target: Target;
  readonly filter: 'all' | 'interactive';
  readonly depth: number;
  readonly from?: string;
  readonly maxChars: number;
}
export interface PageTextArgs {
  readonly tab: string;
  readonly maxChars: number;
}
export interface SetValueArgs {
  readonly target: Target;
  readonly ref: string;
  readonly value: string | boolean | number;
}
export interface EvaluateArgs {
  readonly tab: string;
  readonly code: string;
  readonly timeoutMs: number;
}
export type LogArgs = ({ readonly target: Target } | { readonly tab: string }) & {
  readonly clear: boolean;
};
/** AM-2: a page's dialogs are reported, never answered. */
export interface DialogArgs {
  readonly tab: string;
}
export interface MenuArgs {
  readonly target: Target;
  readonly at?: At;
  readonly choose?: number;
}
export interface CommandArgs {
  readonly window: string;
  readonly id: string;
}
export interface ResizeArgs {
  readonly window: string;
  readonly width: number;
  readonly height: number;
}
/** `automation.changed`: targets, grants or Stop changed; ask `targets`. */
export type ChangedData = Readonly<Record<string, never>>;

/** Bounds the guards hold that `AUTOMATION_LIMITS` does not name. */
export const GUARD_LIMITS = {
  /** A tab's or a window's id. */
  id: /^[A-Za-z0-9_-]{1,64}$/,
  /** A reference to a node of the outline. */
  ref: /^ref_[1-9]\d{0,5}$/,
  /** A command's id; main then holds it to `COMMAND_IDS`. */
  command: /^[a-z][A-Za-z0-9]{0,23}\.[A-Za-z0-9]{1,24}$/,
  quality: [1, 100],
  modifiers: 4,
  treeChars: [1_000, 50_000],
  pageTextChars: [1_000, 60_000],
  timeoutMs: [1, 30_000],
  choose: [0, 50],
} as const;

const MODIFIERS: readonly string[] = ['shift', 'control', 'alt', 'meta'];

/** Cc, every character of it. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/u;
/** Cc but a line break and a tab. */
const CONTROL_BUT_LINES = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/u;

type Fields = Readonly<Record<string, unknown>>;

/**
 * The own data properties of a plain object whose keys are all among `required` and `optional`, with every one
 * of `required`; else null. An array, a class's instance, a symbol key, a getter: null.
 */
function fields(
  value: unknown,
  required: readonly string[],
  optional: readonly string[] = [],
): Fields | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const prototype: unknown = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    return null;
  }
  const read: Record<string, unknown> = {};
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string' || (!required.includes(key) && !optional.includes(key))) {
      return null;
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !('value' in descriptor)) {
      return null;
    }
    read[key] = descriptor.value;
  }
  return required.every((key) => Object.hasOwn(read, key)) ? read : null;
}

function isText(value: unknown, min: number, max: number, lines = false): value is string {
  return (
    typeof value === 'string' &&
    value.length >= min &&
    value.length <= max &&
    !(lines ? CONTROL_BUT_LINES : CONTROL).test(value)
  );
}

function isNumberIn(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function isIntegerIn(value: unknown, min: number, max: number): value is number {
  return Number.isInteger(value) && isNumberIn(value, min, max);
}

function isId(value: unknown): value is string {
  return typeof value === 'string' && GUARD_LIMITS.id.test(value);
}

function isRef(value: unknown): value is string {
  return typeof value === 'string' && GUARD_LIMITS.ref.test(value);
}

function isUrl(value: unknown): value is string {
  return isText(value, 1, AUTOMATION_LIMITS.url);
}

function absentOr(read: Fields, key: string, guard: (value: unknown) => boolean): boolean {
  return !Object.hasOwn(read, key) || guard(read[key]);
}

/** `{ tab }` or `{ window }`, exactly one key. */
export function isTarget(value: unknown): value is Target {
  const tab = fields(value, ['tab']);
  if (tab) {
    return isId(tab['tab']);
  }
  const window = fields(value, ['window']);
  return window !== null && isId(window['window']);
}

/** A point from 0 to `coordinate` either way, or a reference. */
export function isAt(value: unknown): value is At {
  const point = fields(value, ['x', 'y']);
  if (point) {
    const max = AUTOMATION_LIMITS.coordinate;
    return isNumberIn(point['x'], 0, max) && isNumberIn(point['y'], 0, max);
  }
  const ref = fields(value, ['ref']);
  return ref !== null && isRef(ref['ref']);
}

function isRegion(value: unknown): value is Region {
  const read = fields(value, ['x', 'y', 'width', 'height']);
  const max = AUTOMATION_LIMITS.coordinate;
  return (
    read !== null &&
    isNumberIn(read['x'], 0, max) &&
    isNumberIn(read['y'], 0, max) &&
    isNumberIn(read['width'], 1, max) &&
    isNumberIn(read['height'], 1, max)
  );
}

function isFit(value: unknown): boolean {
  const read = fields(value, ['maxEdge', 'maxTokens']);
  const [minEdge, maxEdge] = AUTOMATION_LIMITS.edge;
  const [minTokens, maxTokens] = AUTOMATION_LIMITS.tokens;
  return (
    read !== null &&
    isIntegerIn(read['maxEdge'], minEdge, maxEdge) &&
    isIntegerIn(read['maxTokens'], minTokens, maxTokens)
  );
}

function isModifiers(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length <= GUARD_LIMITS.modifiers &&
    value.every((modifier) => typeof modifier === 'string' && MODIFIERS.includes(modifier)) &&
    new Set(value).size === value.length
  );
}

const oneOf =
  (...allowed: readonly unknown[]) =>
  (value: unknown): boolean =>
    allowed.includes(value);

const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';

export function isTargetsArgs(value: unknown): value is TargetsArgs {
  return fields(value, []) !== null;
}

/** A `url`, when there is one, of 1 to 2,048 characters; without one, a new tab of the person's own kind. */
export function isOpenArgs(value: unknown): value is OpenArgs {
  const read = fields(value, [], ['url', 'window', 'background']);
  return (
    read !== null &&
    absentOr(read, 'url', isUrl) &&
    absentOr(read, 'window', isId) &&
    absentOr(read, 'background', isBoolean)
  );
}

export function isTabArgs(value: unknown): value is TabArgs {
  const read = fields(value, ['tab']);
  return read !== null && isId(read['tab']);
}

/** Exactly one of `url` and `step`. */
export function isNavigateArgs(value: unknown): value is NavigateArgs {
  const read = fields(value, ['tab'], ['url', 'step']);
  if (read === null || !isId(read['tab'])) {
    return false;
  }
  const url = Object.hasOwn(read, 'url');
  const step = Object.hasOwn(read, 'step');
  return (
    url !== step &&
    absentOr(read, 'url', isUrl) &&
    absentOr(read, 'step', oneOf('back', 'forward', 'reload'))
  );
}

export function isCaptureArgs(value: unknown): value is CaptureArgs {
  const read = fields(value, ['target', 'fit', 'format'], ['region', 'quality']);
  const [minQuality, maxQuality] = GUARD_LIMITS.quality;
  return (
    read !== null &&
    isTarget(read['target']) &&
    isFit(read['fit']) &&
    oneOf('jpeg', 'png')(read['format']) &&
    absentOr(read, 'region', isRegion) &&
    absentOr(read, 'quality', (quality) => isIntegerIn(quality, minQuality, maxQuality))
  );
}

/** `from` exactly when `action` is `drag`. */
export function isPointerArgs(value: unknown): value is PointerArgs {
  const read = fields(value, ['target', 'action', 'at'], ['from', 'button', 'clicks', 'modifiers']);
  return (
    read !== null &&
    isTarget(read['target']) &&
    oneOf('move', 'click', 'drag')(read['action']) &&
    isAt(read['at']) &&
    (read['action'] === 'drag') === Object.hasOwn(read, 'from') &&
    absentOr(read, 'from', isAt) &&
    absentOr(read, 'button', oneOf('left', 'right', 'middle')) &&
    absentOr(read, 'clicks', oneOf(1, 2, 3)) &&
    absentOr(read, 'modifiers', isModifiers)
  );
}

export function isKeysArgs(value: unknown): value is KeysArgs {
  const read = fields(value, ['target', 'chords']);
  const chords = read?.['chords'];
  return (
    read !== null &&
    isTarget(read['target']) &&
    Array.isArray(chords) &&
    chords.length >= 1 &&
    chords.length <= AUTOMATION_LIMITS.chords &&
    chords.every((chord) => isText(chord, 1, AUTOMATION_LIMITS.chord))
  );
}

export function isTextArgs(value: unknown): value is TextArgs {
  const read = fields(value, ['target', 'text']);
  return (
    read !== null &&
    isTarget(read['target']) &&
    isText(read['text'], 1, AUTOMATION_LIMITS.text, true)
  );
}

export function isScrollArgs(value: unknown): value is ScrollArgs {
  const read = fields(value, ['target', 'at', 'dx', 'dy']);
  const max = AUTOMATION_LIMITS.coordinate;
  return (
    read !== null &&
    isTarget(read['target']) &&
    isAt(read['at']) &&
    isNumberIn(read['dx'], -max, max) &&
    isNumberIn(read['dy'], -max, max)
  );
}

export function isRevealArgs(value: unknown): value is RevealArgs {
  const read = fields(value, ['target', 'ref']);
  return read !== null && isTarget(read['target']) && isRef(read['ref']);
}

export function isTreeArgs(value: unknown): value is TreeArgs {
  const read = fields(value, ['target', 'filter', 'depth', 'maxChars'], ['from']);
  const [minChars, maxChars] = GUARD_LIMITS.treeChars;
  return (
    read !== null &&
    isTarget(read['target']) &&
    oneOf('all', 'interactive')(read['filter']) &&
    isIntegerIn(read['depth'], 1, AUTOMATION_LIMITS.treeDepth) &&
    isIntegerIn(read['maxChars'], minChars, maxChars) &&
    absentOr(read, 'from', isRef)
  );
}

export function isPageTextArgs(value: unknown): value is PageTextArgs {
  const read = fields(value, ['tab', 'maxChars']);
  const [minChars, maxChars] = GUARD_LIMITS.pageTextChars;
  return read !== null && isId(read['tab']) && isIntegerIn(read['maxChars'], minChars, maxChars);
}

export function isSetValueArgs(value: unknown): value is SetValueArgs {
  const read = fields(value, ['target', 'ref', 'value']);
  const given = read?.['value'];
  return (
    read !== null &&
    isTarget(read['target']) &&
    isRef(read['ref']) &&
    (isText(given, 0, AUTOMATION_LIMITS.text) ||
      isBoolean(given) ||
      (typeof given === 'number' && Number.isFinite(given)))
  );
}

export function isEvaluateArgs(value: unknown): value is EvaluateArgs {
  const read = fields(value, ['tab', 'code', 'timeoutMs']);
  const [minMs, maxMs] = GUARD_LIMITS.timeoutMs;
  return (
    read !== null &&
    isId(read['tab']) &&
    isText(read['code'], 1, AUTOMATION_LIMITS.code, true) &&
    isIntegerIn(read['timeoutMs'], minMs, maxMs)
  );
}

/** `console` takes `{ target, clear }` and `requests` `{ tab, clear }`; one guard reads both, and main tells them apart. */
export function isLogArgs(value: unknown): value is LogArgs {
  const target = fields(value, ['target', 'clear']);
  if (target) {
    return isTarget(target['target']) && isBoolean(target['clear']);
  }
  const tab = fields(value, ['tab', 'clear']);
  return tab !== null && isId(tab['tab']) && isBoolean(tab['clear']);
}

export function isDialogArgs(value: unknown): value is DialogArgs {
  return isTabArgs(value);
}

/** `at`, `choose` or neither; never both. */
export function isMenuArgs(value: unknown): value is MenuArgs {
  const read = fields(value, ['target'], ['at', 'choose']);
  const [minChoose, maxChoose] = GUARD_LIMITS.choose;
  return (
    read !== null &&
    isTarget(read['target']) &&
    !(Object.hasOwn(read, 'at') && Object.hasOwn(read, 'choose')) &&
    absentOr(read, 'at', isAt) &&
    absentOr(read, 'choose', (choose) => isIntegerIn(choose, minChoose, maxChoose))
  );
}

export function isCommandArgs(value: unknown): value is CommandArgs {
  const read = fields(value, ['window', 'id']);
  const id = read?.['id'];
  return (
    read !== null && isId(read['window']) && typeof id === 'string' && GUARD_LIMITS.command.test(id)
  );
}

export function isResizeArgs(value: unknown): value is ResizeArgs {
  const read = fields(value, ['window', 'width', 'height']);
  const { min, max } = AUTOMATION_LIMITS.window;
  return (
    read !== null &&
    isId(read['window']) &&
    isIntegerIn(read['width'], min.width, max.width) &&
    isIntegerIn(read['height'], min.height, max.height)
  );
}

export function isChangedData(value: unknown): value is ChangedData {
  return fields(value, []) !== null;
}

export const AUTOMATION = {
  targets: { permission: 'automation', args: isTargetsArgs, ms: 1_000 },
  open: { permission: 'automation', args: isOpenArgs, ms: 30_000 },
  close: { permission: 'automation', args: isTabArgs, ms: 5_000 },
  release: { permission: 'automation', args: isTabArgs, ms: 5_000 },
  navigate: { permission: 'automation', args: isNavigateArgs, ms: 35_000 },
  capture: { permission: 'automation', args: isCaptureArgs, ms: 10_000 },
  pointer: { permission: 'automation', args: isPointerArgs, ms: 10_000 },
  keys: { permission: 'automation', args: isKeysArgs, ms: 10_000 },
  text: { permission: 'automation', args: isTextArgs, ms: 10_000 },
  scroll: { permission: 'automation', args: isScrollArgs, ms: 5_000 },
  reveal: { permission: 'automation', args: isRevealArgs, ms: 5_000 },
  tree: { permission: 'automation', args: isTreeArgs, ms: 15_000 },
  pageText: { permission: 'automation', args: isPageTextArgs, ms: 10_000 },
  setValue: { permission: 'automation', args: isSetValueArgs, ms: 5_000 },
  evaluate: { permission: 'automation', args: isEvaluateArgs, ms: 30_000 },
  console: { permission: 'automation', args: isLogArgs, ms: 1_000 },
  requests: { permission: 'automation', args: isLogArgs, ms: 1_000 },
  dialog: { permission: 'automation', args: isDialogArgs, ms: 5_000 },
  menu: { permission: 'automation', args: isMenuArgs, ms: 5_000 },
  command: { permission: 'interface', args: isCommandArgs, ms: 5_000 },
  // `automation` for a window that shows a tab of the extension's; the service asks `interface` of any other.
  resize: { permission: 'automation', args: isResizeArgs, ms: 5_000 },
} as const satisfies Readonly<Record<string, Operation<unknown>>>;

export const AUTOMATION_EVENTS = {
  'automation.changed': { permission: 'automation', data: isChangedData },
} as const satisfies Readonly<Record<string, EventSpec<unknown>>>;
