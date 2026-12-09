/** One browser tab as the shell's state holds it. The tab strip renders these; it never owns them. */
export interface OriTabData {
  readonly id: string;
  readonly title: string;
  readonly url: string;
  /** Favicon URL. Missing or broken favicons fall back to a globe. */
  readonly favicon?: string | null;
  readonly loading?: boolean;
  /** The page is playing audio. */
  readonly audible?: boolean;
  readonly muted?: boolean;
  readonly pinned?: boolean;
  /** The renderer for this tab crashed. */
  readonly crashed?: boolean;
}

/** Emitted when the user moves a tab by drag, keyboard (Control+Shift+PageUp/PageDown) or context menu. */
export interface OriTabMove {
  readonly id: string;
  readonly toIndex: number;
}

export type OriSuggestionKind = 'search' | 'history' | 'bookmark' | 'url' | 'tab';

/** A page to go to, or a search. */
export interface OriPageSuggestion {
  readonly id: string;
  readonly kind: Exclude<OriSuggestionKind, 'tab'>;
  readonly title: string;
  /** Where choosing the suggestion navigates. For `search`, the search results URL. */
  readonly url: string;
}

/** A tab that is open already. Choosing it switches to that tab and loads nothing. */
export interface OriTabSuggestion {
  readonly id: string;
  readonly kind: 'tab';
  readonly title: string;
  /** The tab's address, shown under its title. */
  readonly url: string;
  readonly tabId: string;
}

export type OriSuggestion = OriPageSuggestion | OriTabSuggestion;

/**
 * Why the find bar's counts are not the answer yet, or `false` once they are:
 * - `query`: the page is being searched for words that have just changed;
 * - `page`: the tab went to another page, which is searched once it has loaded.
 */
export type OriFindSearching = false | 'query' | 'page';

/** Connection state shown at the start of the omnibox. Never conveyed by colour alone. */
export type OriSecurityState = 'secure' | 'insecure' | 'local' | 'internal';

export interface OriBookmark {
  readonly id: string;
  readonly title: string;
  readonly url?: string;
  readonly favicon?: string | null;
  /** Present on folders. Folders open a menu; they never navigate. */
  readonly children?: readonly OriBookmark[];
}

export type OriDownloadState = 'in-progress' | 'paused' | 'complete' | 'failed' | 'cancelled';

export interface OriDownload {
  readonly id: string;
  readonly fileName: string;
  readonly url: string;
  readonly state: OriDownloadState;
  readonly receivedBytes: number;
  /** 0 or negative when the server did not send a length. */
  readonly totalBytes: number;
  /** Human-readable reason, shown when `state` is `failed`. */
  readonly error?: string;
}

/** What a notice (`OriNotice`, in Material's snack bar) says, and the words of its one action, if it has one. */
export interface OriNoticeData {
  /** One short sentence, with no full stop. */
  readonly message: string;
  /** A verb for the one thing to do about it: “Undo”, “Show in folder”. */
  readonly action?: string;
}

export type OriPermissionKind =
  | 'camera'
  | 'microphone'
  | 'location'
  | 'notifications'
  | 'clipboard'
  /** The language model that runs on this computer (the Prompt API's `LanguageModel`). */
  | 'language-model';

export interface OriPermissionDecision {
  readonly permission: OriPermissionKind;
  readonly allow: boolean;
  readonly remember: boolean;
}

/** Appearance preference; `system` follows `prefers-color-scheme`. */
export type OriColorScheme = 'light' | 'dark' | 'system';

export type OriClearDataRange = 'hour' | 'day' | 'week' | 'month' | 'all';

export interface OriClearDataRequest {
  readonly range: OriClearDataRange;
  readonly history: boolean;
  readonly cookies: boolean;
  readonly cache: boolean;
  readonly downloads: boolean;
}
