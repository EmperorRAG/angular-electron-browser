/**
 * The doors automation is handed (plan A.7): one for a tab's page, one for a window's own interface, each with a
 * fixed list of protocol methods. Main builds every method's parameters itself; no caller does. `Tab.view` stays
 * private to the tab controller, which hands the automation service a `TabDoor` and nothing more. Pure.
 */
import type { CommandId, TabContent } from '@oriel/contract';
import type { Ask } from '../extensions/types';
import type { Size } from '../windows/layout';
import type { AreaAccount } from '../windows/page-area';

export type { AreaAccount, Size };

export const PAGE_METHODS = [
  'Page.enable',
  'Page.getFrameTree',
  'Page.getLayoutMetrics',
  'Page.setInterceptFileChooserDialog',
  'Accessibility.getFullAXTree',
  'DOM.getContentQuads',
  'DOM.getBoxModel',
  'DOM.scrollIntoViewIfNeeded',
  'DOM.getNodeForLocation',
  'DOM.getFrameOwner',
  'DOM.resolveNode',
  'Runtime.callFunctionOn',
  'Runtime.releaseObject',
  'Runtime.enable',
  'Runtime.evaluate',
  'Log.enable',
  'Network.enable',
  'Input.insertText',
  'Emulation.setFocusEmulationEnabled',
  'Emulation.setDeviceMetricsOverride',
  'Emulation.clearDeviceMetricsOverride',
] as const;
export type PageMethod = (typeof PAGE_METHODS)[number];

/** The window UI's view: no caller's script, no network, no dialogs, no file choosers. */
export const UI_METHODS = [
  'Page.getLayoutMetrics',
  'Accessibility.getFullAXTree',
  'DOM.getContentQuads',
  'DOM.getBoxModel',
  'DOM.scrollIntoViewIfNeeded',
  'DOM.getNodeForLocation',
  'DOM.resolveNode',
  'Runtime.callFunctionOn',
  'Runtime.releaseObject',
  'Runtime.enable',
  'Log.enable',
  'Input.insertText',
  'Emulation.setFocusEmulationEnabled',
] as const satisfies readonly PageMethod[];
export type UiMethod = (typeof UI_METHODS)[number];

export interface ProtocolDoor<M extends PageMethod> {
  /** `busy`: the person's developer tools hold it. */
  attach(): 'attached' | 'busy' | 'gone';
  detach(): void;
  readonly attached: boolean;
  /** Rejects after `ms`, on detach, and for a method outside the door's list. Main builds `params`; no caller does. */
  send(method: M, params: Readonly<Record<string, unknown>>, ms: number): Promise<unknown>;
  onEvent(listener: (method: string, params: unknown) => void): () => void;
  onDetached(listener: (reason: string) => void): () => void;
}

export interface Picture {
  readonly bitmap: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
}

export type Modifier = 'shift' | 'control' | 'alt' | 'meta';
export type Button = 'left' | 'right' | 'middle';

/** Input in the view's own DIP, as `sendInputEvent` takes it. */
export type ViewInput =
  | {
      readonly kind: 'move';
      readonly x: number;
      readonly y: number;
      readonly held: readonly Button[];
      readonly modifiers: readonly Modifier[];
    }
  | {
      readonly kind: 'down' | 'up';
      readonly x: number;
      readonly y: number;
      readonly button: Button;
      readonly clicks: 1 | 2 | 3;
      readonly modifiers: readonly Modifier[];
    }
  | {
      readonly kind: 'wheel';
      readonly x: number;
      readonly y: number;
      readonly dx: number;
      readonly dy: number;
      readonly modifiers: readonly Modifier[];
    }
  | {
      readonly kind: 'keyDown' | 'keyUp' | 'char';
      readonly keyCode: string;
      readonly modifiers: readonly Modifier[];
    }
  /** Never copy, cut or paste. */
  | { readonly kind: 'edit'; readonly command: 'selectAll' | 'undo' | 'redo' };

export interface ViewDoor<M extends PageMethod> {
  readonly protocol: ProtocolDoor<M>;
  size(): Size | null;
  zoom(): number;
  capture(): Promise<Picture | null>;
  /** Marks the input as automation's before it is sent. `false`: the view is gone. */
  input(event: ViewInput): boolean;
  /**
   * The window UI's door alone: keeps the view drawing until the function it answers is called (`ui-wait.ts`). A
   * window UI that has drawn nothing has not said where the page area is, and its tabs have no size until it does.
   */
  readonly keepDrawing?: () => () => void;
}

/** One tab of a window that is not private, handed to the automation service alone by its tab controller. */
export interface TabDoor extends ViewDoor<PageMethod> {
  readonly tabId: string;
  readonly windowId: string;
  /** `Tab.documents`: a reference is good while this holds. */
  document(): number;
  shows(): TabContent['kind'];
  url(): string;
  title(): string;
  onShow(): boolean;
  /** Gives a page not on show the page area's size: its bounds, one visible moment, and with the protocol attached the metrics override (AM-3). */
  fit(): Promise<void>;
  navigate(url: string): void;
  back(): void;
  forward(): void;
  reload(): void;
  activate(): void;
  /** Without the page's leave question: own tabs only. */
  close(): void;
  leaveFullscreen(): void;
  /** One of Oriel's fixed scripts in `AUTOMATION_WORLD`. */
  isolated(code: string): Promise<unknown>;
}

export interface OfferedMenu {
  readonly items: readonly {
    readonly index: number;
    readonly id: string;
    readonly label: string;
    readonly enabled: boolean;
  }[];
  choose(index: number): boolean;
}

/**
 * What became of a command the runner was given, at once: carried out (`ran`); a question put to the person in a
 * box of the system's, after which it runs only on a yes (`asked`); or refused, by its class or because a box is
 * open already (`refused`).
 */
export type CommandOutcome = 'ran' | 'asked' | 'refused';

export interface WindowDoor {
  readonly windowId: string;
  readonly ui: ViewDoor<UiMethod>;
  account(): AreaAccount;
  activeTab(): string | null;
  keyboard(): 'ui' | 'page';
  isModal(): boolean;
  asking(): boolean;
  /** Runs a command through the command runner, which asks for a vouched one: what became of it at once. */
  runCommand(id: CommandId): CommandOutcome;
  contentSize(): Size;
  resize(size: Size): Size;
  ask: Ask;
}
