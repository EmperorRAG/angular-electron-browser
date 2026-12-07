/**
 * The IPC surface between the window UI and the main process. The UI asks with `invoke` and main answers; main
 * tells the UI things with events. Nothing else crosses the bridge, and web pages have no bridge at all.
 */
import type { OriTabMove } from '../projects/oriel-ui/src/lib/models';
import type { CommandId } from './commands';
import type { PageInsets, Snapshot, StateEvent } from './state';

export interface TabRef {
  readonly id: string;
}

/** Every request the window UI may make, as `[argument, result]`. */
export interface Invokes {
  /** The full state. Asked once, before the UI's first render. */
  'state:get': [undefined, Snapshot];
  /** The UI has rendered: main may show the window. */
  'ui:ready': [undefined, void];
  'layout:insets': [PageInsets, void];
  /** Raise the UI above the page, or lower it again. Resolves once main has re-stacked the views. */
  'layout:overlay': [{ readonly open: boolean }, void];
  /** Move keyboard focus into the page. */
  'focus:page': [undefined, void];
  /** Opens a tab and returns its id. Without a URL it shows the new tab page. */
  'tab:new': [{ readonly url?: string; readonly background?: boolean } | undefined, string];
  'tab:close': [TabRef, void];
  /** Resolves `false` if the tab no longer exists. */
  'tab:activate': [TabRef, boolean];
  'tab:move': [OriTabMove, void];
  /** `url` is a full address; the UI resolves typed text first and main validates it again. */
  'nav:go': [{ readonly id: string; readonly url: string }, void];
  'nav:back': [TabRef, void];
  'nav:forward': [TabRef, void];
  'nav:reload': [TabRef, void];
  'nav:stop': [TabRef, void];
  /** Runs a command from the table in `commands.ts`, as if its shortcut had been pressed. */
  'command:run': [{ readonly id: CommandId }, void];
}

/** Everything main may tell the window UI. */
export interface Events {
  state: StateEvent;
  /** A command the UI carries out (see `handler: 'ui'` in the command table). */
  command: CommandEvent;
}

export interface CommandEvent {
  readonly id: CommandId;
  /** Where keyboard focus was when the command fired. */
  readonly from: 'page' | 'ui';
}

export type InvokeChannel = keyof Invokes;
export type EventChannel = keyof Events;
export type InvokeArg<K extends InvokeChannel> = Invokes[K][0];
export type InvokeResult<K extends InvokeChannel> = Invokes[K][1];
type InvokeParams<K extends InvokeChannel> =
  undefined extends InvokeArg<K> ? [arg?: InvokeArg<K>] : [arg: InvokeArg<K>];

/** `window.oriel`, as the preload exposes it and as the mock implements it. */
export interface OrielBridge {
  invoke<K extends InvokeChannel>(channel: K, ...args: InvokeParams<K>): Promise<InvokeResult<K>>;
  /** Returns a function that stops listening. */
  on<K extends EventChannel>(channel: K, listener: (payload: Events[K]) => void): () => void;
}

// The preload allows exactly these names. The checks below fail the build if a list and its map ever differ.
export const INVOKE_CHANNELS = [
  'state:get',
  'ui:ready',
  'layout:insets',
  'layout:overlay',
  'focus:page',
  'tab:new',
  'tab:close',
  'tab:activate',
  'tab:move',
  'nav:go',
  'nav:back',
  'nav:forward',
  'nav:reload',
  'nav:stop',
  'command:run',
] as const satisfies readonly InvokeChannel[];

export const EVENT_CHANNELS = ['state', 'command'] as const satisfies readonly EventChannel[];

type Missing<All, Listed> = Exclude<All, Listed>;
export const CHANNEL_LISTS_ARE_COMPLETE: [
  Missing<InvokeChannel, (typeof INVOKE_CHANNELS)[number]>,
  Missing<EventChannel, (typeof EVENT_CHANNELS)[number]>,
] extends [never, never]
  ? true
  : never = true;
