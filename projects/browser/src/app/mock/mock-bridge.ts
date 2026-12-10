/**
 * The main process, imitated in memory, for everywhere the window UI runs without Electron: `npm run start:ui`,
 * unit tests and the accessibility gate. It answers every channel of the contract and keeps state the way the
 * real main process does (the list and tree arithmetic is shared code), but nothing loads, downloads or is
 * saved: a navigation just changes the tab's address.
 */
import type { Provider } from '@angular/core';
import {
  activeAfterClose,
  AI_MAX_ADDED,
  type AiAddRefusal,
  type AiAddResult,
  type AiModel,
  type AiModelState,
  type AiState,
  type AiStatus,
  CLEAR_DATA_RANGE_MS,
  type CommandId,
  COMMANDS,
  type ControlHolder,
  type ControlState,
  DEFAULT_SETTINGS,
  type DownloadState,
  type EventChannel,
  type Events,
  type ExtensionAnswer,
  type ExtensionItem,
  type ExtensionLoadResult,
  type ExtensionStatus,
  type ExtensionsState,
  HISTORY_INDEX_SIZE,
  type HistoryEntry,
  type HistoryIndexEntry,
  insertBookmark,
  INTERNAL_PAGE_TITLES,
  INVOKE_GUARDS,
  type InternalPage,
  internalUrl,
  type InvokeArg,
  type InvokeChannel,
  type InvokeResult,
  type LanguageFiles,
  type LanguagePair,
  type LanguagesState,
  moveBookmark,
  moveItem,
  NEW_TAB_URL,
  NO_CONTROL,
  NO_PICTURES,
  NO_TRANSLATION,
  type OrielBridge,
  type OriBookmark,
  parseInternalUrl,
  type PictureReader,
  type PicturesPart,
  reachOf,
  removeBookmark,
  type RemovedBookmark,
  restoreBookmark,
  sanitizeSettings,
  securityOf,
  settingsProblems,
  SLICE_NAMES,
  type SliceName,
  type Slices,
  type Snapshot,
  type TabContent,
  type TabPictures,
  type TabState,
  type TabTranslation,
  updateBookmark,
  type WindowState,
} from '@oriel/contract';
import { ORIEL_BRIDGE } from '../bridge/bridge';
import { type MockLoad, mockLoad, mockRemove } from './mock-extension-loading';
import { MOCK_CREDITS_URL, MOCK_LICENCES, mockLicenceText } from './mock-licences';

export interface MockCall {
  readonly channel: InvokeChannel;
  readonly arg: unknown;
}

export interface MockOptions {
  /** The tabs to start with, the first one active. Default: one new tab page. */
  readonly urls?: readonly string[];
  /** Slices to start from instead of the empty defaults. */
  readonly slices?: Partial<Omit<Slices, 'tabs'>>;
  /** Visits to start with, newest first. */
  readonly history?: readonly HistoryEntry[];
}

/**
 * How the person answers the dialogs that `ai:add-file` opens in the main process: the system's dialog for a
 * file, then Oriel's question about what it found. No dialog opens here, so whoever drives the mock says it.
 * - `added`: they picked a model file and said yes. `name` is the file's name, as the main process lists it.
 * - `cancelled`: they closed the dialog, or said no.
 * - `refused`: the main process would not add the file they picked, for `reason`.
 */
export type MockAddFile =
  | { readonly kind: 'added'; readonly name: string; readonly sizeBytes: number }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'refused'; readonly reason: AiAddRefusal };

export interface MockBridge extends OrielBridge {
  /** Every request the UI has made, oldest first. */
  readonly calls: readonly MockCall[];
  /**
   * How every `ai:add-file` from now on goes, while `AiState.canAdd` lets a file be added at all. Until this
   * is said, the person closes the dialog (`cancelled`). For `added` the mock lists the file as the main
   * process does, being copied.
   */
  answerAddFile(answer: MockAddFile): void;
  /**
   * How every `extensions:load` from now on goes: the person picks a folder that main loads (`loaded`), closes
   * the dialog (`cancelled`, as it starts), picks one main refuses (`refused`), or the request fails (`reject`).
   */
  answerLoad(answer: MockLoad): void;
  /**
   * How every `extensions:enable` and `extensions:switch` from now on that the main process would ask the person
   * about is answered, as if they pressed in its box: `done` until this is said otherwise.
   */
  answerGrant(answer: ExtensionAnswer): void;
  /** The state as this stand-in for the main process holds it. */
  slice<K extends SliceName>(name: K): Slices[K];
  /** Replaces a slice and tells the UI, as the main process does when something changes on its side. */
  set<K extends SliceName>(name: K, value: Slices[K]): void;
  /** Changes one tab and tells the UI: `patchTab('mock-1', { loading: true })`. */
  patchTab(id: string, patch: Partial<TabState>): void;
  /** Sends the UI an event, such as a command the main process wants carried out. */
  emit<K extends EventChannel>(channel: K, payload: Events[K]): void;
}

type Handlers = { readonly [K in InvokeChannel]: (arg: InvokeArg<K>) => InvokeResult<K> };
type Listeners = { readonly [K in EventChannel]: Set<(payload: Events[K]) => void> };

interface History {
  readonly entries: readonly string[];
  readonly index: number;
}

const MOCK_WINDOW: WindowState = {
  platform: 'linux',
  private: false,
  focused: true,
  fullscreen: false,
  pageFullscreen: false,
  fullscreenNotice: null,
  viewChange: 0,
  titleBar: { start: 0, end: 0 },
  backdrop: 'transparent',
  control: NO_CONTROL,
};

/** Claude, built into Oriel and off, as the main process lists it on a first run. */
export const MOCK_CLAUDE: ExtensionItem = {
  id: 'claude',
  name: 'Claude',
  version: '1.0.0',
  author: 'Oriel',
  description:
    'Lets Claude Code, Claude Desktop and other MCP clients see and use Oriel. Part of Oriel, not a product of Anthropic.',
  origin: 'built-in',
  permissions: ['automation', 'interface', 'endpoint'],
  enabled: false,
  switches: [
    { name: 'interface', on: false },
    { name: 'every-site', on: false },
  ],
  sites: 0,
  status: { kind: 'off' },
  action: {
    title: 'Claude',
    icon: 'neurology',
    view: { lines: [], buttons: [], badge: null },
  },
};

/** The extensions as a window that may change them first sees them. Claude is off, so it has no toolbar button. */
export const MOCK_EXTENSIONS: ExtensionsState = { items: [MOCK_CLAUDE], locked: null };

/** The model a computer with plenty of memory is offered, as the main process describes it. */
export const MOCK_MODEL: AiModel = {
  id: 'gemma-4-e4b',
  name: 'Gemma 4 E4B',
  publisher: 'Google',
  licence: 'Apache License 2.0',
  sizeBytes: 5_154_941_280,
  origin: 'fetched',
  source: 'huggingface.co',
  note: null,
};

/**
 * The `ai` slice of a computer that is offered one model, which Oriel picks for it, or none at all (`null`).
 * The mock starts from it, and a test or a state that is about one model sets it.
 */
export function mockAi(status: AiStatus, model: AiModel | null = MOCK_MODEL): AiState {
  return model
    ? {
        models: [{ model, status }],
        chosen: null,
        picked: model.id,
        active: model.id,
        canAdd: false,
      }
    : { models: [], chosen: null, picked: null, active: null, canAdd: false };
}

/**
 * The `languages` slice the mock starts with: the two languages Oriel translates into English and the one it reads
 * in pictures, none of them on this computer, in a window that may fetch them.
 */
export const MOCK_LANGUAGES: LanguagesState = {
  pairs: [
    { from: 'de', to: 'en', sizeBytes: 23_917_889, files: { kind: 'absent' }, always: false },
    { from: 'ja', to: 'en', sizeBytes: 45_905_120, files: { kind: 'absent' }, always: false },
  ],
  readers: [{ from: 'ja', sizeBytes: 160_458_632, files: { kind: 'absent' } }],
  canChange: true,
};

/** How many blocks the mock "finds" on a page it translates. */
const BLOCKS = 12;

/** A tab's translation once the mock has translated its page from `from`. */
export const mockTranslated = (from: string): TabTranslation => ({
  ...NO_TRANSLATION,
  phase: 'translated',
  from,
  done: BLOCKS,
  total: BLOCKS,
});

/** What the mock "reads" in a page's pictures, each time it is asked: three pictures, one it cannot read. */
const PICTURES = 3;
const PICTURE_LINES = 7;
const PICTURES_SKIPPED = 1;

/**
 * A tab's pictures once the mock has read them in `from`. `before` is the lines its document showed already: as
 * in the main process, a run's lines are added to those of the runs before it.
 */
export const mockPicturesRead = (from: string, before = 0): TabPictures => ({
  ...NO_PICTURES,
  phase: 'done',
  from,
  done: PICTURES,
  total: PICTURES,
  lines: before + PICTURE_LINES,
  skipped: PICTURES_SKIPPED,
});

/**
 * Whether a tab's pictures may be read now, as in the main process: at rest, read, or failed, but never while a
 * run is under way, and never on a site where reading stopped twice, which stays off for the rest of the run.
 */
const picturesMayStart = ({ phase, problem }: TabPictures): boolean =>
  phase === 'none' || phase === 'done' || (phase === 'failed' && problem !== 'site');

/** Whether a model's file is being fetched, or waits to be. */
const fetches = (
  status: AiStatus,
): status is Extract<AiStatus, { kind: 'downloading' | 'waiting' }> =>
  status.kind === 'downloading' || status.kind === 'waiting';

/** Where a model stands once its download was stopped: with what arrived of its file, or with nothing. */
const kept = (receivedBytes: number): AiStatus =>
  receivedBytes > 0 ? { kind: 'partial', receivedBytes } : { kind: 'absent' };

/** How many matches the mock "finds" for any words. */
const FOUND = 3;

/** The origin every local file shares. The main process keeps no answer for it: such a page is asked each time. */
const FILE_ORIGIN = 'file://';

function titleOf(url: string): string {
  return URL.canParse(url) ? new URL(url).hostname || url : url;
}

function tabAt(id: string, history: History, keep: Partial<TabState> = {}): TabState {
  const url = history.entries[history.index] ?? NEW_TAB_URL;
  const address = parseInternalUrl(url);
  const content: TabContent = address
    ? { kind: 'internal', page: address.page, path: address.path }
    : { kind: 'web' };
  return {
    favicon: null,
    loading: false,
    audible: false,
    muted: false,
    pinned: false,
    crashed: false,
    pendingUrl: null,
    zoomPercent: 100,
    find: null,
    blockedPopups: 0,
    ...keep,
    // Another document: as in the main process, what was offered or translated was the last one's, and so were
    // the pictures that were read.
    translation: NO_TRANSLATION,
    pictures: NO_PICTURES,
    id,
    title: address ? INTERNAL_PAGE_TITLES[address.page] : titleOf(url),
    url,
    content,
    canGoBack: history.index > 0,
    canGoForward: history.index < history.entries.length - 1,
    security: securityOf(url),
  };
}

export function createMockBridge(options: MockOptions = {}): MockBridge {
  const histories = new Map<string, History>();
  const listeners: Listeners = {
    state: new Set(),
    command: new Set(),
    notice: new Set(),
    invalidate: new Set(),
    page: new Set(),
  };
  const revisions = Object.fromEntries(SLICE_NAMES.map((name) => [name, 1])) as Record<
    SliceName,
    number
  >;
  const calls: MockCall[] = [];
  let created = 0;
  let closedUrls: readonly string[] = [];
  /** What was removed, by the id of the removed item: each can be put back once, as in the main process. */
  const removedBookmarks = new Map<string, RemovedBookmark>();
  let visits: readonly HistoryEntry[] = options.history ?? [];

  function makeTab(url: string): TabState {
    const id = `mock-${++created}`;
    const history: History = { entries: [url], index: 0 };
    histories.set(id, history);
    return tabAt(id, history);
  }

  const first = (options.urls ?? [NEW_TAB_URL]).map(makeTab);
  let slices: Slices = {
    window: MOCK_WINDOW,
    bookmarks: { items: [] },
    downloads: { items: [] },
    prompts: { prompts: [] },
    settings: DEFAULT_SETTINGS,
    sitePermissions: { sites: [] },
    ai: mockAi({ kind: 'absent' }),
    languages: MOCK_LANGUAGES,
    // As main publishes it: a private window may change no extension.
    extensions: {
      ...MOCK_EXTENSIONS,
      locked: options.slices?.window?.private ? 'private' : null,
    },
    ...options.slices,
    tabs: { tabs: first, activeId: first[0]?.id ?? null, canReopenClosed: false },
  };

  /**
   * The language each tab's page was offered in, which Show original and a stopped download go back to (main's
   * `offered`, its `resting`). The main process learns it when it reads a new document. Here a tab learns it
   * when it is shown `offered`, whoever set it so, and forgets it with `none`, as a new document starts.
   */
  const offeredIn = new Map<string, string>();

  function noteOffers(): void {
    const open = new Set(slices.tabs.tabs.map((tab) => tab.id));
    for (const id of offeredIn.keys()) {
      if (!open.has(id)) {
        offeredIn.delete(id);
      }
    }
    for (const { id, translation } of slices.tabs.tabs) {
      if (translation.phase === 'offered' && translation.from !== null) {
        offeredIn.set(id, translation.from);
      } else if (translation.phase === 'none') {
        offeredIn.delete(id);
      }
    }
  }

  function set<K extends SliceName>(name: K, value: Slices[K]): void {
    slices = { ...slices, [name]: value };
    if (name === 'tabs') {
      noteOffers();
      notePictures();
    }
    revisions[name] += 1;
    emit('state', { slice: name, rev: revisions[name], value } as Events['state']);
  }

  function emit<K extends EventChannel>(channel: K, payload: Events[K]): void {
    for (const listener of [...listeners[channel]]) {
      listener(payload);
    }
  }

  /**
   * The models whose files were asked for here while another was being fetched, in that order. One that waits
   * no longer (it was stopped, or its file removed) counts for nothing, and joins at the end when asked again.
   */
  let fetchLine: readonly string[] = [];

  function leaveLine(id: string): void {
    fetchLine = fetchLine.filter((each) => each !== id);
  }

  const modelState = (id: string): AiModelState | undefined =>
    slices.ai.models.find((each) => each.model.id === id);

  function setModelStatus(id: string, status: AiStatus): void {
    set('ai', {
      ...slices.ai,
      models: slices.ai.models.map((each) => (each.model.id === id ? { ...each, status } : each)),
    });
  }

  /** How the person answers the dialogs of `ai:add-file` (`answerAddFile`). */
  let addAnswer: MockAddFile = { kind: 'cancelled' };
  /** How the person answers the dialog of `extensions:load` (`answerLoad`). */
  let loadAnswer: MockLoad = { kind: 'cancelled' };
  /** Files the person has added here, for the ids of the next. */
  let ownFiles = 0;

  /** How many of the listed models are files the person added. */
  const ownModels = (): number =>
    slices.ai.models.filter(({ model }) => model.origin === 'added').length;

  /** Lists a file the person added, as the main process does once it has started to copy it. */
  function addOwnFile(name: string, sizeBytes: number): string {
    // As the main process names a copy: `own-` and hex digits.
    const id = `own-${(++ownFiles).toString(16).padStart(8, '0')}`;
    const model: AiModel = {
      id,
      name,
      publisher: '',
      licence: '',
      sizeBytes,
      origin: 'added',
      source: null,
      note: null,
    };
    set('ai', {
      ...slices.ai,
      models: [...slices.ai.models, { model, status: { kind: 'copying', receivedBytes: 0 } }],
      // The list of added files has an end, and no file can be added once it is reached.
      canAdd: ownModels() + 1 < AI_MAX_ADDED,
    });
    return id;
  }

  /**
   * Takes a model out of the list, as the main process does with a file the person added once its copy is
   * stopped or deleted. When it was the chosen one, the choice goes with it and Oriel picks again.
   */
  function dropModel(id: string): void {
    const { ai } = slices;
    const chosen = ai.chosen === id ? null : ai.chosen;
    // A list of added files that was full has room again.
    const wasFull = ownModels() >= AI_MAX_ADDED;
    set('ai', {
      ...ai,
      models: ai.models.filter((each) => each.model.id !== id),
      chosen,
      active: chosen ?? ai.picked,
      canAdd: ai.canAdd || wasFull,
    });
    if (slices.settings.aiModel === id) {
      set('settings', { ...slices.settings, aiModel: '' });
    }
  }

  /** Starts the download that has waited longest, once none is under way, as the main process's line does. */
  function fetchNext(): void {
    const { models } = slices.ai;
    if (models.some(({ status }) => status.kind === 'downloading')) {
      return;
    }
    const waiting = models.filter(({ status }) => status.kind === 'waiting');
    // Those that were asked for here come first, in that order; one that was only set to wait comes after.
    const asked = fetchLine.find((id) => waiting.some(({ model }) => model.id === id));
    const next = waiting.find(({ model }) => model.id === asked) ?? waiting[0];
    if (next?.status.kind === 'waiting') {
      leaveLine(next.model.id);
      setModelStatus(next.model.id, {
        kind: 'downloading',
        receivedBytes: next.status.receivedBytes,
      });
    }
  }

  /**
   * Brings the slice in line with the setting `aiModel`, as the main process does: the model it names is the
   * chosen one and the one in use, and a choice that names no model of this computer counts as none and is
   * set back.
   */
  function settleChoice(): void {
    const wanted = slices.settings.aiModel;
    const chosen = modelState(wanted) ? wanted : null;
    if (wanted !== '' && chosen === null) {
      set('settings', { ...slices.settings, aiModel: '' });
    }
    if (chosen !== slices.ai.chosen) {
      set('ai', { ...slices.ai, chosen, active: chosen ?? slices.ai.picked });
    }
  }

  const pairOf = (from: string): LanguagePair | undefined =>
    slices.languages.pairs.find((pair) => pair.from === from);

  /** The pair of a language, where this window may fetch, remove and change it, as `canChange` says. */
  const changeable = (from: string): LanguagePair | undefined =>
    slices.languages.canChange ? pairOf(from) : undefined;

  function patchPair(from: string, patch: Partial<LanguagePair>): void {
    set('languages', {
      ...slices.languages,
      pairs: slices.languages.pairs.map((pair) =>
        pair.from === from ? { ...pair, ...patch } : pair,
      ),
    });
  }

  const offered = (from: string | null): TabTranslation => ({
    ...NO_TRANSLATION,
    phase: 'offered',
    from,
  });

  /** Where a tab goes back to, as in the main process: offered the language its page is in, or nothing. */
  const resting = (tab: TabState): TabTranslation => {
    const from = offeredIn.get(tab.id);
    return from === undefined ? NO_TRANSLATION : offered(from);
  };

  /** Moves every tab that waits for a language's files, as the main process does once their download ends. */
  function settleWaiting(from: string, next: (tab: TabState) => TabTranslation): void {
    const waits = (tab: TabState): boolean =>
      tab.translation.phase === 'fetching' && tab.translation.from === from;
    const { tabs } = slices;
    if (tabs.tabs.some(waits)) {
      set('tabs', {
        ...tabs,
        tabs: tabs.tabs.map((tab) => (waits(tab) ? { ...tab, translation: next(tab) } : tab)),
      });
    }
  }

  /**
   * Starts fetching a language's files. They arrive on the next turn, as an answer does over IPC, unless the
   * download was stopped first; the tabs that waited for them are then translated.
   */
  function fetchLanguage(from: string): void {
    const files: LanguageFiles | undefined = changeable(from)?.files;
    if (!files || files.kind === 'downloading' || files.kind === 'ready') {
      return;
    }
    patchPair(from, { files: { kind: 'downloading', receivedBytes: 0 } });
    setTimeout(() => {
      if (pairOf(from)?.files.kind === 'downloading') {
        patchPair(from, { files: { kind: 'ready' } });
        settleWaiting(from, () => mockTranslated(from));
        picturesNext(from);
      }
    });
  }

  /** Takes a language's files away, or stops their download: the tabs that waited for them go back to rest. */
  function dropLanguage(from: string): void {
    patchPair(from, { files: { kind: 'absent' } });
    settleWaiting(from, resting);
    picturesStopped(from);
  }

  const readerOf = (from: string): PictureReader | undefined =>
    slices.languages.readers.find((reader) => reader.from === from);

  /** The picture reader of a language, where this window may fetch and remove it, as `canChange` says. */
  const changeableReader = (from: string): PictureReader | undefined =>
    slices.languages.canChange ? readerOf(from) : undefined;

  function patchReader(from: string, files: LanguageFiles): void {
    set('languages', {
      ...slices.languages,
      readers: slices.languages.readers.map((reader) =>
        reader.from === from ? { ...reader, files } : reader,
      ),
    });
  }

  /**
   * The part of what reads pictures in `from` that main fetches next, or names as missing: the language's files
   * first, then the picture reader's. `null` where both are here.
   */
  const missingPart = (from: string): PicturesPart | null =>
    pairOf(from)?.files.kind !== 'ready'
      ? 'language'
      : readerOf(from)?.files.kind !== 'ready'
        ? 'reader'
        : null;

  /**
   * Where the pictures of each tab that waits for files were before it was asked to read them: a stopped download
   * sends the tab back there, as in the main process. Forgotten once the tab waits no longer (`notePictures`).
   */
  const picturesBefore = new Map<string, TabPictures>();

  function notePictures(): void {
    const waiting = new Set(
      slices.tabs.tabs.filter((tab) => tab.pictures.phase === 'fetching').map((tab) => tab.id),
    );
    for (const id of picturesBefore.keys()) {
      if (!waiting.has(id)) {
        picturesBefore.delete(id);
      }
    }
  }

  /** Moves every tab whose pictures wait for files of `from`. */
  function settlePictures(from: string, next: (tab: TabState) => TabPictures): void {
    const waits = (tab: TabState): boolean =>
      tab.pictures.phase === 'fetching' && tab.pictures.from === from;
    const { tabs } = slices;
    if (tabs.tabs.some(waits)) {
      set('tabs', {
        ...tabs,
        tabs: tabs.tabs.map((tab) => (waits(tab) ? { ...tab, pictures: next(tab) } : tab)),
      });
    }
  }

  /**
   * Moves on the tabs whose pictures wait for files of `from`, as the main process does: it fetches the language's
   * files first, then the picture reader's, and reads the pictures once both are here. Each tab that waits names
   * the part that is fetched now (`part`).
   */
  function picturesNext(from: string): void {
    const part = missingPart(from);
    if (part === null) {
      settlePictures(from, (tab) => mockPicturesRead(from, tab.pictures.lines));
    } else if (
      slices.tabs.tabs.some(
        (tab) => tab.pictures.phase === 'fetching' && tab.pictures.from === from,
      )
    ) {
      if (
        slices.tabs.tabs.some(
          (tab) =>
            tab.pictures.phase === 'fetching' &&
            tab.pictures.from === from &&
            tab.pictures.part !== part,
        )
      ) {
        settlePictures(from, (tab) => ({ ...tab.pictures, part }));
      }
      if (part === 'reader') {
        fetchReader(from);
      } else {
        fetchLanguage(from);
      }
    }
  }

  /** Sends the tabs whose pictures waited for files of `from` back to where they were before they were asked. */
  function picturesStopped(from: string): void {
    settlePictures(from, (tab) => picturesBefore.get(tab.id) ?? NO_PICTURES);
  }

  /**
   * Starts fetching a picture reader's files, as `fetchLanguage` does a language's: they arrive on the next turn,
   * unless the download was stopped first, and the tabs that waited for them move on (`picturesNext`).
   */
  function fetchReader(from: string): void {
    const files = changeableReader(from)?.files;
    if (!files || files.kind === 'downloading' || files.kind === 'ready') {
      return;
    }
    patchReader(from, { kind: 'downloading', receivedBytes: 0 });
    setTimeout(() => {
      if (readerOf(from)?.files.kind === 'downloading') {
        patchReader(from, { kind: 'ready' });
        picturesNext(from);
      }
    });
  }

  /** Takes a picture reader's files away, or stops their download: the tabs that waited for them go back. */
  function dropReader(from: string): void {
    patchReader(from, { kind: 'absent' });
    picturesStopped(from);
  }

  function patchTab(id: string, patch: Partial<TabState>): void {
    const { tabs } = slices;
    set('tabs', {
      ...tabs,
      tabs: tabs.tabs.map((tab) => (tab.id === id ? { ...tab, ...patch } : tab)),
    });
  }

  /** Moves a tab through its history, or adds an entry, and publishes the result. */
  function travel(id: string, next: (history: History) => History): void {
    const history = histories.get(id);
    if (!history) {
      return;
    }
    const moved = next(history);
    histories.set(id, moved);
    const { tabs } = slices;
    set('tabs', {
      ...tabs,
      tabs: tabs.tabs.map((tab) => (tab.id === id ? tabAt(id, moved, tab) : tab)),
    });
  }

  const step = (id: string, by: number): void =>
    travel(id, (history) => {
      const index = history.index + by;
      return index >= 0 && index < history.entries.length ? { ...history, index } : history;
    });

  function go(id: string, url: string): void {
    travel(id, (history) => ({
      entries: [...history.entries.slice(0, history.index + 1), url],
      index: history.index + 1,
    }));
    if (!parseInternalUrl(url)) {
      visits = [
        {
          id: `mock-visit-${++created}`,
          url,
          title: titleOf(url),
          visitedAt: Date.now(),
          favicon: null,
        },
        ...visits,
      ];
      emit('invalidate', { topic: 'history' });
    }
  }

  function openTab(url: string, background = false, afterId?: string): string {
    const tab = makeTab(url);
    const { tabs } = slices;
    const opener = afterId ? tabs.tabs.findIndex((each) => each.id === afterId) : -1;
    const at = opener < 0 ? tabs.tabs.length : opener + 1;
    set('tabs', {
      ...tabs,
      tabs: [...tabs.tabs.slice(0, at), tab, ...tabs.tabs.slice(at)],
      activeId: background && tabs.activeId ? tabs.activeId : tab.id,
    });
    return tab.id;
  }

  function closeTab(id: string): void {
    const { tabs } = slices;
    const tab = tabs.tabs.find((each) => each.id === id);
    if (!tab) {
      return;
    }
    closedUrls = [...closedUrls, tab.url];
    histories.delete(id);
    set('tabs', {
      tabs: tabs.tabs.filter((each) => each.id !== id),
      activeId: activeAfterClose(
        tabs.tabs.map((each) => each.id),
        id,
        tabs.activeId,
      ),
      canReopenClosed: true,
    });
    set('prompts', { prompts: slices.prompts.prompts.filter((prompt) => prompt.tabId !== id) });
  }

  function openInternal(page: InternalPage): void {
    const { tabs } = slices;
    const holder = tabs.tabs.find(
      (tab) => tab.content.kind === 'internal' && tab.content.page === page,
    );
    if (holder) {
      set('tabs', { ...tabs, activeId: holder.id });
    } else {
      openTab(internalUrl(page));
    }
  }

  /** Keeps a bookmark change that could be made. */
  function commitBookmarks(items: readonly OriBookmark[] | null): boolean {
    if (items) {
      set('bookmarks', { items });
    }
    return items !== null;
  }

  function patchDownload(id: string, patch: Partial<DownloadState>): void {
    set('downloads', {
      items: slices.downloads.items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    });
  }

  function dropPrompt(id: string): void {
    set('prompts', { prompts: slices.prompts.prompts.filter((prompt) => prompt.id !== id) });
  }

  /** How the person answers the main process's questions about extensions (`answerGrant`). */
  let grantAnswer: ExtensionAnswer = 'done';

  /** What each extension's host came to when it was turned off, kept for when it is turned on again. */
  const keptStatus = new Map<string, ExtensionStatus>();

  /**
   * Refuses a request to change an extension where the main process refuses it: in a private window, which
   * extensions never see, and in a window an extension controls, where only the person may change them.
   */
  function mayChangeExtensions(channel: InvokeChannel): void {
    if (slices.window.private || slices.extensions.locked !== null) {
      throw new Error(`${channel}: refused, this window changes no extension`);
    }
  }

  /** The extension a request that may ask the person names, which must be one main lists. */
  function extensionToChange(channel: InvokeChannel, id: string): ExtensionItem {
    mayChangeExtensions(channel);
    const item = slices.extensions.items.find((each) => each.id === id);
    if (!item) {
      throw new Error(`${channel}: there is no such extension`);
    }
    return item;
  }

  /** The extension a request that asks nothing names, if main lists one: an unknown id changes nothing. */
  function extensionToTouch(channel: InvokeChannel, id: string): ExtensionItem | undefined {
    mayChangeExtensions(channel);
    return slices.extensions.items.find((each) => each.id === id);
  }

  function patchExtension(id: string, patch: Partial<ExtensionItem>): void {
    set('extensions', {
      ...slices.extensions,
      items: slices.extensions.items.map((each) => (each.id === id ? { ...each, ...patch } : each)),
    });
  }

  /** What the main process does for the commands a UI is likely to send while it runs against the mock. */
  function runCommand(id: CommandId): void {
    const activeId = slices.tabs.activeId;
    if (COMMANDS[id].handler === 'ui') {
      emit('command', { id, from: 'ui' });
      return;
    }
    switch (id) {
      case 'tab.new':
        openTab(NEW_TAB_URL);
        emit('command', { id: 'address.focus', from: 'ui' });
        break;
      case 'tab.close':
        if (activeId) {
          closeTab(activeId);
        }
        break;
      case 'tab.reopen':
        handlers['tab:reopen'](undefined);
        break;
      case 'bookmarks.toggleBar':
        set('settings', {
          ...slices.settings,
          showBookmarksBar: !slices.settings.showBookmarksBar,
        });
        break;
      case 'open.history':
        openInternal('history');
        break;
      case 'open.downloads':
        openInternal('downloads');
        break;
      case 'open.bookmarks':
        openInternal('bookmarks');
        break;
      case 'open.settings':
        openInternal('settings');
        break;
      case 'open.extensions':
        openInternal('extensions');
        break;
      case 'zoom.in':
      case 'zoom.out':
      case 'zoom.reset': {
        const tab = slices.tabs.tabs.find((each) => each.id === activeId);
        if (tab) {
          const by = id === 'zoom.in' ? 10 : -10;
          patchTab(tab.id, { zoomPercent: id === 'zoom.reset' ? 100 : tab.zoomPercent + by });
        }
        break;
      }
      case 'page.showOriginal':
        if (activeId) {
          handlers['translation:show-original']({ id: activeId });
        }
        break;
      case 'control.stop':
        // As `control:stop` without an id: every extension's control of this window ends.
        stopControl(undefined);
        break;
      default:
        break;
    }
  }

  // Extensions' control of this window, as main's automation service keeps it (`WindowState.control`), for the
  // band and the toolbar's popup. Each change publishes the window slice anew.

  function setControl(control: ControlState): void {
    set('window', { ...slices.window, control });
  }

  /** An extension's name as the extensions slice lists it, else its id. */
  function extensionName(extensionId: string): string {
    return slices.extensions.items.find((item) => item.id === extensionId)?.name ?? extensionId;
  }

  /**
   * Stops one extension's control, or every extension's: it joins the stopped list, leaves the window, and its
   * tabs are its no more (a tab it opened is an ordinary tab, a handed tab goes back).
   */
  function stopControl(extensionId: string | undefined): void {
    const control = slices.window.control;
    const holders = new Map<string, ControlHolder>();
    if (control.window) {
      holders.set(control.window.extensionId, control.window);
    }
    for (const { holder } of Object.values(control.tabs)) {
      holders.set(holder.extensionId, holder);
    }
    if (extensionId === undefined) {
      // As main's `everyExtension`: each that holds `automation` (every one turned on that asks for it) is
      // stopped too, though it holds nothing here and has not called, so that none goes on at its next call.
      for (const item of slices.extensions.items) {
        if (item.enabled && item.permissions.includes('automation') && !holders.has(item.id)) {
          holders.set(item.id, { extensionId: item.id, name: item.name });
        }
      }
    }
    const stopping =
      extensionId === undefined
        ? [...holders.values()]
        : [holders.get(extensionId) ?? { extensionId, name: extensionName(extensionId) }];
    const ids = new Set(stopping.map((holder) => holder.extensionId));
    setControl({
      tabs: Object.fromEntries(
        Object.entries(control.tabs).filter(([, held]) => !ids.has(held.holder.extensionId)),
      ),
      window: control.window && ids.has(control.window.extensionId) ? null : control.window,
      stopped: [...control.stopped.filter((holder) => !ids.has(holder.extensionId)), ...stopping],
    });
  }

  function takeBack(tabId: string): void {
    const control = slices.window.control;
    if (Object.hasOwn(control.tabs, tabId)) {
      setControl({
        ...control,
        tabs: Object.fromEntries(Object.entries(control.tabs).filter(([id]) => id !== tabId)),
      });
    }
  }

  function handOver(tabId: string, extensionId: string): void {
    if (!slices.tabs.tabs.some((tab) => tab.id === tabId)) {
      return;
    }
    const control = slices.window.control;
    const holder: ControlHolder = { extensionId, name: extensionName(extensionId) };
    setControl({
      ...control,
      tabs: { ...control.tabs, [tabId]: { holder, how: 'handed', acting: false } },
    });
  }

  function allowAgain(extensionId: string): void {
    const control = slices.window.control;
    setControl({
      ...control,
      stopped: control.stopped.filter((holder) => holder.extensionId !== extensionId),
    });
  }

  const handlers: Handlers = {
    'state:get': () =>
      Object.fromEntries(
        SLICE_NAMES.map((name) => [name, { rev: revisions[name], value: slices[name] }]),
      ) as unknown as Snapshot,
    'ui:ready': () => undefined,
    'app:info': () => ({ name: 'Oriel', version: '0.0.0', chromium: '156', electron: '45' }),

    'layout:insets': () => undefined,
    'layout:overlay': () => ({ backdrop: null }),
    // No view changes size here: a tab of a browser is as large as it is.
    'layout:drawn': () => undefined,
    'focus:page': () => {
      // As the main process does: the keyboard moves only when the active tab shows a web page, and the page
      // then says that it has it. There is no page view here, so this document keeps the browser's own focus.
      const tab = slices.tabs.tabs.find((each) => each.id === slices.tabs.activeId);
      if (tab?.content.kind === 'web') {
        emit('page', { kind: 'entered', tabId: tab.id });
      }
    },

    'tab:new': (request) =>
      openTab(request?.url ?? NEW_TAB_URL, request?.background, request?.afterId),
    'tab:close': ({ id }) => closeTab(id),
    'tab:activate': ({ id }) => {
      const { tabs } = slices;
      if (!tabs.tabs.some((tab) => tab.id === id)) {
        return false;
      }
      set('tabs', { ...tabs, activeId: id });
      return true;
    },
    'tab:move': ({ id, toIndex }) => {
      const { tabs } = slices;
      set('tabs', { ...tabs, tabs: moveItem(tabs.tabs, id, toIndex) });
    },
    'tab:pin': ({ id, pinned }) => {
      const { tabs } = slices;
      const tab = tabs.tabs.find((each) => each.id === id);
      if (!tab) {
        return;
      }
      const rest = tabs.tabs.filter((each) => each.id !== id);
      const at = rest.filter((each) => each.pinned).length;
      set('tabs', {
        ...tabs,
        tabs: [...rest.slice(0, at), { ...tab, pinned }, ...rest.slice(at)],
      });
    },
    'tab:mute': ({ id, muted }) => patchTab(id, { muted }),
    'tab:duplicate': ({ id }) => {
      const tab = slices.tabs.tabs.find((each) => each.id === id);
      return tab ? openTab(tab.url, false, id) : null;
    },
    'tab:reopen': () => {
      const url = closedUrls.at(-1);
      if (!url) {
        return false;
      }
      closedUrls = closedUrls.slice(0, -1);
      openTab(url);
      set('tabs', { ...slices.tabs, canReopenClosed: closedUrls.length > 0 });
      return true;
    },

    'nav:go': ({ id, url }) => go(id, url),
    'nav:back': ({ id }) => step(id, -1),
    'nav:forward': ({ id }) => step(id, 1),
    'nav:reload': () => undefined,
    'nav:stop': ({ id }) => patchTab(id, { loading: false }),
    'nav:proceed': ({ id, failedUrl }) => {
      const content = slices.tabs.tabs.find((each) => each.id === id)?.content;
      if (content?.kind === 'certificate' && content.passable && content.failedUrl === failedUrl) {
        patchTab(id, { content: { kind: 'web' } });
      }
    },

    'find:open': ({ id }) => {
      const tab = slices.tabs.tabs.find((each) => each.id === id);
      if (tab && !tab.find) {
        patchTab(id, { find: { query: '', activeMatch: 0, totalMatches: 0, searching: false } });
      }
    },
    'find:query': ({ id, query }) => {
      // As the main process answers: the words at once, and their count when the page has been searched.
      patchTab(id, {
        find: { query, activeMatch: 0, totalMatches: 0, searching: query ? 'query' : false },
      });
      if (query) {
        setTimeout(() => {
          const found = slices.tabs.tabs.find((each) => each.id === id)?.find;
          if (found?.searching && found.query === query) {
            patchTab(id, {
              find: { query, activeMatch: 1, totalMatches: FOUND, searching: false },
            });
          }
        });
      }
    },
    'find:step': ({ id, forward }) => {
      const found = slices.tabs.tabs.find((each) => each.id === id)?.find;
      if (found?.totalMatches) {
        const next = ((found.activeMatch - 1 + (forward ? 1 : FOUND - 1)) % FOUND) + 1;
        patchTab(id, { find: { ...found, activeMatch: next } });
      }
    },
    'find:close': ({ id }) => patchTab(id, { find: null }),

    'popup:open': ({ id }) => {
      patchTab(id, { blockedPopups: 0 });
      openTab('https://popup.example/', false, id);
    },

    'bookmarks:add': ({ title, url, parentId, index }) => {
      const node = { id: `mock-bm-${++created}`, title: title.trim() || url, url };
      if (!commitBookmarks(insertBookmark(slices.bookmarks.items, node, parentId ?? null, index))) {
        throw new Error('bookmarks:add: there is no such folder');
      }
      return node.id;
    },
    'bookmarks:add-folder': ({ title, parentId, index }) => {
      const node = {
        id: `mock-bm-${++created}`,
        title: title.trim() || 'New folder',
        children: [],
      };
      if (!commitBookmarks(insertBookmark(slices.bookmarks.items, node, parentId ?? null, index))) {
        throw new Error('bookmarks:add-folder: there is no such folder');
      }
      return node.id;
    },
    // As in the main process, a change that cannot be made is refused with an error.
    'bookmarks:update': ({ id, title, url }) => {
      const changed = updateBookmark(slices.bookmarks.items, id, {
        ...(title?.trim() ? { title: title.trim() } : {}),
        ...(url === undefined ? {} : { url }),
      });
      if (!commitBookmarks(changed)) {
        throw new Error('bookmarks:update: there is no such bookmark or folder');
      }
    },
    'bookmarks:move': ({ id, parentId, index }) => {
      if (!commitBookmarks(moveBookmark(slices.bookmarks.items, id, parentId, index))) {
        throw new Error('bookmarks:move: there is no such bookmark or folder');
      }
    },
    'bookmarks:remove': ({ id }) => {
      const result = removeBookmark(slices.bookmarks.items, id);
      if (!result) {
        throw new Error('bookmarks:remove: there is no such bookmark or folder');
      }
      removedBookmarks.set(id, result.removed);
      commitBookmarks(result.tree);
    },
    'bookmarks:undo-remove': ({ id }) => {
      const taken = removedBookmarks.get(id);
      if (!taken) {
        return false;
      }
      removedBookmarks.delete(id);
      return commitBookmarks(restoreBookmark(slices.bookmarks.items, taken));
    },

    'downloads:pause': ({ id }) => patchDownload(id, { state: 'paused', bytesPerSecond: 0 }),
    'downloads:resume': ({ id }) => patchDownload(id, { state: 'in-progress' }),
    'downloads:cancel': ({ id }) => patchDownload(id, { state: 'cancelled', bytesPerSecond: 0 }),
    'downloads:retry': ({ id }) =>
      patchDownload(id, { state: 'in-progress', receivedBytes: 0, error: undefined }),
    // The main process asks, in a dialog of the system's own, before it opens a file that can run programs.
    // There is no such dialog here, and nothing to open either.
    'downloads:open': () => undefined,
    'downloads:show': () => undefined,
    'downloads:remove': ({ id }) =>
      set('downloads', { items: slices.downloads.items.filter((item) => item.id !== id) }),
    'downloads:clear': () =>
      set('downloads', {
        items: slices.downloads.items.filter(
          (item) => item.state === 'in-progress' || item.state === 'paused',
        ),
      }),

    'prompt:permission': ({ id, allow, remember }) => {
      const prompt = slices.prompts.prompts.find((each) => each.id === id);
      dropPrompt(id);
      if (prompt?.kind === 'permission' && prompt.rememberable && remember) {
        handlers['permissions:set']({
          origin: prompt.origin,
          permission: prompt.permission,
          setting: allow ? 'allow' : 'block',
        });
      }
    },
    'prompt:sign-in': ({ id }) => dropPrompt(id),
    'prompt:external': ({ id }) => dropPrompt(id),
    'prompt:cancel': ({ id }) => dropPrompt(id),

    'permissions:set': ({ origin, permission, setting }) => {
      if (origin === FILE_ORIGIN) {
        return; // as the main process: no answer is kept for a page opened from a file
      }
      const { sites } = slices.sitePermissions;
      const grants = { ...sites.find((site) => site.origin === origin)?.grants };
      if (setting === 'ask') {
        delete grants[permission];
      } else {
        grants[permission] = setting;
      }
      const next = sites.filter((site) => site.origin !== origin);
      if (Object.keys(grants).length) {
        next.push({ origin, grants });
      }
      set('sitePermissions', {
        sites: next.sort((a, b) => a.origin.localeCompare(b.origin)),
      });
    },
    'permissions:clear': (request) =>
      set('sitePermissions', {
        sites: request?.origin
          ? slices.sitePermissions.sites.filter((site) => site.origin !== request.origin)
          : [],
      }),
    'site:clear-data': () => undefined,

    'settings:set': (patch) => {
      const next = sanitizeSettings({ ...slices.settings, ...patch }, slices.settings);
      const problems = Object.values(settingsProblems(next));
      if (problems.length) {
        throw new Error(`Settings were not saved. ${problems.join(' ')}`);
      }
      set('settings', next);
      settleChoice();
      return slices.settings;
    },
    'settings:reset': () => {
      set('settings', DEFAULT_SETTINGS);
      settleChoice();
      return DEFAULT_SETTINGS;
    },

    'history:query': ({ text, after, limit }) => {
      const terms = text.toLowerCase().split(/\s+/).filter(Boolean);
      // The list goes on after the visit the page comes after. One that has gone since leaves only its time.
      const place = after ? visits.findIndex((entry) => entry.id === after.id) : -1;
      const rest =
        after === undefined
          ? visits
          : place >= 0
            ? visits.slice(place + 1)
            : visits.filter((entry) => entry.visitedAt < after.visitedAt);
      const matches = rest.filter((entry) =>
        terms.every((term) => `${entry.title} ${entry.url}`.toLowerCase().includes(term)),
      );
      return { entries: matches.slice(0, limit), more: matches.length > limit };
    },
    'history:remove': ({ ids }) => {
      visits = visits.filter((entry) => !ids.includes(entry.id));
      emit('invalidate', { topic: 'history' });
    },
    'history:index': () => {
      const byUrl = new Map<string, HistoryIndexEntry>();
      for (const entry of visits) {
        const known = byUrl.get(entry.url);
        byUrl.set(entry.url, {
          url: entry.url,
          title: known?.title ?? entry.title,
          score: (known?.score ?? 0) + 1,
          favicon: known?.favicon ?? entry.favicon,
        });
      }
      return [...byUrl.values()].sort((a, b) => b.score - a.score).slice(0, HISTORY_INDEX_SIZE);
    },

    'data:clear': ({ range, history, downloads }) => {
      const reach = CLEAR_DATA_RANGE_MS[range];
      const since = Number.isFinite(reach) ? Date.now() - reach : 0;
      if (history) {
        visits = visits.filter((entry) => entry.visitedAt < since);
        emit('invalidate', { topic: 'history' });
      }
      if (downloads) {
        set('downloads', {
          items: slices.downloads.items.filter((item) => item.startedAt < since),
        });
      }
    },

    // Nothing is fetched and no model runs here. Each request moves the model it names as the main process
    // would, and one that names no model of this computer does nothing. How far a download has got, and how
    // it ends, is for whoever drives the mock to say (`set('ai', …)`).
    'ai:download': ({ id }) => {
      const entry = modelState(id);
      const status = entry?.status;
      // Only a file that comes from a site can be fetched: one the person added has nowhere to come from.
      if (
        entry?.model.origin === 'fetched' &&
        status &&
        (status.kind === 'absent' || status.kind === 'partial' || status.kind === 'failed')
      ) {
        const receivedBytes = status.kind === 'absent' ? 0 : status.receivedBytes;
        // One file is fetched at a time: behind another, this one waits its turn.
        const behind = slices.ai.models.some(({ status: other }) => fetches(other));
        leaveLine(id);
        if (behind) {
          fetchLine = [...fetchLine, id];
        }
        setModelStatus(id, { kind: behind ? 'waiting' : 'downloading', receivedBytes });
      }
    },
    'ai:cancel': ({ id }) => {
      const entry = modelState(id);
      const status = entry?.status;
      // A copy that is stopped leaves nothing behind, and the file the person added leaves the list with it.
      if (entry?.model.origin === 'added' && status?.kind === 'copying') {
        dropModel(id);
      } else if (status && fetches(status)) {
        setModelStatus(id, kept(status.receivedBytes));
        fetchNext();
      }
    },
    'ai:remove': ({ id }) => {
      const entry = modelState(id);
      // A file the person added leaves the list with Oriel's copy of it, whatever became of that copy.
      if (entry?.model.origin === 'added') {
        dropModel(id);
        return;
      }
      // A file that came with Oriel is part of it, and stays.
      if (entry?.model.origin !== 'fetched') {
        return;
      }
      // Without an engine nothing is said of what is on the disk.
      if (entry.status.kind !== 'absent' && entry.status.kind !== 'unusable') {
        setModelStatus(id, { kind: 'absent' });
        fetchNext();
      }
      // The choice goes with the file: Oriel picks again.
      if (slices.settings.aiModel === id) {
        set('settings', { ...slices.settings, aiModel: '' });
        settleChoice();
      }
    },
    'ai:restart': ({ id }) => {
      if (modelState(id)?.status.kind === 'stopped') {
        setModelStatus(id, { kind: 'ready' });
      }
    },
    // Where `canAdd` says that no file of the person's own can be added, the main process refuses unasked. Where
    // one can, the person answers its dialogs as whoever drives the mock said (`answerAddFile`).
    'ai:add-file': (): AiAddResult => {
      if (!slices.ai.canAdd) {
        throw new Error('ai:add-file: no file can be added here');
      }
      const answer = addAnswer;
      if (answer.kind === 'added') {
        return { kind: 'added', id: addOwnFile(answer.name, answer.sizeBytes) };
      }
      return answer;
    },

    // No page is read and nothing is fetched here: a translated page is twelve blocks of nothing, and a
    // language's files arrive on the next turn. A request that names no tab showing a web page, or a language
    // Oriel does not translate, does nothing, as do the four of `languages:` where the window may not change
    // them (`canChange`).
    'translation:translate': ({ id, from }) => {
      const tab = slices.tabs.tabs.find((each) => each.id === id);
      const files = pairOf(from)?.files;
      if (tab?.content.kind !== 'web' || !files) {
        return;
      }
      // As in the main process: only from rest or a failure, never while a translation is under way or done,
      // and never on a site where the engine stopped twice, which stays off for the rest of the run.
      const { phase, problem } = tab.translation;
      if ((phase !== 'none' && phase !== 'offered' && phase !== 'failed') || problem === 'site') {
        return;
      }
      if (files.kind === 'ready') {
        patchTab(id, { translation: mockTranslated(from) });
      } else if (slices.languages.canChange) {
        patchTab(id, { translation: { ...NO_TRANSLATION, phase: 'fetching', from } });
        fetchLanguage(from);
      } else {
        // A private window fetches nothing.
        patchTab(id, {
          translation: { ...NO_TRANSLATION, phase: 'failed', from, problem: 'files' },
        });
      }
    },
    // Show original takes the pictures' text away too, and stops a run of them, as in the main process. A site
    // where reading pictures stopped twice stays off, as it does there: the mock knows no sites, so such a tab
    // stays as it is.
    'translation:show-original': ({ id }) => {
      const tab = slices.tabs.tabs.find((each) => each.id === id);
      if (tab?.content.kind !== 'web') {
        return;
      }
      const { phase } = tab.translation;
      const translation =
        phase === 'working' || phase === 'translated' ? resting(tab) : tab.translation;
      const { pictures } = tab;
      const off = pictures.phase === 'failed' && pictures.problem === 'site';
      const cleared = pictures.phase === 'none' || off ? pictures : NO_PICTURES;
      if (translation !== tab.translation || cleared !== pictures) {
        patchTab(id, { translation, pictures: cleared });
      }
    },
    // No picture is read here: three pictures are "read" at once, one of them not, in seven lines. The language's
    // files and then the reader's arrive a turn each when they are missing; a window that may fetch none fails for
    // want of them. A request that names no tab showing a web page, or a language Oriel reads in no picture, does
    // nothing, as do the three of `readers:` where the window may not change them (`canChange`). A failure keeps
    // no lines and no counts, as in the main process, which takes the boxes of the document away.
    'pictures:translate': ({ id, from }) => {
      const tab = slices.tabs.tabs.find((each) => each.id === id);
      if (
        tab?.content.kind !== 'web' ||
        !readerOf(from) ||
        !pairOf(from) ||
        !picturesMayStart(tab.pictures)
      ) {
        return;
      }
      // The lines already shown in this document stay counted, as in the main process.
      const { lines } = tab.pictures;
      // A site where the text's engine stopped twice is off for pictures too, as in the main process.
      if (tab.translation.phase === 'failed' && tab.translation.problem === 'site') {
        patchTab(id, { pictures: { ...NO_PICTURES, phase: 'failed', from, problem: 'site' } });
        return;
      }
      const part = missingPart(from);
      if (part === null) {
        patchTab(id, { pictures: mockPicturesRead(from, lines) });
      } else if (slices.languages.canChange) {
        picturesBefore.set(id, tab.pictures);
        patchTab(id, { pictures: { ...NO_PICTURES, phase: 'fetching', from, lines, part } });
        picturesNext(from);
      } else {
        // A private window fetches nothing, and names the first part that is not here.
        patchTab(id, {
          pictures: { ...NO_PICTURES, phase: 'failed', from, problem: 'files', part },
        });
      }
    },
    'languages:download': ({ from }) => fetchLanguage(from),
    'languages:cancel': ({ from }) => {
      if (changeable(from)?.files.kind === 'downloading') {
        dropLanguage(from);
      }
    },
    // "Always" is the person's word about the language, and stays with it.
    'languages:remove': ({ from }) => {
      const files = changeable(from)?.files;
      if (files && files.kind !== 'absent') {
        dropLanguage(from);
      }
    },
    'languages:always': ({ from, always }) => {
      const pair = changeable(from);
      if (pair && pair.always !== always) {
        patchPair(from, { always });
      }
    },
    'readers:download': ({ from }) => fetchReader(from),
    'readers:cancel': ({ from }) => {
      if (changeableReader(from)?.files.kind === 'downloading') {
        dropReader(from);
      }
    },
    'readers:remove': ({ from }) => {
      const files = changeableReader(from)?.files;
      if (files && files.kind !== 'absent') {
        dropReader(from);
      }
    },

    'licences:list': () => MOCK_LICENCES,
    'licences:text': ({ id }) => mockLicenceText(id),
    // As the main process does: a new tab right after the page that asks, at an address the UI never names.
    'licences:credits': () => {
      const id = openTab(MOCK_CREDITS_URL, false, slices.tabs.activeId ?? undefined);
      patchTab(id, { title: 'Credits' });
      return true;
    },

    'command:run': ({ id }) => runCommand(id),

    'extensions:enable': ({ id, on }) => {
      const item = extensionToChange('extensions:enable', id);
      if (on === item.enabled) {
        // Turned on already, or off already: there is nothing to ask.
        return 'done';
      }
      if (!on) {
        // As main's watch: a stopped or broken host stays so through off and on, until "Start again".
        if (item.status.kind === 'stopped' || item.status.kind === 'broken') {
          keptStatus.set(id, item.status);
        }
        patchExtension(id, {
          enabled: false,
          status: { kind: 'off' },
          switches: item.switches.map((each) => ({ ...each, on: false })),
        });
        return 'done';
      }
      if (grantAnswer === 'done') {
        patchExtension(id, { enabled: true, status: keptStatus.get(id) ?? { kind: 'idle' } });
        keptStatus.delete(id);
      }
      return grantAnswer;
    },
    'extensions:switch': ({ id, name, on }) => {
      const item = extensionToChange('extensions:switch', id);
      const own = item.switches.find((each) => each.name === name);
      if (!item.enabled || !own) {
        return 'cancelled';
      }
      if (own.on === on) {
        return 'done';
      }
      const answer = on ? grantAnswer : 'done';
      if (answer === 'done') {
        patchExtension(id, {
          switches: item.switches.map((each) => (each.name === name ? { ...each, on } : each)),
        });
      }
      return answer;
    },
    'extensions:forget-sites': ({ id }) => {
      if (extensionToTouch('extensions:forget-sites', id)) {
        patchExtension(id, { sites: 0 });
      }
    },
    'extensions:restart': ({ id }) => {
      const kind = extensionToTouch('extensions:restart', id)?.status.kind;
      if (kind === 'stopped' || kind === 'broken') {
        patchExtension(id, { status: { kind: 'idle' } });
      }
    },
    // Free in a window an extension controls, as `contract/person-only.ts` classes it; refused in a private one.
    'extensions:command': ({ id }) => {
      if (slices.window.private) {
        throw new Error('extensions:command: refused, a private window changes no extension');
      }
      if (slices.extensions.items.find((each) => each.id === id)?.enabled) {
        patchExtension(id, { status: { kind: 'running' } });
      }
    },
    // As main does, but for its dialog and its box: the person answers the dialog as whoever drives the mock
    // said (`answerLoad`), and says yes to every Remove.
    'extensions:load': (): ExtensionLoadResult => {
      const { state, result } = mockLoad(slices.extensions, loadAnswer);
      if (state !== slices.extensions) {
        set('extensions', state);
      }
      return result;
    },
    'extensions:remove': ({ id }) => {
      set('extensions', mockRemove(slices.extensions, id));
    },
    'control:stop': (arg) => stopControl(arg?.extensionId),
    'control:take-back': ({ tabId }) => takeBack(tabId),
    'control:hand-over': ({ tabId, extensionId }) => handOver(tabId, extensionId),
    'control:allow-again': ({ extensionId }) => allowAgain(extensionId),
  };

  return {
    calls,
    set,
    emit,
    patchTab,
    answerAddFile: (answer) => {
      addAnswer = answer;
    },
    answerLoad: (answer) => {
      loadAnswer = answer;
    },
    answerGrant: (answer) => {
      grantAnswer = answer;
    },
    slice: (name) => slices[name],
    invoke: (channel, ...args) => {
      calls.push({ channel, arg: args[0] });
      const guard: (value: unknown) => boolean = INVOKE_GUARDS[channel];
      const handler = handlers[channel] as (arg: unknown) => InvokeResult<typeof channel>;
      // Answers arrive later, as they do over IPC; a handler that throws rejects, as IPC does. So does a request
      // the main process would refuse unheard: what the UI sends has to pass the contract's guards here too.
      return Promise.resolve().then(() => {
        if (!guard(args[0])) {
          throw new Error(`${channel}: refused, the argument is not valid`);
        }
        // As main's gate (register.ts): while an extension controls this window, a request only the person may
        // make is refused. The mock has no box of the system's to ask in, so vouched and leaving requests go
        // through, as if the person had said yes.
        if (
          slices.window.control.window !== null &&
          reachOf(channel, args[0] as InvokeArg<typeof channel>) === 'person-only'
        ) {
          throw new Error(`${channel}: refused, an extension controls this window`);
        }
        return handler(args[0]);
      });
    },
    on<K extends EventChannel>(channel: K, listener: (payload: Events[K]) => void): () => void {
      listeners[channel].add(listener);
      return () => {
        listeners[channel].delete(listener);
      };
    },
  };
}

export function provideMockBridge(options?: MockOptions): Provider {
  return { provide: ORIEL_BRIDGE, useFactory: () => createMockBridge(options) };
}
