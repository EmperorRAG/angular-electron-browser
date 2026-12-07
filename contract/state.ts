/**
 * State the main process owns and pushes to the window UI, one snapshot per slice.
 * Plain data only: everything here crosses IPC by structured clone.
 */
import type { OriSecurityState, OriTabData } from '../projects/oriel-ui/src/lib/models';
import type { InternalPage } from './internal-pages';

// The design system's data types are part of the contract: both sides import them from here.
export type {
  OriBookmark,
  OriClearDataRange,
  OriClearDataRequest,
  OriColorScheme,
  OriDownload,
  OriDownloadState,
  OriPermissionDecision,
  OriPermissionKind,
  OriSecurityState,
  OriSuggestion,
  OriSuggestionKind,
  OriTabData,
  OriTabMove,
} from '../projects/oriel-ui/src/lib/models';

export type OrielPlatform = 'mac' | 'windows' | 'linux';

/**
 * Where the page area sits inside the window UI: its distance from each edge of the UI's viewport, in CSS pixels.
 * Main multiplies them by the UI view's zoom factor, so the UI needs neither that nor the device pixel ratio.
 */
export interface PageInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/** What the page area of a tab shows. Only `web` is drawn by the tab's native view; the window UI draws the rest. */
export type TabContent =
  | { readonly kind: 'web' }
  | { readonly kind: 'internal'; readonly page: InternalPage; readonly path: string }
  | {
      readonly kind: 'error';
      readonly code: number;
      readonly description: string;
      readonly failedUrl: string;
    }
  | {
      readonly kind: 'certificate';
      readonly error: string;
      readonly host: string;
      readonly failedUrl: string;
    }
  | { readonly kind: 'crashed'; readonly reason: string };

export interface FindState {
  readonly query: string;
  /** 1-based index of the highlighted match; 0 when there is none. */
  readonly activeMatch: number;
  readonly totalMatches: number;
}

/** One tab. `OriTabData` is what the tab strip renders; the rest drives the toolbar and the page area. */
export interface TabState extends OriTabData {
  readonly content: TabContent;
  /** The address of a navigation the browser itself started and that has not committed yet. Pages cannot set it. */
  readonly pendingUrl: string | null;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly security: OriSecurityState;
  /** 100 is the default size. */
  readonly zoomPercent: number;
  readonly find: FindState | null;
}

export interface TabsState {
  /** In strip order. */
  readonly tabs: readonly TabState[];
  readonly activeId: string | null;
  readonly canReopenClosed: boolean;
}

export interface WindowState {
  readonly platform: OrielPlatform;
  readonly private: boolean;
  readonly focused: boolean;
  readonly fullscreen: boolean;
  /** A page is in HTML fullscreen (a video, for example) and covers the whole window. */
  readonly pageFullscreen: boolean;
  /** Width the window controls take at each end of the title bar, in CSS pixels. Both are 0 in fullscreen. */
  readonly titleBar: { readonly start: number; readonly end: number };
}

/** Every slice, by name. A slice is replaced whole; nothing is patched. */
export interface Slices {
  readonly window: WindowState;
  readonly tabs: TabsState;
}

export type SliceName = keyof Slices;

/** Each slice carries a revision that only grows, so a late snapshot can never overwrite a newer one. */
export interface Revisioned<T> {
  readonly rev: number;
  readonly value: T;
}

export type Snapshot = { readonly [K in SliceName]: Revisioned<Slices[K]> };

export type StateEvent = {
  readonly [K in SliceName]: { readonly slice: K; readonly rev: number; readonly value: Slices[K] };
}[SliceName];
