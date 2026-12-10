/**
 * The automation service (plan A.7): what an extension that holds `automation` may do in its tabs, and with
 * `interface` in a window's own interface, through the doors the tab controller and the window hand it.
 *
 * Lead commit: the interface, and a stand-in that controls nothing, wired into the services. U7 writes it.
 */
import { type ControlState, NO_CONTROL } from '@oriel/contract';
import type { Answer } from '../../extension-host/ext-protocol';
import type { OfferedMenu, TabDoor, WindowDoor } from './doors';

export { AUTOMATION_LIMITS, type At, type Target } from '../../extension-host/api-automation';

export interface Automation {
  tabOpened(door: TabDoor, opener: string | null): void;
  tabGone(tabId: string): void;
  windowOpened(door: WindowDoor): void;
  windowGone(windowId: string): void;
  /** True: under control, and given the screen back. */
  pageFullscreen(tabId: string): boolean;
  /** True: the input now arriving is automation's. */
  agentInput(tabId: string): boolean;
  /** An extension holds the tab, or controls the window that shows it. */
  controlled(tabId: string): boolean;
  takesMenu(tabId: string): boolean;
  offerMenu(tabId: string, menu: OfferedMenu): void;
  call(extensionId: string, op: string, args: unknown, signal: AbortSignal): Promise<Answer>;
  stop(extensionId?: string): void;
  allowAgain(extensionId: string): void;
  handOver(tabId: string, extensionId: string): void;
  takeBack(tabId: string): void;
  ended(extensionId: string): void;
  control(windowId: string): ControlState;
  subscribe(listener: (windowId: string) => void): () => void;
  close(): void;
}

/** What the stand-in is made from; U7 gives the real service its deps. */
export type AutomationDeps = Readonly<Record<string, never>>;

/** Lead commit: controls nothing, and answers every call `unknown`. */
export function createAutomation(deps: AutomationDeps = {}): Automation {
  void deps;
  return {
    tabOpened: () => undefined,
    tabGone: () => undefined,
    windowOpened: () => undefined,
    windowGone: () => undefined,
    pageFullscreen: () => false,
    agentInput: () => false,
    controlled: () => false,
    takesMenu: () => false,
    offerMenu: () => undefined,
    call: () => Promise.resolve({ ok: false, error: 'unknown' }),
    stop: () => undefined,
    allowAgain: () => undefined,
    handOver: () => undefined,
    takeBack: () => undefined,
    ended: () => undefined,
    control: () => NO_CONTROL,
    subscribe: () => () => undefined,
    close: () => undefined,
  };
}
