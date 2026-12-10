/**
 * The automation part of the API (plan A.7): named operations with checked arguments, never the DevTools
 * protocol itself. A window target always needs `interface` as well, which main checks for each call.
 *
 * Lead commit: every type and limit is the interface's; every guard is a stand-in that answers false until U7
 * writes it.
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
export interface OpenArgs {
  readonly url: string;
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
export interface DialogArgs {
  readonly tab: string;
  readonly answer?: { readonly accept: boolean; readonly text?: string };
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

/** A guard that lets nothing through: the lead commit's stand-in for each of U7's. */
function none<T>(value: unknown): value is T {
  void value;
  return false;
}

export const isTargetsArgs = none<TargetsArgs>;
export const isOpenArgs = none<OpenArgs>;
export const isTabArgs = none<TabArgs>;
export const isNavigateArgs = none<NavigateArgs>;
export const isCaptureArgs = none<CaptureArgs>;
export const isPointerArgs = none<PointerArgs>;
export const isKeysArgs = none<KeysArgs>;
export const isTextArgs = none<TextArgs>;
export const isScrollArgs = none<ScrollArgs>;
export const isRevealArgs = none<RevealArgs>;
export const isTreeArgs = none<TreeArgs>;
export const isPageTextArgs = none<PageTextArgs>;
export const isSetValueArgs = none<SetValueArgs>;
export const isEvaluateArgs = none<EvaluateArgs>;
export const isLogArgs = none<LogArgs>;
export const isDialogArgs = none<DialogArgs>;
export const isMenuArgs = none<MenuArgs>;
export const isCommandArgs = none<CommandArgs>;
export const isResizeArgs = none<ResizeArgs>;
export const isChangedData = none<ChangedData>;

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
