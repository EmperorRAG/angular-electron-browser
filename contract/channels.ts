/**
 * The IPC surface between the window UI and the main process. The UI asks with `invoke` and main answers; main
 * tells the UI things with events. Nothing else crosses the bridge, and web pages have no bridge at all.
 */
import type {
  OriClearDataRequest,
  OriPermissionKind,
  OriTabMove,
} from '../projects/oriel-ui/src/lib/models';
import type { CommandId } from './commands';
import type { ExtensionAnswer, ExtensionLoadResult, ExtensionSwitch } from './extensions';
import type { HistoryIndexEntry, HistoryPage, HistoryQuery } from './history';
import type { LicenceList } from './licences';
import type { Settings } from './settings';
import type { AiAddResult, PageInsets, PermissionSetting, Snapshot, StateEvent } from './state';

export interface TabRef {
  readonly id: string;
}

/** A bookmark, a download or a prompt, by its id. */
export interface ItemRef {
  readonly id: string;
}

export interface NewTabRequest {
  /** Without one the tab shows the new tab page. */
  readonly url?: string;
  /** Open it without switching to it. */
  readonly background?: boolean;
  /** The tab it was opened from: the new tab goes right after it. */
  readonly afterId?: string;
}

export interface OverlayRequest {
  /** Something of the window UI must show over the page area. */
  readonly open: boolean;
  /**
   * What is open has the keyboard, as a menu or a dialog does: shortcuts wait until it closes. Without it they go
   * on working, as they do while the address bar shows its suggestions.
   */
  readonly modal?: boolean;
}

export interface OverlayAnswer {
  /**
   * With the `snapshot` backdrop (see `WindowState.backdrop`): the address of a still of the page for the UI to
   * paint behind what it is opening. `null` with the `transparent` backdrop and when lowering.
   */
  readonly backdrop: string | null;
}

export interface NewBookmark {
  readonly title: string;
  readonly url: string;
  /** The folder to add it to. Without one it goes on the bookmarks bar itself. */
  readonly parentId?: string;
  /** Its place among its siblings. Without one it goes last. */
  readonly index?: number;
}

export interface NewBookmarkFolder {
  readonly title: string;
  readonly parentId?: string;
  readonly index?: number;
}

export interface BookmarkChange {
  readonly id: string;
  readonly title?: string;
  /** Folders have no address: sending one for a folder is refused. */
  readonly url?: string;
}

export interface BookmarkMove {
  readonly id: string;
  /** `null`: the bookmarks bar itself. A folder cannot move into itself or its own contents. */
  readonly parentId: string | null;
  /** Its place among its new siblings, counted without the item itself. */
  readonly index: number;
}

export interface PermissionAnswer {
  /** The prompt's id. */
  readonly id: string;
  readonly allow: boolean;
  /** Keep the answer for this site. Ignored when the prompt is not `rememberable`. */
  readonly remember: boolean;
}

export interface SignInAnswer {
  readonly id: string;
  readonly username: string;
  readonly password: string;
}

export interface PermissionChange {
  readonly origin: string;
  readonly permission: OriPermissionKind;
  /** `ask` forgets the remembered answer. */
  readonly setting: PermissionSetting | 'ask';
}

export interface AppInfo {
  readonly name: string;
  readonly version: string;
  readonly chromium: string;
  readonly electron: string;
}

/** Every request the window UI may make, as `[argument, result]`. */
export interface Invokes {
  /** The full state. Asked once, before the UI's first render. */
  'state:get': [undefined, Snapshot];
  /** The UI has rendered: main may show the window. */
  'ui:ready': [undefined, void];
  'app:info': [undefined, AppInfo];

  'layout:insets': [PageInsets, void];
  /** Raise the UI above the page, or lower it again. Resolves once main has re-stacked the views. */
  'layout:overlay': [OverlayRequest, OverlayAnswer];
  /**
   * The UI has drawn itself for this change of its view's size (`WindowState.viewChange`): as the notice of a
   * page that has the whole screen, or as the window's own parts again. Main brings the view into sight only
   * when it has heard this: a view goes on showing its old picture until it has drawn a new one.
   */
  'layout:drawn': [{ readonly change: number }, void];
  /** Move keyboard focus into the page. */
  'focus:page': [undefined, void];

  /** Opens a tab and returns its id. */
  'tab:new': [NewTabRequest | undefined, string];
  'tab:close': [TabRef, void];
  /** Resolves `false` if the tab no longer exists. */
  'tab:activate': [TabRef, boolean];
  'tab:move': [OriTabMove, void];
  'tab:pin': [{ readonly id: string; readonly pinned: boolean }, void];
  'tab:mute': [{ readonly id: string; readonly muted: boolean }, void];
  /** Resolves the new tab's id, or `null` if the tab no longer exists. */
  'tab:duplicate': [TabRef, string | null];
  /** Reopens the tab closed last. Resolves `false` when there is none. */
  'tab:reopen': [undefined, boolean];

  /** `url` is a full address; the UI resolves typed text first and main validates it again. */
  /**
   * Loads an address in a tab. `typed`: the person entered it in the address bar, or chose it from what the
   * address bar offered. The history counts such a visit for more than one that followed a link, a bookmark
   * or a tile, so nothing but the address bar says it.
   */
  'nav:go': [{ readonly id: string; readonly url: string; readonly typed?: boolean }, void];
  'nav:back': [TabRef, void];
  'nav:forward': [TabRef, void];
  'nav:reload': [TabRef, void];
  'nav:stop': [TabRef, void];
  /**
   * Loads the page behind a certificate warning anyway, for this run of the browser only. `failedUrl` is the
   * address the warning was about when the person chose: main does nothing if the tab's warning is about
   * another by then, or may not be passed.
   */
  'nav:proceed': [{ readonly id: string; readonly failedUrl: string }, void];

  /** Opens the find bar for a tab (`TabState.find` becomes non-null). */
  'find:open': [TabRef, void];
  /** Searches the page. An empty query clears the highlights and keeps the bar open. */
  'find:query': [{ readonly id: string; readonly query: string }, void];
  /** Moves to the next or the previous match. */
  'find:step': [{ readonly id: string; readonly forward: boolean }, void];
  'find:close': [TabRef, void];

  /** Opens the newest window a tab's page was stopped from opening. */
  'popup:open': [TabRef, void];

  /**
   * Translates a tab's page from this language into English (`TabState.translation`). The language's files
   * must be here, or be fetched first when this window may fetch them (`LanguagesState.canChange`): main
   * fetches them then, and how that goes is in the `languages` slice. A page can start none of this.
   */
  'translation:translate': [{ readonly id: string; readonly from: string }, void];
  /** Puts back every text of a translated page, exactly as it was. */
  'translation:show-original': [TabRef, void];
  /**
   * Reads the text in a tab's pictures in this language and shows it in English over each picture
   * (`TabState.pictures`). The picture reader's files and the language's must be here, or be fetched first
   * when this window may fetch them (`LanguagesState.canChange`). `translation:show-original` takes the
   * pictures' text away too. A page can start none of this.
   */
  'pictures:translate': [{ readonly id: string; readonly from: string }, void];

  /** Each resolves the new item's id. */
  'bookmarks:add': [NewBookmark, string];
  'bookmarks:add-folder': [NewBookmarkFolder, string];
  /**
   * A change, a move and a removal each reject when they could not be made: the item is not there (it was
   * removed in another window, say), or the folder it should go to is not.
   */
  'bookmarks:update': [BookmarkChange, void];
  'bookmarks:move': [BookmarkMove, void];
  /** Removes a bookmark, or a folder with everything in it. */
  'bookmarks:remove': [ItemRef, void];
  /**
   * Puts back the bookmark or folder with this id that `bookmarks:remove` took: where it was, or on the bar
   * when its folder has gone. Resolves `false` when it is not kept any more (only the last few removals are)
   * or has been put back already. It never puts back anything but what it was asked for.
   */
  'bookmarks:undo-remove': [ItemRef, boolean];

  'downloads:pause': [ItemRef, void];
  'downloads:resume': [ItemRef, void];
  'downloads:cancel': [ItemRef, void];
  /** Starts a failed or cancelled download again. */
  'downloads:retry': [ItemRef, void];
  /**
   * Opens the file with the system's app for it. Before a file of a kind that can run programs, the main
   * process asks the person in a dialog of the system's own, and the UI asks nothing: the answer here comes at
   * once and says nothing about what the person chose.
   */
  'downloads:open': [ItemRef, void];
  'downloads:show': [ItemRef, void];
  /** Takes one download off the list. The file stays. */
  'downloads:remove': [ItemRef, void];
  /** Takes every finished download off the list. The files stay. */
  'downloads:clear': [undefined, void];

  'prompt:permission': [PermissionAnswer, void];
  'prompt:sign-in': [SignInAnswer, void];
  /** Answers an `external` prompt: open the other app or not. */
  'prompt:external': [{ readonly id: string; readonly allow: boolean }, void];
  /** Closes a `signIn` or `external` prompt without an answer; a `permission` prompt is refused for now. */
  'prompt:cancel': [ItemRef, void];

  'permissions:set': [PermissionChange, void];
  /** Forgets every remembered answer of one site, or of every site when no origin is given. */
  'permissions:clear': [{ readonly origin?: string } | undefined, void];
  /** Deletes one site's cookies and stored data. */
  'site:clear-data': [{ readonly origin: string }, void];

  /** Saves the given fields. Resolves the settings as saved; rejects when a value has a problem. */
  'settings:set': [Partial<Settings>, Settings];
  'settings:reset': [undefined, Settings];

  'history:query': [HistoryQuery, HistoryPage];
  'history:remove': [{ readonly ids: readonly string[] }, void];
  /** The addresses visited most and most recently, best first: what suggestions and the new tab page draw on. */
  'history:index': [undefined, readonly HistoryIndexEntry[]];

  'data:clear': [OriClearDataRequest, void];

  /**
   * Fetches the file of one of this computer's models (`AiState.models`), or goes on with a download that
   * stopped. Resolves once main has taken the request up: how far the download is and how it ends is in the
   * `ai` slice. Nothing but this request ever starts a download; a page cannot.
   */
  'ai:download': [ItemRef, void];
  /**
   * Stops the model's download, or takes it out of the line it waits in. What has arrived stays on the disk
   * for `ai:download` to go on from. For a file the person added it stops the copy, and the model is gone
   * from the list.
   */
  'ai:cancel': [ItemRef, void];
  /**
   * Deletes the model's file, or what has arrived of it. The UI asks the person first. A model the person
   * added leaves the list with its file: Oriel's copy is deleted, never the file it was copied from. When
   * the model was the chosen one, the setting `aiModel` goes back to Oriel's pick.
   */
  'ai:remove': [ItemRef, void];
  /** Starts the model again after it stopped working (`AiStatus` `stopped`). */
  'ai:restart': [ItemRef, void];
  /**
   * Adds a model from a file of the person's own. Main shows the system's dialog for a file, reads how the
   * file begins, and asks the person in a dialog of its own, naming the file and what it found. Then it starts
   * a copy into Oriel's folder and resolves: the model is in `AiState.models` from then on, and the copy is
   * what gets checked and used. Neither the file's path nor a word the file says of itself reaches the UI.
   * Only while `AiState.canAdd`.
   */
  'ai:add-file': [undefined, AiAddResult];

  /**
   * Fetches the files for translating from this language (`LanguagesState.pairs`), or goes on with a download
   * that stopped. How it goes is in the `languages` slice. Only while `LanguagesState.canChange`.
   */
  'languages:download': [{ readonly from: string }, void];
  /** Stops the language's download. */
  'languages:cancel': [{ readonly from: string }, void];
  /** Deletes the language's files, or what has arrived of them. */
  'languages:remove': [{ readonly from: string }, void];
  /** "Always translate" this language: its pages are translated without being asked, once its files are here. */
  'languages:always': [{ readonly from: string; readonly always: boolean }, void];
  /**
   * Fetches the files of the picture reader for this language (`LanguagesState.readers`), or goes on with a
   * download that stopped. How it goes is in the `languages` slice. Only while `LanguagesState.canChange`.
   */
  'readers:download': [{ readonly from: string }, void];
  /** Stops the picture reader's download. */
  'readers:cancel': [{ readonly from: string }, void];
  /** Deletes the picture reader's files, or what has arrived of them. */
  'readers:remove': [{ readonly from: string }, void];

  /** Everything Oriel is made of and ships with, by group, without the licences' texts. */
  'licences:list': [undefined, LicenceList];
  /** The licence text of one part of that list, as plain text. `null`: the list has no such part. */
  'licences:text': [ItemRef, string | null];
  /**
   * Opens Chromium's own credits in a new tab of this window: one long document that the browser loads itself,
   * so the UI is handed no address and no text. `false`: this Oriel has none to open.
   */
  'licences:credits': [undefined, boolean];

  /** Runs a command from the table in `commands.ts`, as if its shortcut had been pressed. */
  'command:run': [{ readonly id: CommandId }, void];

  /**
   * Turns an extension on or off. Before it is turned on main asks the person, in a box of the system's, with
   * what it may do in words: `cancelled` when they said no. Turning one off asks nothing.
   */
  'extensions:enable': [{ readonly id: string; readonly on: boolean }, ExtensionAnswer];
  /** Turns one of an extension's switches on (main asks first) or off. */
  'extensions:switch': [
    { readonly id: string; readonly name: ExtensionSwitch; readonly on: boolean },
    ExtensionAnswer,
  ];
  /** Forgets every site the person allowed or refused for the extension. */
  'extensions:forget-sites': [{ readonly id: string }, void];
  /** Starts an extension again that is `stopped` or `broken`. */
  'extensions:restart': [{ readonly id: string }, void];
  /** Runs a command the extension's manifest declares: its action's button was pressed. */
  'extensions:command': [{ readonly id: string; readonly command: string }, void];
  /**
   * "Load from folder…": main shows the system's folder dialog, checks what it picked, asks the person in a box of
   * the system's, and keeps a copy of its own. The folder's path stays in main.
   */
  'extensions:load': [undefined, ExtensionLoadResult];
  /** Removes an extension loaded from a folder, with its copy and the data it kept, after main's question. */
  'extensions:remove': [{ readonly id: string }, void];

  /** Stops one extension's control, or every extension's: their operations end and they are refused until allowed again. */
  'control:stop': [{ readonly extensionId?: string } | undefined, void];
  /** Takes a tab the person handed to an extension back. */
  'control:take-back': [{ readonly tabId: string }, void];
  /** Hands a tab of this window to an extension ("Let Claude use this tab"). */
  'control:hand-over': [{ readonly tabId: string; readonly extensionId: string }, void];
  /** Lets a stopped extension control tabs and windows again. */
  'control:allow-again': [{ readonly extensionId: string }, void];
}

/** Everything main may tell the window UI. */
export interface Events {
  state: StateEvent;
  /** A command the UI carries out (see `handler: 'ui'` in the command table). */
  command: CommandEvent;
  /** Something to tell the person in a snack bar: a download finished, a pop-up was blocked. */
  notice: NoticeEvent;
  /** What the UI fetched with a request may be out of date: ask again if it is on screen. */
  invalidate: InvalidateEvent;
  /** Something the person did in a page, where the window UI cannot see it for itself. */
  page: PageEvent;
}

export interface CommandEvent {
  readonly id: CommandId;
  /** Where keyboard focus was when the command fired. */
  readonly from: 'page' | 'ui';
}

export interface NoticeEvent {
  /** One sentence, in the voice of the UI. */
  readonly message: string;
  /** One thing to do about it. Choosing it runs the command. */
  readonly action?: { readonly label: string; readonly command: CommandId };
  /**
   * The list whose own rows tell the same news. A window that has that list on show lets the rows speak, and
   * does not show the notice as well.
   */
  readonly alsoIn?: 'downloads';
}

export interface InvalidateEvent {
  readonly topic: 'history';
}

export interface PageEvent {
  /**
   * `tabbed`: the person moved keyboard focus on inside the page with Tab. Sent only while the page has a
   * question open, which then gets out of the way of what they tab to.
   *
   * `left`: the page that had the keyboard was put away, and the window UI draws what the tab shows in its
   * place (the load failed, the page crashed, the tab went to one of Oriel's own pages, or such a tab became
   * the active one). The window UI has been given the keyboard, and puts it in what it draws there.
   *
   * `entered`: the page's view has taken the keyboard: the person clicked in the page, or the browser put the
   * keyboard there. The window UI lets go of the focus it had. Its document would go on naming the control
   * that had focus last, and when the keyboard came back that control would pass for where the person had been.
   */
  readonly kind: 'tabbed' | 'left' | 'entered';
  readonly tabId: string;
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
  'app:info',
  'layout:insets',
  'layout:overlay',
  'layout:drawn',
  'focus:page',
  'tab:new',
  'tab:close',
  'tab:activate',
  'tab:move',
  'tab:pin',
  'tab:mute',
  'tab:duplicate',
  'tab:reopen',
  'nav:go',
  'nav:back',
  'nav:forward',
  'nav:reload',
  'nav:stop',
  'nav:proceed',
  'find:open',
  'find:query',
  'find:step',
  'find:close',
  'popup:open',
  'translation:translate',
  'translation:show-original',
  'pictures:translate',
  'bookmarks:add',
  'bookmarks:add-folder',
  'bookmarks:update',
  'bookmarks:move',
  'bookmarks:remove',
  'bookmarks:undo-remove',
  'downloads:pause',
  'downloads:resume',
  'downloads:cancel',
  'downloads:retry',
  'downloads:open',
  'downloads:show',
  'downloads:remove',
  'downloads:clear',
  'prompt:permission',
  'prompt:sign-in',
  'prompt:external',
  'prompt:cancel',
  'permissions:set',
  'permissions:clear',
  'site:clear-data',
  'settings:set',
  'settings:reset',
  'history:query',
  'history:remove',
  'history:index',
  'data:clear',
  'ai:download',
  'ai:cancel',
  'ai:remove',
  'ai:restart',
  'ai:add-file',
  'languages:download',
  'languages:cancel',
  'languages:remove',
  'languages:always',
  'readers:download',
  'readers:cancel',
  'readers:remove',
  'licences:list',
  'licences:text',
  'licences:credits',
  'command:run',
  'extensions:enable',
  'extensions:switch',
  'extensions:forget-sites',
  'extensions:restart',
  'extensions:command',
  'extensions:load',
  'extensions:remove',
  'control:stop',
  'control:take-back',
  'control:hand-over',
  'control:allow-again',
] as const satisfies readonly InvokeChannel[];

export const EVENT_CHANNELS = [
  'state',
  'command',
  'notice',
  'invalidate',
  'page',
] as const satisfies readonly EventChannel[];

type Missing<All, Listed> = Exclude<All, Listed>;
export const CHANNEL_LISTS_ARE_COMPLETE: [
  Missing<InvokeChannel, (typeof INVOKE_CHANNELS)[number]>,
  Missing<EventChannel, (typeof EVENT_CHANNELS)[number]>,
] extends [never, never]
  ? true
  : never = true;
