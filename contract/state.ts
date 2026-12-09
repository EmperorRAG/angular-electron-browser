/**
 * State the main process owns and pushes to the window UI, one snapshot per slice.
 * Plain data only: everything here crosses IPC by structured clone.
 */
import type {
  OriBookmark,
  OriDownload,
  OriFindSearching,
  OriPermissionKind,
  OriSecurityState,
  OriTabData,
} from '../projects/oriel-ui/src/lib/models';
import type { InternalPage } from './internal-pages';
import type { Settings } from './settings';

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
      /** The problem's name as Chromium writes it, such as `ERR_CERT_DATE_INVALID`. */
      readonly error: string;
      readonly host: string;
      readonly failedUrl: string;
      /**
       * The person may choose to go on to the site. `false` for a problem that nobody may pass, such as a
       * certificate that was revoked.
       */
      readonly passable: boolean;
    }
  | { readonly kind: 'crashed'; readonly reason: string };

/** Present while the find bar is open for a tab. */
export interface FindState {
  readonly query: string;
  /** 1-based index of the highlighted match; 0 when there is none. */
  readonly activeMatch: number;
  readonly totalMatches: number;
  /**
   * Why the two counts are not known yet, and are 0, or `false` once they are the answer for `query`:
   * - `query`: the page is being searched for words that have just changed;
   * - `page`: the tab went to another page, which is searched once it has loaded.
   * "No matches" is true only once this is `false`.
   */
  readonly searching: OriFindSearching;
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
  /** Windows this page tried to open without being asked to. `popup:open` opens the newest one. */
  readonly blockedPopups: number;
}

export interface TabsState {
  /** In strip order. */
  readonly tabs: readonly TabState[];
  readonly activeId: string | null;
  readonly canReopenClosed: boolean;
}

export interface FullscreenNotice {
  /**
   * Whose page has the screen, as an origin: the tab's own site (`https://example.com`), `file://` for a file on
   * the computer, `null` for a page that has none (`about:blank`).
   */
  readonly origin: string | null;
}

export interface WindowState {
  readonly platform: OrielPlatform;
  readonly private: boolean;
  readonly focused: boolean;
  readonly fullscreen: boolean;
  /** A page is in HTML fullscreen (a video, for example) and covers the whole window. */
  readonly pageFullscreen: boolean;
  /**
   * The person is being told that a page has the whole screen, and how to get it back: the notice is up from
   * the moment the page takes the screen until the person's next key or pointer press. `null`: no notice.
   *
   * While it is up, the window UI's view is no larger than the notice and lies above the page, and the UI draws
   * the notice and nothing else.
   */
  readonly fullscreenNotice: FullscreenNotice | null;
  /**
   * Counts the changes of the window UI's view between the window's size and the notice's. Main makes each
   * change behind a page that covers the view, and brings the view into sight again when the UI has answered
   * the count: it has drawn itself for it (`layout:drawn`).
   */
  readonly viewChange: number;
  /** Width the window controls take at each end of the title bar, in CSS pixels. Both are 0 in fullscreen. */
  readonly titleBar: { readonly start: number; readonly end: number };
  /**
   * How the window UI draws over a page. `transparent`: the page shows through the raised UI. `snapshot`: the
   * page view is hidden while the UI is raised and the UI paints the still that `layout:overlay` returns.
   */
  readonly backdrop: 'transparent' | 'snapshot';
}

export interface BookmarksState {
  /** The bookmarks bar, folders included, in order. Ids are unique across the whole tree. */
  readonly items: readonly OriBookmark[];
}

export interface DownloadState extends OriDownload {
  /** When it started, in milliseconds since the epoch. */
  readonly startedAt: number;
  /** Bytes per second right now; 0 when nothing is arriving. */
  readonly bytesPerSecond: number;
}

export interface DownloadsState {
  /** Newest first. Finished downloads stay listed until they are removed. */
  readonly items: readonly DownloadState[];
}

/** Something a page asked for that a person must answer. Each belongs to one tab. */
export type Prompt =
  | {
      readonly kind: 'permission';
      readonly id: string;
      readonly tabId: string;
      /** `https://example.com`: who is asking. `file://` for a page opened from a file. */
      readonly origin: string;
      readonly permission: OriPermissionKind;
      /** `false` in a private window and for a page opened from a file: no answer is kept for either. */
      readonly rememberable: boolean;
    }
  | {
      readonly kind: 'signIn';
      readonly id: string;
      readonly tabId: string;
      /** The server asking for a user name and password, as `host:port`. */
      readonly host: string;
      readonly realm: string;
      /** It is a proxy asking, not the site. */
      readonly proxy: boolean;
      /**
       * What is typed would travel to the site without encryption (plain http). Never `true` for a proxy:
       * nothing says how a proxy is reached.
       */
      readonly insecure: boolean;
      /** The server refused the answer it was given: this is the same question again. */
      readonly retry: boolean;
      /** The user name of the answer that was refused, to start again from. Empty the first time. */
      readonly username: string;
    }
  | {
      readonly kind: 'external';
      readonly id: string;
      readonly tabId: string;
      /** The page that wants to open another app. */
      readonly origin: string;
      /** `mailto`, `tel`, an app's own scheme… */
      readonly scheme: string;
      readonly url: string;
    };

export type PromptKind = Prompt['kind'];

export interface PromptsState {
  /** Oldest first. The UI shows the first one that belongs to the active tab. */
  readonly prompts: readonly Prompt[];
}

export type PermissionSetting = 'allow' | 'block';

/** What one site has been allowed or refused. A permission that is absent is asked for each time. */
export interface SitePermissions {
  /** `https://example.com`. Never a local file: a page opened from one is asked each time. */
  readonly origin: string;
  readonly grants: { readonly [K in OriPermissionKind]?: PermissionSetting };
}

export interface SitePermissionsState {
  /** Sorted by origin. Sites with no remembered answer are not listed. */
  readonly sites: readonly SitePermissions[];
}

/** A language model that runs on this computer, as the settings page describes it. */
export interface AiModel {
  /** Its id in Oriel's list of models. */
  readonly id: string;
  /** Its name as its publisher writes it: "Gemma 4 E4B". */
  readonly name: string;
  readonly publisher: string;
  /** The licence it is given under, by name: "Apache License 2.0". */
  readonly licence: string;
  /** The size of its file. */
  readonly sizeBytes: number;
  /** The site its file is fetched from, as a host: "huggingface.co". `null`: the file came with Oriel. */
  readonly source: string | null;
}

/**
 * Why a download of the model stopped by itself:
 * - `network`: the connection failed, or the server answered with an error. What arrived is kept.
 * - `space`: the disk has too little room for the file.
 * - `disk`: the file could not be written.
 * - `gone`: the server no longer has the file, or wants an account for it.
 * - `mismatch`: the file that arrived is not the one Oriel's list names. It was deleted.
 */
export type AiDownloadFailure = 'network' | 'space' | 'disk' | 'gone' | 'mismatch';

/** Where the model stands. Pages can use it only while it is `ready`. */
export type AiStatus =
  /** Nothing of its file is on the disk. */
  | { readonly kind: 'absent' }
  | { readonly kind: 'downloading'; readonly receivedBytes: number }
  /** Part of the file is on the disk and nothing is fetching the rest: the download was stopped. */
  | { readonly kind: 'partial'; readonly receivedBytes: number }
  | {
      readonly kind: 'failed';
      readonly reason: AiDownloadFailure;
      /** What is kept of the file, for the next try to go on from. */
      readonly receivedBytes: number;
    }
  /** The whole file is on the disk and is being compared with what Oriel's list says it must be. */
  | { readonly kind: 'checking' }
  | { readonly kind: 'ready' }
  /** The file is as it should be, but the model stopped working too often to be started again unasked. */
  | { readonly kind: 'stopped' }
  /** The part of Oriel that runs the model cannot run on this computer, whatever is on the disk. */
  | { readonly kind: 'unusable' };

/**
 * The language model on this computer: which one, and whether it can be used. Whether sites may ask for it at
 * all is the setting `onDeviceAi`, and which sites may is among the site permissions.
 */
export interface AiState {
  /** The model this computer is offered. `null`: it has too little memory to run one. */
  readonly model: AiModel | null;
  /** `absent` when there is no model. */
  readonly status: AiStatus;
}

/** Every slice, by name. A slice is replaced whole; nothing is patched. */
export interface Slices {
  readonly window: WindowState;
  readonly tabs: TabsState;
  readonly bookmarks: BookmarksState;
  readonly downloads: DownloadsState;
  readonly prompts: PromptsState;
  readonly settings: Settings;
  readonly sitePermissions: SitePermissionsState;
  readonly ai: AiState;
}

export type SliceName = keyof Slices;

/** The order slices are listed in wherever every slice is walked. */
export const SLICE_NAMES = [
  'window',
  'tabs',
  'bookmarks',
  'downloads',
  'prompts',
  'settings',
  'sitePermissions',
  'ai',
] as const satisfies readonly SliceName[];

export const SLICE_NAMES_ARE_COMPLETE: Exclude<
  SliceName,
  (typeof SLICE_NAMES)[number]
> extends never
  ? true
  : never = true;

/** Each slice carries a revision that only grows, so a late snapshot can never overwrite a newer one. */
export interface Revisioned<T> {
  readonly rev: number;
  readonly value: T;
}

export type Snapshot = { readonly [K in SliceName]: Revisioned<Slices[K]> };

export type StateEvent = {
  readonly [K in SliceName]: { readonly slice: K; readonly rev: number; readonly value: Slices[K] };
}[SliceName];
