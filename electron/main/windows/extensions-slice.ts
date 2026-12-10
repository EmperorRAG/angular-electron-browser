/**
 * What a window shows of extensions (the `extensions` slice), and whether that window may change them: never
 * from a private one, nor from one an extension controls. Pure: the window and its requests both read it.
 */
import type { ExtensionItem, ExtensionsState } from '@oriel/contract';

/** The window the slice is for. */
export interface ExtensionsWindow {
  /** A private window: extensions never see it, and none is changed from it. */
  readonly private: boolean;
  /** An extension controls this window's own interface now (`ControlState.window !== null`). */
  readonly controlled: boolean;
}

/**
 * The items as the service has them, in every window, a private one too (its page lists them, read-only), and
 * why this window may change none of them: `private` wins over `controlled`.
 */
export function extensionsOf(
  items: readonly ExtensionItem[],
  window: ExtensionsWindow,
): ExtensionsState {
  return {
    items,
    locked: window.private ? 'private' : window.controlled ? 'controlled' : null,
  };
}
