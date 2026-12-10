/**
 * What the rest of the main process may ask of each service. Windows and tabs depend on these interfaces, never
 * on a service's file, so a service can change how it stores things without anything else noticing.
 */
import type { Session, WebContents } from 'electron';
import type {
  AiAddResult,
  AiState,
  BookmarkChange,
  BookmarkMove,
  BookmarksState,
  DownloadsState,
  HistoryIndexEntry,
  HistoryPage,
  HistoryQuery,
  LicenceList,
  NewBookmark,
  NewBookmarkFolder,
  NoticeEvent,
  OriPermissionKind,
  PermissionChange,
  PermissionSetting,
  Prompt,
  PromptKind,
  PromptsState,
  Settings,
  SitePermissionsState,
} from '@oriel/contract';
import type { AddAsk } from './ai/ai';
import type { Automation } from './automation/automation';
import type { Endpoint } from './endpoint/endpoint';
import type { ExtensionsService } from './extensions/types';
import type { Favicons } from './favicons/favicons';
import type { Store } from './store';
import type { Pictures } from './translation/pictures/types';
import type { Translation } from './translation/types';

export type { AddAsk };

/** One JSON document kept in the profile folder. */
export interface JsonFile {
  /** What was saved last, parsed, or `undefined` when there is nothing usable. Whoever reads it checks its shape. */
  read(): unknown;
  /** Saves `value` soon. Several calls in a row cost one write, and the last value wins. */
  write(value: unknown): void;
}

/** Where the browser keeps what must outlive a run. Private windows are given none of it. */
export interface Storage {
  /** The document called `name` (`settings`, `bookmarks`, `permissions`…). The same name gives the same document. */
  file(name: string): JsonFile;
  /** The folder for what is not a JSON document, such as the history database. `null`: nothing is kept on disk. */
  readonly folder: string | null;
  /** Writes whatever is still waiting. Resolves once it is on disk. */
  flush(): Promise<void>;
  /**
   * Deletes the document called `name` and every file of it (its backup, its temporary and its damaged copy). A
   * later `file(name).read()` answers undefined.
   */
  remove(name: string): Promise<void>;
}

export interface SettingsStore extends Store<Settings> {
  /** Saves the given fields and returns the settings as saved. Throws when a value has a problem. */
  set(patch: Partial<Settings>): Settings;
  reset(): Settings;
}

/** Every change returns whether it could be made; none throws for an unknown id. */
export interface BookmarksStore extends Store<BookmarksState> {
  /** Returns the new bookmark's id, or `null` when its folder does not exist. */
  add(bookmark: NewBookmark): string | null;
  addFolder(folder: NewBookmarkFolder): string | null;
  update(change: BookmarkChange): boolean;
  move(move: BookmarkMove): boolean;
  remove(id: string): boolean;
  /**
   * Puts back the item with this id that `remove` took, and nothing else. `false` when it is not kept any
   * more: only the last few removals are.
   */
  undoRemove(id: string): boolean;
}

export interface Visit {
  readonly url: string;
  readonly title: string;
  /** The person typed the address or chose it in the address bar. */
  readonly typed: boolean;
  /** Milliseconds since the epoch. */
  readonly at: number;
}

export interface HistoryStore {
  record(visit: Visit): void;
  /** A page's title arrived after its visit was recorded. */
  retitle(url: string, title: string): void;
  query(query: HistoryQuery): Promise<HistoryPage>;
  remove(ids: readonly string[]): Promise<void>;
  index(): Promise<readonly HistoryIndexEntry[]>;
  /** The origins (`https://example.com`) of every page visited at or after `since`. */
  sites(since: number): Promise<readonly string[]>;
  /** Deletes every visit at or after `since` (milliseconds since the epoch). `0` deletes them all. */
  clear(since: number): Promise<void>;
  /** Calls `listener` after anything changed what `query` or `index` would return. */
  subscribe(listener: () => void): () => void;
  close(): void;
}

/**
 * Asks the person whether a downloaded file of a kind that can run programs is to be opened, and resolves
 * `true` only for a yes. The window that was asked to open the file puts the question, in a dialog of the
 * system's own.
 */
export type ConfirmOpen = (fileName: string) => Promise<boolean>;

export interface Downloads extends Store<DownloadsState> {
  /** Starts following a session's downloads. */
  watch(session: Session): void;
  pause(id: string): void;
  resume(id: string): void;
  cancel(id: string): void;
  retry(id: string): void;
  /**
   * Opens the file with the system's app for it. A file of a kind that can run programs, or change how the
   * computer is set up, is opened only after `confirm` has said yes.
   */
  open(id: string, confirm: ConfirmOpen): void;
  /** Shows the file in the system's file manager. */
  show(id: string): void;
  /** Takes one download off the list; the file stays. A running download is cancelled first. */
  remove(id: string): void;
  /** Takes every finished download off the list. */
  clear(): void;
  /** Takes downloads started at or after `since` off the list ("Clear browsing data"). */
  forget(since: number): void;
}

/** What the person answered to each kind of prompt. */
export interface PromptAnswers {
  readonly permission: { readonly allow: boolean; readonly remember: boolean };
  readonly signIn: { readonly username: string; readonly password: string };
  readonly external: { readonly allow: boolean };
}

type PromptOf<K extends PromptKind> = Extract<Prompt, { readonly kind: K }>;
/** A prompt before the queue has given it an id. */
export type NewPrompt<K extends PromptKind> = Omit<PromptOf<K>, 'id'>;

export interface PromptQueue extends Store<PromptsState> {
  /** Shows a prompt. Resolves with the answer, or `null` when it was cancelled or its tab went away. */
  ask<K extends PromptKind>(prompt: NewPrompt<K>): Promise<PromptAnswers[K] | null>;
  /** `false` when there is no such prompt of that kind. */
  answer<K extends PromptKind>(id: string, kind: K, answer: PromptAnswers[K]): boolean;
  cancel(id: string): void;
  /** The tab closed or went to another page: whatever it was asking is over. */
  cancelForTab(tabId: string): void;
  /**
   * The queue as one window may use it: it answers and cancels only the questions of the tabs that are `its`.
   * A question of another window's tab is left as it is, and `answer` says `false`.
   */
  within(its: (tabId: string) => boolean): PromptAnswerer;
}

/** The part of the queue that settles questions. */
export type PromptAnswerer = Pick<PromptQueue, 'answer' | 'cancel'>;

/** The tab a page belongs to, for services that are handed a `WebContents` by Electron. */
export interface TabOwner {
  readonly tabId: string;
  /** The address the tab shows, not the frame that asked. */
  readonly url: string;
  /** The address the whole tab is on its way to, from when it sets out until it arrives or gives up. */
  readonly goingTo?: string | null;
}

export interface Permissions extends Store<SitePermissionsState> {
  /** Installs the permission handlers on a session. `owner` says which tab a request came from. */
  watch(session: Session, owner: (contents: WebContents) => TabOwner | undefined): void;
  /**
   * Asks the person whether a site may use something Chromium itself asks no permission for: the language model.
   * `origin` is the site as answers are kept under it, and whoever asks has made sure the tab shows it. The
   * answer is kept when the person asks for that. `null`: the question went away unanswered and nothing was
   * kept, or the site is one that may hold no permission.
   */
  request(
    tabId: string,
    origin: string,
    permission: OriPermissionKind,
  ): Promise<PermissionSetting | null>;
  set(change: PermissionChange): void;
  /** Forgets one site's remembered answers, or every site's. */
  clear(origin?: string): void;
}

/**
 * The language models on this computer: what the settings page shows of them, and what the person may ask of
 * one, by its id in the `ai` slice. An id that names none of them does nothing.
 */
export interface Ai extends Store<AiState> {
  /** Fetches the model's file, or goes on with a download that stopped. Nothing else starts a download. */
  download(id: string): void;
  /**
   * Stops the model's download, or takes it out of the line it waits in. What has arrived stays on the disk.
   * Of a file the person added it stops the copy: nothing of that stays, and the model leaves the list.
   */
  cancel(id: string): void;
  /**
   * Deletes the model's file, or what has arrived of it. When the model was the person's choice, the setting
   * `aiModel` goes back to Oriel's pick. A file the person added leaves the list with Oriel's copy of it; the
   * file it was added from is never touched.
   */
  remove(id: string): void;
  /**
   * Adds a model file of the person's own. `ask` puts the two questions, in dialogs of the system's own on
   * the window that asked: which file, and, once Oriel has looked into it, whether to add it. On a yes the
   * model is listed at once, while its file is copied into Oriel's folder and checked. The file's path stays
   * in the main process. Rejects while `AiState.canAdd` says that no file can be added.
   */
  addFile(ask: AddAsk): Promise<AiAddResult>;
  /** Starts the model again after it stopped working. */
  restart(id: string): void;
  /**
   * Starts the process that runs the model, whatever the setting says, and resolves with what its engine
   * computes on (`metal`, `cpu`), or with `null` when the engine does not start. For the packaging check.
   */
  probe(): Promise<string | null>;
  /**
   * Has that process put the offered model in memory now, whatever the setting says, and resolves with whether
   * it is there. For the packaging check: no page can bring it about.
   */
  warm(): Promise<boolean>;
  /** The pages of this profile may reach the model from now on, each by what its person allows the page's site. */
  attach(profile: Pick<Profile, 'session' | 'permissions'>): void;
  /** The profile is over: its pages reach no model any more, and what was answered once in it is forgotten. */
  detach(session: Session): void;
  /**
   * The browser is quitting: stops the download and keeps what has arrived of it, and ends the process that
   * runs the model.
   */
  close(): void;
}

/** What Oriel is made of and ships with, and the licence each part comes under: what the licences page shows. */
export interface Licences {
  /** The parts by group, without their texts. An Oriel whose list cannot be read has an empty one. */
  list(): LicenceList;
  /** The licence text of one part, by the id the list gives the part. `null`: the list has no such part. */
  text(id: string): string | null;
  /**
   * The address of this Oriel's own copy of Chromium's credits, for a tab to load. `null`: it has none. The
   * address stays in the main process: the window UI asks for the credits and is told whether a tab has them.
   */
  creditsUrl(): string | null;
}

/** A page wants to open an address that belongs to another app: `mailto:`, `tel:`, an app's own scheme. */
export interface ExternalRequest {
  readonly tabId: string;
  /** Who is asking, as an origin (`https://example.com`). Empty when the person typed the address. */
  readonly origin: string;
  readonly url: string;
}

/**
 * One set of browsing data. The normal profile keeps everything on disk; a private profile lives in memory and
 * is gone when its last window closes.
 */
export interface Profile {
  readonly private: boolean;
  readonly session: Session;
  readonly history: HistoryStore;
  readonly downloads: Downloads;
  readonly permissions: Permissions;
  /** The icons of the sites this profile has shown. A private profile keeps them in memory. */
  readonly favicons: Favicons;
  /**
   * The certificate problems the person chose to pass, each for one host, one certificate and one fault (see
   * `tabs/certificate-rules`). Forgotten when the browser quits.
   */
  readonly certificateExceptions: Set<string>;
}

/** Everything shared by every window. */
export interface Services {
  readonly settings: SettingsStore;
  readonly bookmarks: BookmarksStore;
  readonly prompts: PromptQueue;
  /** One model for the whole browser: every window shows the same, a private one too. */
  readonly ai: Ai;
  /** Page translation: one for the whole browser, whose tabs are told apart by their ids. */
  readonly translation: Translation;
  /**
   * The text in pictures, read and translated: one for the whole browser, beside page translation, whose tabs
   * it reaches through that service (`Translation.pageOf`).
   */
  readonly pictures: Pictures;
  /** The normal profile's site icons. Bookmarks show them in every window, a private one too. */
  readonly favicons: Favicons;
  readonly licences: Licences;
  /** The extensions, built in and loaded, and their hosts: one for the whole browser. */
  readonly extensions: ExtensionsService;
  /** What extensions control of tabs and windows: one for the whole browser. */
  readonly automation: Automation;
  /** Where programs on this computer reach the extensions that hold `endpoint`. Closed at quit, before `close`. */
  readonly endpoint: Pick<Endpoint, 'close'>;
  readonly storage: Storage;
  /** The window UI's own session. */
  readonly uiSession: Session;
  /** The private profile is made when its first window opens. */
  profile(isPrivate: boolean): Profile;
  /**
   * The last private window closed: everything of the private profile is thrown away, and what it was still
   * downloading is stopped, since no window is left to show it.
   */
  endPrivateBrowsing(): void;
  /** The browser is quitting: lets go of every file a profile holds open. Nothing is recorded after this. */
  close(): void;
  /** Says something in a snack bar of the window that has focus. */
  /**
   * Tells the person something, in the window they used last. News of one profile (`isPrivate` given) goes
   * to that profile's windows only: a private window's download is not named in a normal window, nor the
   * other way round.
   */
  notify(notice: NoticeEvent, isPrivate?: boolean): void;
  /** Asks the person, then hands the address to the system. Never opens anything unasked. */
  openExternal(request: ExternalRequest): void;
}
