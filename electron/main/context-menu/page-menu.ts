import type { BaseWindow, ContextMenuParams, WebContents } from 'electron';
import type { Settings } from '@oriel/contract';
import type { Store } from '../store';

export interface PageMenuDeps {
  /** The window the page is in: the menu opens over it. */
  readonly base: BaseWindow;
  /** Where the page's top left corner is in the window. `params.x` and `params.y` count from there. */
  readonly origin: { readonly x: number; readonly y: number };
  readonly settings: Store<Settings>;
  /** The page is in a private window. */
  readonly private: boolean;
  /** Opens an address in a new tab next to the page's own. */
  readonly openTab: (url: string, options: { readonly background: boolean }) => void;
  readonly openWindow: (url: string, options: { readonly private: boolean }) => void;
}

/**
 * The menu for a right-click (or the menu key) in a web page: a native menu built from what was clicked.
 * Not built yet: nothing opens.
 */
export function showPageMenu(
  _contents: WebContents,
  _params: ContextMenuParams,
  _deps: PageMenuDeps,
): void {
  // Nothing yet.
}
