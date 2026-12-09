import { describe, expect, it, vi } from 'vitest';
import type {
  AiModelState,
  AiState,
  AiStatus,
  PermissionSetting,
  SitePermissionsState,
} from '@oriel/contract';
import { type Caller, type FromMain, MAX_CHECKS } from '../../ai-host/protocol';
import { createStore } from '../store';
import { type AddAsk, type AiService, createAi, type OwnModelParts, RELEASE_LIMIT_MS } from './ai';
import type { CallingPage, CheckTab, GatePermissions } from './ai-gate';
import { RESTART_DELAYS_MS } from './ai-policy';
import type { FileState } from './ai-state';
import {
  type AddedModel,
  CATALOGUE as ORIEL_CATALOGUE,
  type CatalogueModel,
  type KnownModel,
  type OfferedModel,
  type ShippedModel,
} from './catalogue';
import type { ModelFileFacts } from './gguf-rules';
import { type HostProcess, LOAD_LIMIT_MS } from './host-supervisor';
import type { ModelStore } from './model-store';
import type { HeadRead } from './own-files';
import { addQuestion, type AddQuestion, MAX_ADDED } from './own-models';

const MODEL: CatalogueModel = {
  id: 'fieldwork-small',
  name: 'Fieldwork Small',
  publisher: 'Fieldwork',
  licence: 'Apache License 2.0',
  file: 'fieldwork-small.gguf',
  sizeBytes: 1000,
  sha256: 'a'.repeat(64),
  url: 'https://models.example/fieldwork-small.gguf',
  minMemoryBytes: 2000,
  format: 'gemma4',
  contextTokens: 2048,
};
const FILE = '/profile/oriel/models/fieldwork-small.gguf';
const TIDES = 'https://tides.example';

type Session = 'normal' | 'private';

/** Lets everything that is ready to run, run. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** Whether a promise has resolved by now. One that was never made has not. */
async function isOver(promise: Promise<void> | undefined): Promise<boolean> {
  let over = false;
  void promise?.then(() => {
    over = true;
  });
  await settle();
  return over;
}

/** The model in use as a slice has it, and where it stands. `undefined`: the computer is offered none. */
const inUse = (state: AiState): AiModelState | undefined =>
  state.models.find(({ model }) => model.id === state.active);
/** Where the model in use stands. */
const standing = (ai: { get(): AiState }): AiStatus | undefined => inUse(ai.get())?.status;
/** Where each model stands, by its id, in the order the slice lists them. */
const standings = (ai: { get(): AiState }): (readonly [string, string])[] =>
  ai.get().models.map(({ model, status }) => [model.id, status.kind]);

/** A store of the file that notes what it was asked. `file` is where it says the checked file is. */
function fakeFiles(initial: FileState = { kind: 'absent' }, file = FILE) {
  const state = createStore<FileState>(initial);
  const asked: string[] = [];
  const made: KnownModel[] = [];
  /** What the file is found to be when it is looked at. */
  const disk = { unchanged: true, confirm: (): Promise<boolean> => Promise.resolve(true) };
  /** What a test wants done at the moment the file is to be removed. */
  const when = { removed: (): void => undefined };
  /**
   * What each removal waits for before it deletes anything, oldest first. It is asked for at once, which is
   * as early as a store may ask.
   */
  const freed: Promise<void>[] = [];
  /** How many listen to what becomes of the file. */
  let listeners = 0;
  const make = (model: KnownModel): ModelStore => {
    made.push(model);
    return {
      model,
      get: state.get,
      subscribe(listener) {
        listeners += 1;
        const stop = state.subscribe(listener);
        return () => {
          listeners -= 1;
          stop();
        };
      },
      download: () => asked.push('download'),
      cancel: () => asked.push('cancel'),
      remove(free) {
        asked.push('remove');
        when.removed();
        freed.push(free ? free() : Promise.resolve());
      },
      path: () => (state.get().kind === 'ready' ? file : null),
      confirm: () => {
        asked.push('confirm');
        return state.get().kind === 'ready' ? disk.confirm() : Promise.resolve(false);
      },
      unchanged: () => state.get().kind === 'ready' && disk.unchanged,
      close: () => asked.push('close'),
    };
  };
  return { state, asked, made, make, disk, when, freed, heard: (): number => listeners };
}

/** A host process that the test speaks for. */
interface FakeProcess extends HostProcess {
  readonly posted: FromMain[];
  killed: boolean;
  say(message: unknown): void;
  exit(): void;
}

function fakeProcess(): FakeProcess {
  let onMessage: (message: unknown) => void = () => undefined;
  let onExit: (code: number) => void = () => undefined;
  const process: FakeProcess = {
    posted: [],
    killed: false,
    postMessage: (message) => process.posted.push(message),
    on(
      event: 'message' | 'exit',
      listener: ((message: unknown) => void) & ((code: number) => void),
    ) {
      if (event === 'message') {
        onMessage = listener;
      } else {
        onExit = listener;
      }
      return process;
    },
    kill() {
      process.killed = true;
      return true;
    },
    say: (message) => onMessage(message),
    exit: () => onExit(1),
  };
  return process;
}

function fakePermissions(): GatePermissions & {
  set(state: SitePermissionsState): void;
  readonly questions: ((setting: PermissionSetting | null) => void)[];
} {
  const store = createStore<SitePermissionsState>({ sites: [] });
  const questions: ((setting: PermissionSetting | null) => void)[] = [];
  return {
    get: store.get,
    subscribe: store.subscribe,
    set: store.set,
    questions,
    request: () => new Promise((resolve) => questions.push(resolve)),
  };
}

const caller = (tab = 7): Caller => ({
  webContentsId: tab,
  renderProcessId: 3,
  frameToken: '0'.repeat(32),
  origin: TIDES,
});

/** What Oriel reads in the file a test adds. */
const FACTS: ModelFileFacts = { architecture: 'llama', format: 'plain', contextTokens: 4096 };
/** A model from a file the person added in an earlier run. */
const ADDED: AddedModel = {
  id: 'own-0123abcd',
  name: 'Tiny Stories.gguf',
  sizeBytes: 5000,
  format: 'plain',
  contextTokens: 4096,
  origin: 'added',
};
/** The file a person picks, unless the test says another. */
const SOURCE = '/home/za/Models/Tiny Stories.gguf';
/** Where Oriel's copy of an added model is said to be. */
const copyOf = (id: string): string => `/profile/oriel/models/${id}.gguf`;

/**
 * The disk's side of the files a person adds, as the test says it is: `listed` are the models the document
 * lists, `states` where the copy of one stands (`ready` unless it says otherwise), `broken` the part that throws.
 */
function fakeOwn(
  options: {
    readonly listed?: readonly AddedModel[];
    readonly states?: Readonly<Record<string, FileState>>;
    readonly broken?: 'listed' | 'sweep' | 'files';
  } = {},
) {
  const copies = new Map<string, ReturnType<typeof fakeFiles>>();
  /** What a copy was asked for: its model, and for a file that is added now, from where and what was read in it. */
  const made: { readonly model: AddedModel; readonly adding: unknown }[] = [];
  /** The ids each tidying-up was told to keep. */
  const swept: (readonly string[])[] = [];
  /** The paths that were looked into, in that order. */
  const heads: string[] = [];
  /** What is found in a file that is looked into. */
  const found: { head: HeadRead } = { head: { kind: 'model', facts: FACTS, sizeBytes: 5000 } };
  /** The chance the next ids are made of. When it runs out, chance counts: `own-00000001`, `own-00000002`, … */
  const chances: number[][] = [];
  let counted = 0;
  const parts: OwnModelParts = {
    listed() {
      if (options.broken === 'listed') {
        throw new Error('/profile/oriel/ai.json cannot be read');
      }
      return options.listed ?? [];
    },
    sweep(listed) {
      if (options.broken === 'sweep') {
        throw new Error('/profile/oriel/models cannot be read');
      }
      swept.push(listed);
    },
    files(model, adding) {
      if (options.broken === 'files') {
        throw new Error('no place');
      }
      made.push({ model, adding });
      const copy = fakeFiles(
        adding
          ? { kind: 'copying', receivedBytes: 0 }
          : (options.states?.[model.id] ?? { kind: 'ready' }),
        copyOf(model.id),
      );
      copies.set(model.id, copy);
      return copy.make(model);
    },
    head(source) {
      heads.push(source);
      return Promise.resolve(found.head);
    },
    nameOf: (source) => source.slice(source.lastIndexOf('/') + 1),
    chance: () => Uint8Array.from(chances.shift() ?? [0, 0, 0, (counted += 1)]),
  };
  /** The copy of a model, by the model's id. */
  const copy = (id: string): ReturnType<typeof fakeFiles> => {
    const one = copies.get(id);
    if (!one) {
      throw new Error(`no copy was made for ${id}`);
    }
    return one;
  };
  return { parts, copy, made, swept, heads, found, chances };
}

/** Something a test settles when it likes. */
function held<T>(): { readonly promise: Promise<T>; resolve(value: T): void } {
  let settle: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    settle = resolve;
  });
  return { promise, resolve: (value) => settle(value) };
}

/**
 * A person at the two dialogs: the file they pick (`null`: none) and what they answer to the question, each at
 * once or when the test says.
 */
function fakeAsk(
  source: string | null | Promise<string | null> = SOURCE,
  wanted: boolean | Promise<boolean> = true,
) {
  let picks = 0;
  const questions: AddQuestion[] = [];
  const ask: AddAsk = {
    pick() {
      picks += 1;
      return Promise.resolve(source);
    },
    confirm(question) {
      questions.push(question);
      return Promise.resolve(wanted);
    },
  };
  /** `picks`: how often the file dialog was opened. */
  return { ask, questions, picks: (): number => picks };
}

function setup(
  options: {
    readonly file?: FileState;
    readonly enabled?: boolean;
    readonly memory?: number;
    readonly files?: 'none' | 'broken';
    /** The models that came with this copy, and where the file of the offered one stands. */
    readonly shipped?: readonly ShippedModel[];
    readonly shippedFile?: FileState;
    /** The catalogue, when it is to list more than the one model. */
    readonly catalogue?: readonly CatalogueModel[];
    /** What the person chose at the start. Without it the person can choose nothing. */
    readonly chosen?: string;
    /** Whether a choice can be set back to none. It can, unless this says no. */
    readonly unchoose?: false;
    /** Files of their own for some models, by id. The other models of the catalogue share `files`. */
    readonly own?: Readonly<Record<string, ReturnType<typeof fakeFiles>>>;
    /** The files a person adds. Without it none is listed, and none can be added. */
    readonly added?: ReturnType<typeof fakeOwn>;
    /** The time a load may take, when the host's parts say one. */
    readonly loadLimitMs?: number;
    /** Whether the check of translations is on. On, unless this says otherwise. */
    readonly checking?: boolean;
    /** The host's parts can tell no tab for a page: no check can run. */
    readonly noTabs?: true;
    /** The host runs the engine that answers by rule. */
    readonly scripted?: boolean;
  } = {},
) {
  const files = fakeFiles(options.file);
  const shipped = fakeFiles(options.shippedFile ?? { kind: 'checking' });
  const enabled = createStore(options.enabled ?? true);
  /** The check's switch. As the settings do (`app/services.ts`), `enabled` tells of each change of it too. */
  const checking = createStore(options.checking ?? true);
  const onSettings = (listener: (value: boolean) => void): (() => void) => {
    const stopEnabled = enabled.subscribe(listener);
    const stopChecking = checking.subscribe(() => listener(enabled.get()));
    return () => {
      stopEnabled();
      stopChecking();
    };
  };
  const chosen = createStore(options.chosen ?? '');
  /** The choices that were set back to none, as they stood then. */
  const unchosen: string[] = [];
  const unchoose = (): void => {
    unchosen.push(chosen.get());
    chosen.set('');
  };
  /** The ids of the models whose files were taken up, in that order: an added file's copy too. */
  const kept: string[] = [];
  const { added } = options;
  const keep = (from: ReturnType<typeof fakeFiles>, model: OfferedModel): ModelStore => {
    kept.push(model.id);
    return (options.own?.[model.id] ?? from).make(model);
  };
  const hosts: FakeProcess[] = [];
  /** Which host each session's pages are sent to, as it was said, oldest first. */
  const registered: (readonly [Session, number | null])[] = [];
  const timers: { readonly ms: number; readonly then: () => void; off: boolean }[] = [];
  const pages = new Map<number, CallingPage<Session>>([
    [7, { profile: 'normal', tabId: 'tab-7', tabUrl: `${TIDES}/za`, frameOrigin: TIDES }],
  ]);
  /** The tab main finds for a page's web contents, when a check is asked for. */
  const tabs = new Map<number, CheckTab<Session>>([
    [7, { profile: 'normal', tabId: 'tab-7', url: `${TIDES}/za`, private: false }],
  ]);
  const permissions = fakePermissions();
  const brokenFiles = (): ModelStore => {
    throw new Error('no place');
  };
  const ai: AiService<Session> = createAi<Session, FakeProcess>({
    totalMemory: options.memory ?? 4000,
    catalogue: options.catalogue ?? [MODEL],
    files:
      options.files === 'none'
        ? null
        : options.files === 'broken'
          ? brokenFiles
          : (model) => keep(files, model),
    ...(options.shipped
      ? { shipped: { models: options.shipped, files: (model) => keep(shipped, model) } }
      : {}),
    ...(added
      ? {
          own: {
            ...added.parts,
            files(model, adding) {
              kept.push(model.id);
              return added.parts.files(model, adding);
            },
          },
        }
      : {}),
    ...(options.chosen === undefined ? {} : { chosen }),
    ...(options.chosen === undefined || options.unchoose === false ? {} : { unchoose }),
    enabled: { get: enabled.get, subscribe: onSettings },
    checking: () => checking.get(),
    host: {
      fork: () => {
        const process = fakeProcess();
        hosts.push(process);
        return process;
      },
      register: (session, process) =>
        registered.push([session, process ? hosts.indexOf(process) : null]),
      pageOf: (from) => pages.get(from.webContentsId),
      ...(options.noTabs ? {} : { tabOf: (id: number) => tabs.get(id) }),
      ...(options.scripted === undefined ? {} : { scripted: options.scripted }),
      contentsOf: () => [7],
      now: () => 1_000_000,
      after: (ms, then) => {
        const timer = { ms, then, off: false };
        timers.push(timer);
        return () => {
          timer.off = true;
        };
      },
      ...(options.loadLimitMs === undefined ? {} : { loadLimitMs: options.loadLimitMs }),
    },
  });
  const told: unknown[] = [];
  ai.subscribe((value) => told.push(inUse(value)?.status));
  return {
    ai,
    files,
    shipped,
    enabled,
    checking,
    tabs,
    chosen,
    unchosen,
    kept,
    hosts,
    registered,
    timers,
    pages,
    permissions,
    told,
    /** The newest host says that it listens and that its engine runs. */
    async up(): Promise<FakeProcess> {
      const host = hosts.at(-1);
      host?.say({ type: 'ready' });
      host?.say({ type: 'engine', state: 'ready', device: 'metal' });
      await settle();
      if (!host) {
        throw new Error('no host was started');
      }
      return host;
    },
    /** Runs the wait that was set last. */
    wait(): number | undefined {
      const timer = timers.findLast((each) => !each.off);
      if (timer) {
        timer.off = true;
        timer.then();
      }
      return timer?.ms;
    },
    /** The time of a limit of so many milliseconds is up. `false`: nothing was counted against such a limit. */
    limit(ms: number): boolean {
      const due = timers.filter((each) => !each.off && each.ms === ms);
      for (const timer of due) {
        timer.off = true;
        timer.then();
      }
      return due.length > 0;
    },
  };
}

/** The host asks whether its engine may read the file of the model in use, and is told that it may. */
async function reads(host: FakeProcess, id = 1): Promise<void> {
  host.say({ type: 'load', id });
  await settle();
  expect(host.posted.at(-1)).toEqual({ type: 'answer', id, allowed: true });
}

const named = { path: FILE, format: 'gemma4', contextTokens: 2048 };

describe('createAi', () => {
  it('keeps the file of the model the computer is offered, and says where it stands', () => {
    const { ai, files, told } = setup({ file: { kind: 'partial', receivedBytes: 300 } });
    expect(files.made).toEqual([MODEL]);
    expect(standing(ai)).toEqual({ kind: 'partial', receivedBytes: 300 });
    files.state.set({ kind: 'downloading', receivedBytes: 500 });
    files.state.set({ kind: 'ready' });
    expect(told).toEqual([{ kind: 'downloading', receivedBytes: 500 }, { kind: 'ready' }]);
    expect(ai.get()).toEqual({
      models: [
        {
          model: {
            id: 'fieldwork-small',
            name: 'Fieldwork Small',
            publisher: 'Fieldwork',
            licence: 'Apache License 2.0',
            sizeBytes: 1000,
            origin: 'fetched',
            source: 'models.example',
            note: null,
          },
          status: { kind: 'ready' },
        },
      ],
      chosen: null,
      picked: 'fieldwork-small',
      active: 'fieldwork-small',
      canAdd: false,
    });
  });

  it('passes the person’s requests to the file, and stops it when the browser quits', () => {
    const { ai, files } = setup({ enabled: false });
    ai.download('fieldwork-small');
    ai.cancel('fieldwork-small');
    ai.remove('fieldwork-small');
    ai.close();
    expect(files.asked).toEqual(['download', 'cancel', 'remove', 'close']);
  });

  it('does nothing for a request that names no model the computer is offered', () => {
    const { ai, files, hosts } = setup({ file: { kind: 'ready' } });
    for (const id of ['fieldwork-large', '', 'FIELDWORK-SMALL', '__proto__', 'constructor']) {
      ai.download(id);
      ai.cancel(id);
      ai.remove(id);
      ai.restart(id);
    }
    expect(files.asked).toEqual([]);
    expect(hosts).toHaveLength(1);
    expect(hosts[0]?.killed).toBe(false);
  });

  it('keeps no file and starts no host for a computer offered no model', () => {
    const { ai, files, hosts } = setup({ memory: 1000 });
    expect(files.made).toEqual([]);
    expect(ai.get()).toEqual({
      models: [],
      chosen: null,
      picked: null,
      active: null,
      canAdd: false,
    });
    ai.download('fieldwork-small');
    ai.restart('fieldwork-small');
    ai.close();
    expect(files.asked).toEqual([]);
    expect(hosts).toEqual([]);
  });

  it('stays absent, with no host, when there is nowhere to keep the file', () => {
    for (const files of ['none', 'broken'] as const) {
      const { ai, hosts } = setup({ files });
      expect(standing(ai)).toEqual({ kind: 'absent' });
      expect(() => ai.download('fieldwork-small')).not.toThrow();
      expect(standing(ai)).toEqual({ kind: 'absent' });
      expect(hosts).toEqual([]);
    }
  });
});

describe('a model that came with Oriel', () => {
  const { url: _fetched, ...rest } = MODEL;
  const SHIPPED: ShippedModel = {
    ...rest,
    id: 'fieldwork-shipped',
    file: 'fieldwork-shipped.gguf',
  };
  const NOT_THE_FILE: FileState = { kind: 'failed', reason: 'mismatch', receivedBytes: 0 };

  it('is offered before one that would have to be fetched, and names no source', () => {
    const { ai, files, shipped, kept } = setup({ shipped: [SHIPPED] });
    expect(shipped.made).toEqual([SHIPPED]);
    // The model to fetch is offered as well, and its file looked after: the person may come to choose it.
    expect(files.made).toEqual([MODEL]);
    expect(kept).toEqual(['fieldwork-shipped', 'fieldwork-small']);
    expect(inUse(ai.get())).toEqual({
      model: {
        id: 'fieldwork-shipped',
        name: 'Fieldwork Small',
        publisher: 'Fieldwork',
        licence: 'Apache License 2.0',
        sizeBytes: 1000,
        origin: 'shipped',
        source: null,
        note: null,
      },
      status: { kind: 'checking' },
    });
    expect(standings(ai)).toEqual([
      ['fieldwork-shipped', 'checking'],
      ['fieldwork-small', 'absent'],
    ]);
    shipped.state.set({ kind: 'ready' });
    expect(standing(ai)).toEqual({ kind: 'ready' });
  });

  it('leaves a computer too small for it the model it can fetch', () => {
    const { ai, files, shipped } = setup({ shipped: [{ ...SHIPPED, minMemoryBytes: 8000 }] });
    expect(shipped.made).toEqual([]);
    expect(files.made).toEqual([MODEL]);
    expect(inUse(ai.get())?.model.source).toBe('models.example');
  });

  it('is offered where nothing could be fetched', () => {
    const { ai, hosts } = setup({
      shipped: [SHIPPED],
      shippedFile: { kind: 'ready' },
      files: 'none',
    });
    expect(standing(ai)).toEqual({ kind: 'ready' });
    expect(hosts).toHaveLength(1);
  });

  it('answers pages from its file once that is checked, and not before', async () => {
    const { shipped, up } = setup({ shipped: [SHIPPED] });
    const host = await up();
    expect(host.posted).toEqual([{ type: 'config', model: null }]);
    shipped.state.set({ kind: 'ready' });
    await settle();
    expect(host.posted.at(-1)).toEqual({ type: 'config', model: named });
  });

  it('is said to have stopped when its file is not the listed one, and asking again looks at the file', () => {
    const { ai, shipped } = setup({ shipped: [SHIPPED], shippedFile: NOT_THE_FILE });
    expect(standing(ai)).toEqual({ kind: 'stopped' });
    ai.restart('fieldwork-shipped');
    expect(shipped.asked).toEqual(['download']);
    shipped.state.set({ kind: 'checking' });
    expect(standing(ai)).toEqual({ kind: 'checking' });
    shipped.state.set({ kind: 'ready' });
    expect(standing(ai)).toEqual({ kind: 'ready' });
  });

  it('has its file looked at again while another model is in use, and the host is left alone', () => {
    const { ai, files, shipped, hosts } = setup({
      shipped: [SHIPPED],
      shippedFile: NOT_THE_FILE,
      file: { kind: 'ready' },
      chosen: 'fieldwork-small',
    });
    expect(standings(ai)).toEqual([
      ['fieldwork-shipped', 'stopped'],
      ['fieldwork-small', 'ready'],
    ]);
    ai.restart('fieldwork-shipped');
    expect(shipped.asked).toEqual(['download']);
    expect(files.asked).toEqual([]);
    expect(hosts).toHaveLength(1);
    expect(hosts[0]?.killed).toBe(false);
  });

  it('is never removed, and stays the person’s choice when they ask for that', () => {
    const { ai, shipped, unchosen } = setup({
      shipped: [SHIPPED],
      shippedFile: { kind: 'ready' },
      chosen: 'fieldwork-shipped',
    });
    ai.remove('fieldwork-shipped');
    expect(shipped.asked).toEqual([]);
    expect(unchosen).toEqual([]);
    expect(ai.get()).toMatchObject({ chosen: 'fieldwork-shipped', active: 'fieldwork-shipped' });
  });

  it('is the only kind whose file is looked at when the model is started again', () => {
    const { ai, files } = setup({ file: { kind: 'ready' } });
    ai.restart('fieldwork-small');
    expect(files.asked).not.toContain('download');
  });
});

describe('the model in use', () => {
  const LARGE: CatalogueModel = {
    ...MODEL,
    id: 'fieldwork-large',
    name: 'Fieldwork Large',
    file: 'fieldwork-large.gguf',
    minMemoryBytes: 3000,
    contextTokens: 4096,
  };
  /** Only the person may pick it: it is the largest, and still not Oriel's pick. */
  const ASKED: CatalogueModel = {
    ...MODEL,
    id: 'fieldwork-asked',
    name: 'Fieldwork Asked',
    file: 'fieldwork-asked.gguf',
    minMemoryBytes: 3500,
    format: 'plain',
    pick: 'chosen',
  };
  const CATALOGUE = [ASKED, LARGE, MODEL];
  const LARGE_FILE = '/profile/oriel/models/fieldwork-large.gguf';
  const ASKED_FILE = '/profile/oriel/models/fieldwork-asked.gguf';
  const large = { path: LARGE_FILE, format: 'gemma4', contextTokens: 4096 };
  const asked = { path: ASKED_FILE, format: 'plain', contextTokens: 2048 };

  /** Three models, each with a file of its own, and something to choose with. */
  function three(
    options: {
      readonly chosen?: string;
      readonly enabled?: boolean;
      readonly large?: FileState;
      readonly asked?: FileState;
      readonly small?: FileState;
    } = {},
  ) {
    const own = {
      'fieldwork-large': fakeFiles(options.large ?? { kind: 'ready' }, LARGE_FILE),
      'fieldwork-asked': fakeFiles(options.asked ?? { kind: 'ready' }, ASKED_FILE),
      'fieldwork-small': fakeFiles(options.small ?? { kind: 'ready' }),
    };
    const all = setup({
      catalogue: CATALOGUE,
      chosen: options.chosen ?? '',
      own,
      ...(options.enabled === undefined ? {} : { enabled: options.enabled }),
    });
    return { ...all, own };
  }

  it('is Oriel’s pick while the person has chosen none, and every offered model’s file is looked after', () => {
    const { ai, kept } = three();
    expect(ai.get().active).toBe('fieldwork-large');
    // The file of the model in use is taken up before the others, which follow in the catalogue's order.
    expect(kept).toEqual(['fieldwork-large', 'fieldwork-asked', 'fieldwork-small']);
  });

  it('is the model the person chose, also one that Oriel would never pick', async () => {
    const { ai, kept, up } = three({ chosen: 'fieldwork-asked' });
    expect(ai.get().active).toBe('fieldwork-asked');
    expect(kept).toEqual(['fieldwork-asked', 'fieldwork-large', 'fieldwork-small']);
    const host = await up();
    expect(host.posted).toEqual([{ type: 'config', model: asked }]);
  });

  it('is Oriel’s pick when the choice names no model this computer is offered, and the choice is set back', () => {
    for (const chosen of ['fieldwork-gone', 'FIELDWORK-LARGE', ' ', '__proto__']) {
      const all = three({ chosen });
      expect(all.ai.get(), chosen).toMatchObject({ chosen: null, active: 'fieldwork-large' });
      expect(all.unchosen, chosen).toEqual([chosen]);
      expect(all.chosen.get(), chosen).toBe('');
    }
    // A computer with too little memory for the chosen model is not offered it.
    const small = setup({ catalogue: CATALOGUE, chosen: 'fieldwork-asked', memory: 2500 });
    expect(small.ai.get().active).toBe('fieldwork-small');
    expect(small.kept).toEqual(['fieldwork-small']);
    expect(small.unchosen).toEqual(['fieldwork-asked']);
    // A choice that names an offered model stands, and so does no choice.
    expect(three({ chosen: 'fieldwork-small' }).unchosen).toEqual([]);
    expect(three().unchosen).toEqual([]);
    // Where nothing can set a choice back, one that names nothing counts as none all the same.
    const fixed = setup({ catalogue: CATALOGUE, chosen: 'fieldwork-gone', unchoose: false });
    expect(fixed.ai.get()).toMatchObject({ chosen: null, active: 'fieldwork-large' });
    expect(fixed.chosen.get()).toBe('fieldwork-gone');
  });

  it('says in the slice which model the person chose, which one Oriel picks, and which is in use', () => {
    const { ai, chosen } = three();
    expect(ai.get().models.map(({ model }) => model.id)).toEqual([
      'fieldwork-asked',
      'fieldwork-large',
      'fieldwork-small',
    ]);
    expect(ai.get()).toMatchObject({
      chosen: null,
      picked: 'fieldwork-large',
      active: 'fieldwork-large',
      canAdd: false,
    });
    chosen.set('fieldwork-asked');
    expect(ai.get()).toMatchObject({
      chosen: 'fieldwork-asked',
      picked: 'fieldwork-large',
      active: 'fieldwork-asked',
    });
    chosen.set('fieldwork-large');
    expect(ai.get()).toMatchObject({ chosen: 'fieldwork-large', active: 'fieldwork-large' });
    // Back to no choice. The model in use stays the same one, and the slice says whose choice it is now.
    chosen.set('');
    expect(ai.get()).toMatchObject({
      chosen: null,
      picked: 'fieldwork-large',
      active: 'fieldwork-large',
    });
  });

  it('is no model, and no host runs, while the computer is offered only what a person must choose', async () => {
    const { ai, chosen, hosts, up } = setup({
      catalogue: [ASKED],
      file: { kind: 'ready' },
      chosen: '',
    });
    expect(ai.get()).toMatchObject({ chosen: null, picked: null, active: null });
    expect(standings(ai)).toEqual([['fieldwork-asked', 'ready']]);
    expect(hosts).toEqual([]);
    chosen.set('fieldwork-asked');
    expect(ai.get()).toMatchObject({
      chosen: 'fieldwork-asked',
      picked: null,
      active: 'fieldwork-asked',
    });
    const host = await up();
    expect(host.posted).toEqual([{ type: 'config', model: { ...asked, path: FILE } }]);
  });

  it('changes with the choice: the host ends, and the one that starts hears of the new model alone', async () => {
    const { ai, chosen, hosts, up, registered, permissions } = three();
    ai.attach({ session: 'normal', permissions });
    const first = await up();
    expect(first.posted).toEqual([{ type: 'config', model: large }]);
    first.say({ type: 'ask', id: 1, op: 'create', caller: caller() });

    chosen.set('fieldwork-small');
    expect(ai.get().active).toBe('fieldwork-small');
    // Every conversation ends with the process that held it, and its pages are sent to nobody meanwhile.
    expect(first.killed).toBe(true);
    expect(registered.at(-1)).toEqual(['normal', null]);
    expect(hosts).toHaveLength(2);
    const second = await up();
    expect(second.posted).toEqual([{ type: 'config', model: named }]);
    expect(registered.at(-1)).toEqual(['normal', 1]);
    // The question the first host asked is nobody's now.
    permissions.questions[0]?.('allow');
    await settle();
    expect(first.posted).toEqual([{ type: 'config', model: large }]);
    expect(second.posted).toEqual([{ type: 'config', model: named }]);

    // Back to no choice: Oriel's pick again, and a third host.
    chosen.set('');
    expect(ai.get().active).toBe('fieldwork-large');
    expect(second.killed).toBe(true);
    const third = await up();
    expect(third.posted).toEqual([{ type: 'config', model: large }]);
    expect(hosts).toHaveLength(3);
  });

  it('stays, with its host, when the choice changes to what is in use already', async () => {
    const { ai, chosen, unchosen, hosts, up } = three();
    const host = await up();
    // Oriel's pick, now chosen by name, and then a name that counts as none.
    chosen.set('fieldwork-large');
    chosen.set('fieldwork-gone');
    // A choice that names nothing is set back when it is made later, as it is when it is found at the start.
    expect(unchosen).toEqual(['fieldwork-gone']);
    expect(chosen.get()).toBe('');
    expect(ai.get()).toMatchObject({ chosen: null, active: 'fieldwork-large' });
    chosen.set('');
    await settle();
    expect(hosts).toHaveLength(1);
    expect(host.killed).toBe(false);
    expect(host.posted).toEqual([{ type: 'config', model: large }]);
  });

  it('changes without a host while the feature is off, and the host that starts later hears of it', async () => {
    const { ai, chosen, enabled, hosts, up } = three({ enabled: false });
    chosen.set('fieldwork-asked');
    expect(ai.get().active).toBe('fieldwork-asked');
    expect(hosts).toEqual([]);
    enabled.set(true);
    const host = await up();
    expect(host.posted).toEqual([{ type: 'config', model: asked }]);
  });

  it('says where every model’s file stands, and tells the host of the file of the model in use alone', async () => {
    const { ai, own, up } = three({ small: { kind: 'absent' } });
    const host = await up();
    host.posted.length = 0;
    expect(standings(ai)).toEqual([
      ['fieldwork-asked', 'ready'],
      ['fieldwork-large', 'ready'],
      ['fieldwork-small', 'absent'],
    ]);
    // A model that is not in use is fetched and checked meanwhile, and the slice follows it.
    const small = (): unknown => ai.get().models[2]?.status;
    own['fieldwork-small'].state.set({ kind: 'waiting', receivedBytes: 0 });
    expect(small()).toEqual({ kind: 'waiting', receivedBytes: 0 });
    own['fieldwork-small'].state.set({ kind: 'downloading', receivedBytes: 10 });
    expect(small()).toEqual({ kind: 'downloading', receivedBytes: 10 });
    own['fieldwork-small'].state.set({ kind: 'checking' });
    expect(small()).toEqual({ kind: 'checking' });
    own['fieldwork-small'].state.set({ kind: 'ready' });
    own['fieldwork-asked'].state.set({ kind: 'absent' });
    await settle();
    expect(host.posted).toEqual([]);
    expect(standings(ai)).toEqual([
      ['fieldwork-asked', 'absent'],
      ['fieldwork-large', 'ready'],
      ['fieldwork-small', 'ready'],
    ]);
    // The file of the model in use is the host's business.
    own['fieldwork-large'].state.set({ kind: 'absent' });
    await settle();
    expect(host.posted).toEqual([{ type: 'config', model: null }]);
    expect(standing(ai)).toEqual({ kind: 'absent' });
  });

  it('goes by the new model’s file from the change on', async () => {
    const { ai, chosen, own, up } = three({ small: { kind: 'absent' } });
    await up();
    chosen.set('fieldwork-small');
    expect(standing(ai)).toEqual({ kind: 'absent' });
    const host = await up();
    expect(host.posted).toEqual([{ type: 'config', model: null }]);
    // The file of the model before is nobody's business any more.
    own['fieldwork-large'].state.set({ kind: 'absent' });
    await settle();
    expect(host.posted).toHaveLength(1);
    own['fieldwork-small'].state.set({ kind: 'ready' });
    await settle();
    expect(host.posted.at(-1)).toEqual({ type: 'config', model: named });
    expect(host.posted).toHaveLength(2);
  });

  it('drops what a look at the file of the model before finds out', async () => {
    for (const found of [true, false]) {
      const { chosen, own, up } = three();
      let finish: (ok: boolean) => void = () => undefined;
      own['fieldwork-large'].disk.confirm = () =>
        new Promise((resolve) => {
          finish = resolve;
        });
      const first = await up();
      expect(first.posted).toEqual([]);
      chosen.set('fieldwork-small');
      const second = await up();
      expect(second.posted).toEqual([{ type: 'config', model: named }]);
      finish(found);
      await settle();
      expect(first.posted, String(found)).toEqual([]);
      expect(second.posted, String(found)).toEqual([{ type: 'config', model: named }]);
    }
  });

  it('answers no engine’s question about the file of the model before', async () => {
    const { chosen, own, up } = three();
    const first = await up();
    first.posted.length = 0;
    const looks: ((ok: boolean) => void)[] = [];
    own['fieldwork-large'].disk.confirm = () => new Promise((resolve) => looks.push(resolve));
    first.say({ type: 'load', id: 1 });
    chosen.set('fieldwork-small');
    const second = await up();
    looks[0]?.(true);
    await settle();
    expect(first.posted).toEqual([]);
    expect(second.posted).toEqual([{ type: 'config', model: named }]);
  });

  it('takes each request to the file of the model it names, whichever is in use, and lets go of every file when the browser quits', () => {
    const { ai, chosen, own } = three({ enabled: false });
    ai.download('fieldwork-small');
    ai.cancel('fieldwork-asked');
    chosen.set('fieldwork-small');
    ai.download('fieldwork-large');
    ai.remove('fieldwork-asked');
    ai.close();
    expect(own['fieldwork-large'].asked).toEqual(['download', 'close']);
    expect(own['fieldwork-small'].asked).toEqual(['download', 'close']);
    expect(own['fieldwork-asked'].asked).toEqual(['cancel', 'remove', 'close']);
    // The choice is nobody's business after that.
    chosen.set('fieldwork-asked');
    expect(ai.get().active).toBe('fieldwork-small');
  });

  it('goes back to Oriel’s pick when the file of the chosen model is removed', async () => {
    const { ai, chosen, unchosen, own, hosts, up } = three({ chosen: 'fieldwork-asked' });
    const first = await up();
    // What the host had to know of the file was asked when it started.
    own['fieldwork-asked'].asked.length = 0;
    // Another model's file goes: the choice stands, and so does the host.
    ai.remove('fieldwork-small');
    expect(own['fieldwork-small'].asked).toEqual(['remove']);
    expect(unchosen).toEqual([]);
    expect(first.killed).toBe(false);

    ai.remove('fieldwork-asked');
    expect(own['fieldwork-asked'].asked).toEqual(['remove']);
    expect(unchosen).toEqual(['fieldwork-asked']);
    expect(chosen.get()).toBe('');
    expect(ai.get()).toMatchObject({
      chosen: null,
      picked: 'fieldwork-large',
      active: 'fieldwork-large',
    });
    // Another model is in use now, so another host answers.
    expect(first.killed).toBe(true);
    const second = await up();
    expect(second.posted).toEqual([{ type: 'config', model: large }]);
    expect(hosts).toHaveLength(2);
  });

  it('has the chosen model’s file deleted only once the host that may have it open has ended', async () => {
    const { ai, own, up } = three({ chosen: 'fieldwork-asked' });
    const first = await up();
    await reads(first);
    ai.remove('fieldwork-asked');
    // The choice is set back and another model is in use: the host that read the file is told to end.
    expect(first.killed).toBe(true);
    const [freed] = own['fieldwork-asked'].freed;
    expect(await isOver(freed)).toBe(false);
    // What the host in its place lets go of is not that file.
    const second = await up();
    second.say({ type: 'phase', phase: 'unload', done: true });
    expect(await isOver(freed)).toBe(false);
    first.exit();
    expect(await isOver(freed)).toBe(true);
  });

  it('has another model’s file deleted at once, whatever the host has open of the model in use', async () => {
    const { ai, own, up } = three();
    const host = await up();
    await reads(host);
    ai.remove('fieldwork-small');
    expect(await isOver(own['fieldwork-small'].freed[0])).toBe(true);
    ai.remove('fieldwork-large');
    expect(await isOver(own['fieldwork-large'].freed[0])).toBe(false);
  });

  it('stays Oriel’s pick when that model’s file is removed: there is no choice to set back', async () => {
    const { ai, unchosen, own, hosts, up } = three();
    await up();
    own['fieldwork-large'].asked.length = 0;
    ai.remove('fieldwork-large');
    expect(own['fieldwork-large'].asked).toEqual(['remove']);
    expect(unchosen).toEqual([]);
    expect(ai.get().active).toBe('fieldwork-large');
    expect(hosts).toHaveLength(1);
  });

  it('is the only model whose host a request to start again touches', async () => {
    const { ai, hosts, up } = three();
    const first = await up();
    ai.restart('fieldwork-small');
    ai.restart('fieldwork-asked');
    expect(hosts).toHaveLength(1);
    expect(first.killed).toBe(false);
    ai.restart('fieldwork-large');
    expect(first.killed).toBe(true);
    expect(hosts).toHaveLength(2);
  });

  it('is the only model said to have stopped, while an engine that cannot run here is said of every one', async () => {
    const stopped = three();
    (await stopped.up()).say({ type: 'engine', state: 'failed', problem: 'model' });
    expect(standings(stopped.ai)).toEqual([
      ['fieldwork-asked', 'ready'],
      ['fieldwork-large', 'stopped'],
      ['fieldwork-small', 'ready'],
    ]);

    const unusable = three();
    unusable.hosts[0]?.say({ type: 'ready' });
    unusable.hosts[0]?.say({ type: 'engine', state: 'failed', problem: 'native' });
    expect(standings(unusable.ai)).toEqual([
      ['fieldwork-asked', 'unusable'],
      ['fieldwork-large', 'unusable'],
      ['fieldwork-small', 'unusable'],
    ]);
  });

  it('has no host while the chosen model has no place on the disk, and one again when another is chosen', async () => {
    const files = fakeFiles({ kind: 'ready' });
    const chosen = createStore('fieldwork-asked');
    const hosts: FakeProcess[] = [];
    const ai = createAi<Session, FakeProcess>({
      totalMemory: 4000,
      catalogue: CATALOGUE,
      files: (model) => {
        if (model.id === 'fieldwork-asked') {
          throw new Error('no place');
        }
        return files.make(model);
      },
      chosen,
      enabled: createStore(true),
      host: {
        fork: () => {
          const process = fakeProcess();
          hosts.push(process);
          return process;
        },
        register: () => undefined,
        pageOf: () => undefined,
        contentsOf: () => [],
        now: () => 0,
        after: () => () => undefined,
      },
    });
    expect(ai.get()).toMatchObject({ chosen: 'fieldwork-asked', active: 'fieldwork-asked' });
    expect(standing(ai)).toEqual({ kind: 'absent' });
    expect(hosts).toEqual([]);
    chosen.set('fieldwork-small');
    expect(hosts).toHaveLength(1);
    expect(standing(ai)).toEqual({ kind: 'ready' });
    chosen.set('fieldwork-asked');
    expect(hosts[0]?.killed).toBe(true);
    expect(hosts).toHaveLength(1);
    ai.close();
  });

  it('is started again with the new model after the engine had stopped with the one before', async () => {
    const { ai, chosen, hosts, up } = three();
    const host = await up();
    host.say({ type: 'engine', state: 'failed', problem: 'model' });
    expect(standing(ai)).toEqual({ kind: 'stopped' });
    chosen.set('fieldwork-small');
    expect(hosts).toHaveLength(2);
    const second = await up();
    expect(second.posted).toEqual([{ type: 'config', model: named }]);
    expect(standing(ai)).toEqual({ kind: 'ready' });
  });
});

describe('a model file the person added', () => {
  const OTHER: AddedModel = {
    ...ADDED,
    id: 'own-89ef4567',
    name: 'Second.gguf',
    format: 'chatml',
    contextTokens: 8192,
  };
  /** As many added files as a person may have. */
  const EIGHT: readonly AddedModel[] = Array.from({ length: MAX_ADDED }, (_, at) => ({
    ...ADDED,
    id: `own-0000000${at}`,
    name: `File ${at}.gguf`,
  }));
  /** An added model as the slice has it: its name and its size, and nothing a file could claim. */
  const described = (model: AddedModel): AiModelState['model'] => ({
    id: model.id,
    name: model.name,
    publisher: '',
    licence: '',
    sizeBytes: model.sizeBytes,
    origin: 'added',
    source: null,
    note: null,
  });
  const told = (model: AddedModel) => ({
    path: copyOf(model.id),
    format: model.format,
    contextTokens: model.contextTokens,
  });
  const NO_ROOM = 'ai:add-file: no file can be added here';
  /** The engine's own code cannot run on this computer. */
  const breakEngine = (host: FakeProcess | undefined): void => {
    host?.say({ type: 'ready' });
    host?.say({ type: 'engine', state: 'failed', problem: 'native' });
  };

  it('is listed after the models the computer is offered, with where its copy stands', () => {
    const own = fakeOwn({ listed: [ADDED, OTHER], states: { [OTHER.id]: { kind: 'checking' } } });
    const { ai, kept } = setup({ added: own });
    expect(ai.get().models.slice(1)).toEqual([
      { model: described(ADDED), status: { kind: 'ready' } },
      { model: described(OTHER), status: { kind: 'checking' } },
    ]);
    // It is the person's alone to choose: Oriel's pick, and so the model in use, is one of Oriel's own.
    expect(ai.get()).toMatchObject({
      chosen: null,
      picked: 'fieldwork-small',
      active: 'fieldwork-small',
    });
    expect(kept).toEqual(['fieldwork-small', ADDED.id, OTHER.id]);
    expect(own.made).toEqual([
      { model: ADDED, adding: undefined },
      { model: OTHER, adding: undefined },
    ]);
    // What an earlier run left of copies that are no model's goes. These two are kept.
    expect(own.swept).toEqual([[ADDED.id, OTHER.id]]);

    own.copy(OTHER.id).state.set({ kind: 'ready' });
    expect(standings(ai)).toEqual([
      ['fieldwork-small', 'absent'],
      [ADDED.id, 'ready'],
      [OTHER.id, 'ready'],
    ]);
  });

  it('has its copy taken up first when it is the model in use', () => {
    const own = fakeOwn({ listed: [ADDED, OTHER] });
    const { ai, kept } = setup({ added: own, chosen: OTHER.id });
    expect(ai.get()).toMatchObject({
      chosen: OTHER.id,
      picked: 'fieldwork-small',
      active: OTHER.id,
    });
    expect(kept).toEqual([OTHER.id, 'fieldwork-small', ADDED.id]);
  });

  it('answers pages once the person chose it and its copy is checked, and not before', async () => {
    const own = fakeOwn({ listed: [OTHER], states: { [OTHER.id]: { kind: 'checking' } } });
    const { up } = setup({ added: own, file: { kind: 'ready' }, chosen: OTHER.id });
    const host = await up();
    expect(host.posted).toEqual([{ type: 'config', model: null }]);
    own.copy(OTHER.id).state.set({ kind: 'ready' });
    await settle();
    // The host writes turns for it as main read in its header, and is told Oriel's copy, never the person's file.
    expect(host.posted.at(-1)).toEqual({ type: 'config', model: told(OTHER) });
  });

  it('is all that a computer too small for Oriel’s models can use, once the person chose it', async () => {
    const own = fakeOwn({ listed: [ADDED] });
    const { ai, hosts, chosen, up } = setup({ added: own, memory: 1000, chosen: '' });
    expect(standings(ai)).toEqual([[ADDED.id, 'ready']]);
    expect(ai.get()).toMatchObject({ chosen: null, picked: null, active: null });
    expect(hosts).toEqual([]);

    chosen.set(ADDED.id);
    expect(ai.get()).toMatchObject({ chosen: ADDED.id, picked: null, active: ADDED.id });
    const host = await up();
    expect(host.posted).toEqual([{ type: 'config', model: told(ADDED) }]);
  });

  it('is nobody’s choice any more when the list does not have it', () => {
    const { ai, unchosen } = setup({ added: fakeOwn({ listed: [OTHER] }), chosen: ADDED.id });
    expect(unchosen).toEqual([ADDED.id]);
    expect(ai.get()).toMatchObject({ chosen: null, active: 'fieldwork-small' });
  });

  it('can be added where there is somewhere to keep it, while the list has room and the engine can run', () => {
    expect(setup().ai.get().canAdd).toBe(false);
    expect(setup({ added: fakeOwn() }).ai.get().canAdd).toBe(true);
    // None of Oriel's own models has to be offered for that, and none has to have a place.
    expect(setup({ added: fakeOwn(), memory: 1000, files: 'none' }).ai.get().canAdd).toBe(true);

    const full = setup({ added: fakeOwn({ listed: EIGHT }) });
    expect(full.ai.get().canAdd).toBe(false);
    full.ai.remove('own-00000003');
    expect(full.ai.get().canAdd).toBe(true);

    const broken = setup({ added: fakeOwn() });
    breakEngine(broken.hosts[0]);
    expect(broken.ai.get().canAdd).toBe(false);
  });

  it('is added when the person picks its file and says yes: listed at once, while its copy is made', async () => {
    const own = fakeOwn();
    const { ai } = setup({ added: own });
    const person = fakeAsk();
    await expect(ai.addFile(person.ask)).resolves.toEqual({ kind: 'added', id: 'own-00000001' });
    // The file was looked into before the person was asked, and the question says what was found in it.
    expect(own.heads).toEqual([SOURCE]);
    expect(person.picks()).toBe(1);
    expect(person.questions).toEqual([
      addQuestion({ name: 'Tiny Stories.gguf', facts: FACTS, sizeBytes: 5000 }),
    ]);
    const model: AddedModel = { ...ADDED, id: 'own-00000001' };
    expect(own.made).toEqual([{ model, adding: { source: SOURCE, facts: FACTS } }]);
    expect(ai.get().models.at(-1)).toEqual({
      model: described(model),
      status: { kind: 'copying', receivedBytes: 0 },
    });
    // Where the file is stays in the main process.
    expect(JSON.stringify(ai.get())).not.toContain('/home/za');

    const copy = own.copy(model.id);
    copy.state.set({ kind: 'copying', receivedBytes: 2500 });
    expect(ai.get().models.at(-1)?.status).toEqual({ kind: 'copying', receivedBytes: 2500 });
    copy.state.set({ kind: 'checking' });
    copy.state.set({ kind: 'ready' });
    expect(standings(ai)).toEqual([
      ['fieldwork-small', 'absent'],
      [model.id, 'ready'],
    ]);
    // Adding a file chooses nothing.
    expect(ai.get()).toMatchObject({ chosen: null, active: 'fieldwork-small', canAdd: true });
  });

  it('answers pages when it was chosen while its copy was still made, once that is checked', async () => {
    const own = fakeOwn();
    const { ai, chosen, up } = setup({ added: own, file: { kind: 'ready' }, chosen: '' });
    await up();
    // What the model is run with is what was read in its file, and nothing else.
    const facts: ModelFileFacts = { architecture: 'qwen35', format: 'chatml', contextTokens: 8192 };
    own.found.head = { kind: 'model', facts, sizeBytes: 7000 };
    await ai.addFile(fakeAsk('/home/za/Models/Qwen.gguf').ask);
    const model: AddedModel = {
      id: 'own-00000001',
      name: 'Qwen.gguf',
      sizeBytes: 7000,
      format: 'chatml',
      contextTokens: 8192,
      origin: 'added',
    };
    expect(own.made).toEqual([{ model, adding: { source: '/home/za/Models/Qwen.gguf', facts } }]);

    chosen.set(model.id);
    const host = await up();
    expect(host.posted).toEqual([{ type: 'config', model: null }]);
    own.copy(model.id).state.set({ kind: 'ready' });
    await settle();
    expect(host.posted.at(-1)).toEqual({ type: 'config', model: told(model) });
  });

  it('is listed under its file’s name, with a number when the list has that name, an offered model’s too', async () => {
    const own = fakeOwn({ listed: [ADDED] });
    const { ai } = setup({ added: own });
    /** The name a file from `source` is asked about, and then listed under. */
    const names = async (source: string): Promise<readonly (string | undefined)[]> => {
      const person = fakeAsk(source);
      await ai.addFile(person.ask);
      return [person.questions[0]?.message, ai.get().models.at(-1)?.model.name];
    };
    expect(await names('/elsewhere/tiny stories.gguf')).toEqual([
      'Add “tiny stories.gguf (2)” as a model?',
      'tiny stories.gguf (2)',
    ]);
    expect(await names('/third/Tiny Stories.gguf')).toEqual([
      'Add “Tiny Stories.gguf (3)” as a model?',
      'Tiny Stories.gguf (3)',
    ]);
    expect(await names('/home/za/FIELDWORK SMALL')).toEqual([
      'Add “FIELDWORK SMALL (2)” as a model?',
      'FIELDWORK SMALL (2)',
    ]);
    expect(await names('/home/za/Fresh.gguf')).toEqual([
      'Add “Fresh.gguf” as a model?',
      'Fresh.gguf',
    ]);
  });

  it('is not added when the person picks no file, or says no to the question', async () => {
    const own = fakeOwn();
    const { ai } = setup({ added: own });
    const none = fakeAsk(null);
    await expect(ai.addFile(none.ask)).resolves.toEqual({ kind: 'cancelled' });
    expect(own.heads).toEqual([]);
    expect(none.questions).toEqual([]);

    const no = fakeAsk(SOURCE, false);
    await expect(ai.addFile(no.ask)).resolves.toEqual({ kind: 'cancelled' });
    expect(no.questions).toHaveLength(1);
    expect(own.made).toEqual([]);
    expect(standings(ai)).toEqual([['fieldwork-small', 'absent']]);
  });

  it('is refused, and nothing is asked, when its file is not a model Oriel runs', async () => {
    const own = fakeOwn();
    const { ai } = setup({ added: own });
    for (const reason of [
      'unreadable',
      'not-a-model',
      'split',
      'not-chat',
      'unknown',
      'too-large',
    ] as const) {
      own.found.head = { kind: 'refused', reason };
      const person = fakeAsk();
      await expect(ai.addFile(person.ask)).resolves.toEqual({ kind: 'refused', reason });
      expect(person.questions).toEqual([]);
    }
    expect(own.made).toEqual([]);
    expect(standings(ai)).toEqual([['fieldwork-small', 'absent']]);
  });

  it('is added one at a time: while one file’s dialogs are open, a second one opens none', async () => {
    const own = fakeOwn();
    const { ai } = setup({ added: own });
    const picking = held<string | null>();
    const answering = held<boolean>();
    const first = fakeAsk(picking.promise, answering.promise);
    const adding = ai.addFile(first.ask);
    const second = fakeAsk();
    const busy = { kind: 'refused', reason: 'busy' };
    // The file dialog is open.
    await expect(ai.addFile(second.ask)).resolves.toEqual(busy);
    picking.resolve(SOURCE);
    await settle();
    // The question is.
    expect(first.questions).toHaveLength(1);
    await expect(ai.addFile(second.ask)).resolves.toEqual(busy);
    expect(second.picks()).toBe(0);
    expect(own.heads).toEqual([SOURCE]);

    answering.resolve(false);
    await expect(adding).resolves.toEqual({ kind: 'cancelled' });
    await expect(ai.addFile(second.ask)).resolves.toEqual({ kind: 'added', id: 'own-00000001' });
    // A file whose copy is being made holds nobody up.
    await expect(ai.addFile(fakeAsk('/home/za/Next.gguf').ask)).resolves.toEqual({
      kind: 'added',
      id: 'own-00000002',
    });
  });

  it('can be added after an add that failed', async () => {
    const { ai } = setup({ added: fakeOwn() });
    const gone: AddAsk = {
      pick: () => Promise.reject(new Error('the window is gone')),
      confirm: () => Promise.resolve(true),
    };
    await expect(ai.addFile(gone)).rejects.toThrow('the window is gone');
    await expect(ai.addFile(fakeAsk().ask)).resolves.toEqual({ kind: 'added', id: 'own-00000001' });
  });

  it('cannot be added where no file can be: the request fails, and no dialog opens', async () => {
    const person = fakeAsk();
    await expect(setup().ai.addFile(person.ask)).rejects.toThrow(NO_ROOM);
    const full = setup({ added: fakeOwn({ listed: EIGHT }) });
    await expect(full.ai.addFile(person.ask)).rejects.toThrow(NO_ROOM);
    const broken = setup({ added: fakeOwn() });
    breakEngine(broken.hosts[0]);
    await expect(broken.ai.addFile(person.ask)).rejects.toThrow(NO_ROOM);
    const quit = setup({ added: fakeOwn() });
    quit.ai.close();
    await expect(quit.ai.addFile(person.ask)).rejects.toThrow(NO_ROOM);
    expect(person.picks()).toBe(0);
  });

  it('is not added when it could not be any more by the time the person said yes', async () => {
    const own = fakeOwn();
    const { ai, hosts } = setup({ added: own });
    const answering = held<boolean>();
    const adding = ai.addFile(fakeAsk(SOURCE, answering.promise).ask);
    await settle();
    // The question is open for as long as the person likes. Meanwhile the engine turns out not to run here.
    breakEngine(hosts[0]);
    answering.resolve(true);
    await expect(adding).resolves.toEqual({ kind: 'cancelled' });
    expect(own.made).toEqual([]);

    const quitting = fakeOwn();
    const quit = setup({ added: quitting });
    const late = held<boolean>();
    const added = quit.ai.addFile(fakeAsk(SOURCE, late.promise).ask);
    await settle();
    quit.ai.close();
    late.resolve(true);
    await expect(added).resolves.toEqual({ kind: 'cancelled' });
    expect(quitting.made).toEqual([]);
  });

  it('gets an id that no model here has', async () => {
    const own = fakeOwn({ listed: [ADDED] });
    const { ai } = setup({ added: own });
    // Chance comes up with the listed model's id twice, and then with another.
    const taken = [0x01, 0x23, 0xab, 0xcd];
    own.chances.push(taken, taken, [0x7f, 0x00, 0xff, 0x10]);
    await expect(ai.addFile(fakeAsk().ask)).resolves.toEqual({ kind: 'added', id: 'own-7f00ff10' });
    expect(standings(ai).map(([id]) => id)).toEqual(['fieldwork-small', ADDED.id, 'own-7f00ff10']);
  });

  it('is not added when chance finds no id for it in eight tries, and the next file can be', async () => {
    const own = fakeOwn({ listed: [ADDED] });
    const { ai } = setup({ added: own });
    const taken = [0x01, 0x23, 0xab, 0xcd];
    own.chances.push(...Array.from({ length: 9 }, () => taken));
    await expect(ai.addFile(fakeAsk().ask)).rejects.toThrow('ai:add-file: no id is free');
    expect(own.chances).toHaveLength(1);
    expect(own.made).toEqual([{ model: ADDED, adding: undefined }]);
    expect(standings(ai)).toEqual([
      ['fieldwork-small', 'absent'],
      [ADDED.id, 'ready'],
    ]);
    own.chances.length = 0;
    await expect(ai.addFile(fakeAsk().ask)).resolves.toEqual({ kind: 'added', id: 'own-00000001' });
  });

  it('is not listed when nothing can look after its copy', async () => {
    const own = fakeOwn({ broken: 'files' });
    const { ai } = setup({ added: own });
    await expect(ai.addFile(fakeAsk().ask)).rejects.toThrow('no place');
    expect(standings(ai)).toEqual([['fieldwork-small', 'absent']]);
    // The next one is looked into all the same.
    await expect(ai.addFile(fakeAsk().ask)).rejects.toThrow('no place');
    expect(own.heads).toEqual([SOURCE, SOURCE]);
  });

  it('leaves the list at once when it is removed, and its copy is deleted', () => {
    const own = fakeOwn({ listed: [ADDED, OTHER] });
    const { ai, hosts, unchosen } = setup({ added: own, file: { kind: 'ready' }, chosen: '' });
    const copy = own.copy(ADDED.id);
    expect(copy.heard()).toBe(1);
    ai.remove(ADDED.id);
    expect(standings(ai)).toEqual([
      ['fieldwork-small', 'ready'],
      [OTHER.id, 'ready'],
    ]);
    expect(copy.asked).toEqual(['remove']);
    // Whatever becomes of the copy from now on is nobody's news.
    expect(copy.heard()).toBe(0);
    // It was not the model in use: the host and the choice are as they were.
    expect(hosts).toHaveLength(1);
    expect(hosts[0]?.killed).toBe(false);
    expect(unchosen).toEqual([]);

    // Its id names nothing any more.
    ai.remove(ADDED.id);
    ai.cancel(ADDED.id);
    ai.restart(ADDED.id);
    ai.download(ADDED.id);
    expect(copy.asked).toEqual(['remove']);
    expect(own.copy(OTHER.id).asked).toEqual([]);
    expect(hosts).toHaveLength(1);
  });

  it('gives its place to Oriel’s pick when it was the model in use, and its host ends before the copy goes', async () => {
    const own = fakeOwn({ listed: [ADDED] });
    const { ai, hosts, chosen, unchosen, up } = setup({
      added: own,
      file: { kind: 'ready' },
      chosen: ADDED.id,
    });
    const first = await up();
    expect(first.posted).toEqual([{ type: 'config', model: told(ADDED) }]);
    const copy = own.copy(ADDED.id);
    copy.asked.length = 0;
    /** Whether the host that may hold the file had ended when the copy was to be deleted. */
    const ended: boolean[] = [];
    copy.when.removed = () => ended.push(first.killed);
    ai.remove(ADDED.id);
    expect(copy.asked).toEqual(['remove']);
    expect(ended).toEqual([true]);
    expect(unchosen).toEqual([ADDED.id]);
    expect(chosen.get()).toBe('');
    // Told to end is not ended: the copy is deleted once the host has gone, which never read it for all that
    // anybody here knows, and may have.
    expect(await isOver(copy.freed[0])).toBe(false);
    first.exit();
    expect(await isOver(copy.freed[0])).toBe(true);
    expect(ai.get()).toMatchObject({
      chosen: null,
      picked: 'fieldwork-small',
      active: 'fieldwork-small',
    });
    expect(standings(ai)).toEqual([['fieldwork-small', 'ready']]);
    const second = await up();
    expect(second.posted).toEqual([{ type: 'config', model: named }]);
    expect(hosts).toHaveLength(2);
  });

  it('gives its place to Oriel’s pick also where a choice cannot be set back', async () => {
    const own = fakeOwn({ listed: [ADDED] });
    const { ai, hosts, up } = setup({
      added: own,
      file: { kind: 'ready' },
      chosen: ADDED.id,
      unchoose: false,
    });
    const first = await up();
    ai.remove(ADDED.id);
    expect(first.killed).toBe(true);
    expect(ai.get()).toMatchObject({ chosen: null, active: 'fieldwork-small' });
    const second = await up();
    expect(second.posted).toEqual([{ type: 'config', model: named }]);
    expect(hosts).toHaveLength(2);
  });

  it('leaves the list when its copy is stopped while it is made, and at no other time', async () => {
    const own = fakeOwn({ listed: [ADDED] });
    const { ai } = setup({ added: own });
    // A copy that is whole is not stopped.
    ai.cancel(ADDED.id);
    expect(own.copy(ADDED.id).asked).toEqual([]);

    await ai.addFile(fakeAsk('/home/za/New.gguf').ask);
    const copy = own.copy('own-00000001');
    // Nor is one that is being checked.
    copy.state.set({ kind: 'checking' });
    ai.cancel('own-00000001');
    expect(copy.asked).toEqual([]);
    expect(standings(ai).at(-1)).toEqual(['own-00000001', 'checking']);

    copy.state.set({ kind: 'copying', receivedBytes: 100 });
    ai.cancel('own-00000001');
    // Nothing is kept of a copy that was stopped.
    expect(copy.asked).toEqual(['remove']);
    expect(copy.heard()).toBe(0);
    expect(standings(ai)).toEqual([
      ['fieldwork-small', 'absent'],
      [ADDED.id, 'ready'],
    ]);
  });

  it('has its host started again when it is the model in use, and nothing is asked of its copy', async () => {
    const own = fakeOwn({ listed: [ADDED, OTHER] });
    const { ai, hosts, up } = setup({ added: own, file: { kind: 'ready' }, chosen: ADDED.id });
    const first = await up();
    own.copy(ADDED.id).asked.length = 0;
    ai.restart(OTHER.id);
    expect(hosts).toHaveLength(1);
    expect(first.killed).toBe(false);

    ai.restart(ADDED.id);
    expect(first.killed).toBe(true);
    expect(hosts).toHaveLength(2);
    // There is nowhere to get an added file from again, so nothing is asked of either copy.
    expect(own.copy(ADDED.id).asked).toEqual([]);
    expect(own.copy(OTHER.id).asked).toEqual([]);
  });

  it('is listed as absent when nothing can look after its copy', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const { ai } = setup({ added: fakeOwn({ listed: [ADDED], broken: 'files' }) });
      expect(standings(ai)).toEqual([
        ['fieldwork-small', 'absent'],
        [ADDED.id, 'absent'],
      ]);
      ai.remove(ADDED.id);
      expect(standings(ai)).toEqual([['fieldwork-small', 'absent']]);
    } finally {
      logged.mockRestore();
    }
  });

  it('is not listed when the list of added files cannot be read, and no copy is tidied away', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const own = fakeOwn({ listed: [ADDED], broken: 'listed' });
      const { ai } = setup({ added: own, file: { kind: 'ready' } });
      // Oriel's own models are as ever.
      expect(standings(ai)).toEqual([['fieldwork-small', 'ready']]);
      // Nobody knows which copies are a model's, so none is taken for one that is nobody's.
      expect(own.swept).toEqual([]);
      // What is logged says nothing of where the list is.
      expect(logged.mock.calls).toEqual([
        ['Oriel: the model files that were added could not be looked at.'],
      ]);
    } finally {
      logged.mockRestore();
    }
  });

  it('is listed all the same when tidying up after added files fails', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const { ai } = setup({ added: fakeOwn({ listed: [ADDED], broken: 'sweep' }) });
      expect(standings(ai)).toEqual([
        ['fieldwork-small', 'absent'],
        [ADDED.id, 'ready'],
      ]);
      expect(logged.mock.calls).toEqual([
        ['Oriel: the model files that were added could not be looked at.'],
      ]);
    } finally {
      logged.mockRestore();
    }
  });

  it('is let go of when the browser quits, unless it was removed: what deletes its copy is left to finish', () => {
    const own = fakeOwn({ listed: [ADDED, OTHER] });
    const { ai } = setup({ added: own, enabled: false });
    ai.remove(ADDED.id);
    ai.close();
    expect(own.copy(ADDED.id).asked).toEqual(['remove']);
    expect(own.copy(OTHER.id).asked).toEqual(['close']);
    expect(own.copy(OTHER.id).heard()).toBe(0);
  });
});

describe('the host', () => {
  it('runs while the feature is switched on, and ends when it is switched off', async () => {
    const { enabled, hosts, up, registered, ai } = setup({ enabled: false });
    ai.attach({ session: 'normal', permissions: fakePermissions() });
    expect(hosts).toEqual([]);
    enabled.set(true);
    expect(hosts).toHaveLength(1);
    await up();
    expect(registered).toEqual([['normal', 0]]);

    enabled.set(false);
    expect(hosts[0]?.killed).toBe(true);
    expect(registered).toEqual([
      ['normal', 0],
      ['normal', null],
    ]);
    // On again: another process.
    enabled.set(true);
    expect(hosts).toHaveLength(2);
  });

  it('is sent a profile’s pages from when it listens, or from when the profile starts', async () => {
    const { ai, up, registered } = setup();
    ai.attach({ session: 'normal', permissions: fakePermissions() });
    // Nobody listens yet.
    expect(registered).toEqual([]);
    await up();
    ai.attach({ session: 'private', permissions: fakePermissions() });
    expect(registered).toEqual([
      ['normal', 0],
      ['private', 0],
    ]);
    ai.detach('private');
    ai.detach('private');
    expect(registered.at(-1)).toEqual(['private', null]);
    expect(registered).toHaveLength(3);
  });

  it('is told of the model once the file is ready, after the file was looked at again', async () => {
    const { files, up } = setup({ file: { kind: 'ready' } });
    const host = await up();
    expect(files.asked).toEqual(['confirm']);
    expect(host.posted).toEqual([{ type: 'config', model: named }]);
  });

  it('is told of no model until the file is ready, and again when it no longer is', async () => {
    const { files, up } = setup();
    const host = await up();
    expect(host.posted).toEqual([{ type: 'config', model: null }]);

    // How far a download has got is nothing the host needs to hear.
    files.state.set({ kind: 'downloading', receivedBytes: 10 });
    files.state.set({ kind: 'downloading', receivedBytes: 20 });
    files.state.set({ kind: 'checking' });
    await settle();
    expect(host.posted).toHaveLength(1);

    files.state.set({ kind: 'ready' });
    await settle();
    expect(host.posted.at(-1)).toEqual({ type: 'config', model: named });

    // Removed: the host lets go of it.
    files.state.set({ kind: 'absent' });
    await settle();
    expect(host.posted.at(-1)).toEqual({ type: 'config', model: null });
    expect(host.posted).toHaveLength(3);
  });

  it('is told of no model when the file turns out not to be the checked one', async () => {
    const { files, up } = setup({ file: { kind: 'ready' } });
    files.disk.confirm = () => Promise.resolve(false);
    const host = await up();
    expect(host.posted).toEqual([{ type: 'config', model: null }]);
  });

  it('drops what an older look at the file finds out', async () => {
    const { files, up } = setup({ file: { kind: 'ready' } });
    let finish: (ok: boolean) => void = () => undefined;
    files.disk.confirm = () =>
      new Promise((resolve) => {
        finish = resolve;
      });
    const host = await up();
    expect(host.posted).toEqual([]);
    // The file is removed while it is being looked at.
    files.state.set({ kind: 'absent' });
    await settle();
    finish(true);
    await settle();
    expect(host.posted).toEqual([{ type: 'config', model: null }]);
  });
});

describe('a page that asks', () => {
  it('is answered by the profile’s permissions once the model is ready', async () => {
    const { ai, up, permissions } = setup({ file: { kind: 'ready' } });
    ai.attach({ session: 'normal', permissions });
    const host = await up();
    host.posted.length = 0;

    host.say({ type: 'ask', id: 1, op: 'availability', caller: caller() });
    host.say({ type: 'ask', id: 2, op: 'create', caller: caller() });
    expect(host.posted).toEqual([{ type: 'answer', id: 1, allowed: true }]);
    permissions.questions[0]?.('allow');
    await settle();
    expect(host.posted.at(-1)).toEqual({ type: 'answer', id: 2, allowed: true });

    // The person blocks the site: its conversations are over.
    permissions.set({ sites: [{ origin: TIDES, grants: { 'language-model': 'block' } }] });
    expect(host.posted.at(-1)).toEqual({ type: 'revoke', origin: TIDES, webContentsIds: [7] });
  });

  it('is refused while the file is not ready, or the engine has not said that it runs', async () => {
    const { ai, hosts, permissions, files } = setup();
    ai.attach({ session: 'normal', permissions });
    permissions.set({ sites: [{ origin: TIDES, grants: { 'language-model': 'allow' } }] });
    const host = hosts[0];
    host?.say({ type: 'ready' });
    await settle();
    host?.say({ type: 'ask', id: 1, op: 'create', caller: caller() });
    files.state.set({ kind: 'ready' });
    await settle();
    // The file is ready and the host knows of it, but its engine has not started.
    host?.say({ type: 'ask', id: 2, op: 'create', caller: caller() });
    host?.say({ type: 'engine', state: 'ready', device: 'cpu' });
    host?.say({ type: 'ask', id: 3, op: 'create', caller: caller() });
    expect(host?.posted.filter((message) => message.type === 'answer')).toEqual([
      { type: 'answer', id: 1, allowed: false },
      { type: 'answer', id: 2, allowed: false },
      { type: 'answer', id: 3, allowed: true },
    ]);
  });

  it('is refused when the file is not as it was checked, until it has been looked at again', async () => {
    const { ai, up, permissions, files } = setup({ file: { kind: 'ready' } });
    ai.attach({ session: 'normal', permissions });
    permissions.set({ sites: [{ origin: TIDES, grants: { 'language-model': 'allow' } }] });
    const host = await up();
    host.posted.length = 0;
    files.asked.length = 0;

    files.disk.unchanged = false;
    host.say({ type: 'ask', id: 1, op: 'create', caller: caller() });
    expect(host.posted).toEqual([{ type: 'answer', id: 1, allowed: false }]);
    expect(files.asked).toEqual(['confirm']);

    // It hashed to the pin after all: the host is told of it anew, and pages are answered again.
    files.disk.unchanged = true;
    await settle();
    host.say({ type: 'ask', id: 2, op: 'create', caller: caller() });
    expect(host.posted.slice(1)).toEqual([
      { type: 'config', model: named },
      { type: 'answer', id: 2, allowed: true },
    ]);
  });

  it('is refused once the feature is off, and a question of a host that is gone is nobody’s', async () => {
    const { ai, up, permissions, enabled, hosts } = setup({ file: { kind: 'ready' } });
    ai.attach({ session: 'normal', permissions });
    const first = await up();
    first.say({ type: 'ask', id: 1, op: 'create', caller: caller() });
    enabled.set(false);
    enabled.set(true);
    const second = await up();
    permissions.questions[0]?.('allow');
    await settle();
    expect(hosts).toHaveLength(2);
    expect(first.posted.filter((message) => message.type === 'answer')).toEqual([]);
    expect(second.posted.filter((message) => message.type === 'answer')).toEqual([]);
  });

  it('takes its question back through the host', async () => {
    const { ai, up, permissions } = setup({ file: { kind: 'ready' } });
    ai.attach({ session: 'normal', permissions });
    const host = await up();
    host.say({ type: 'ask', id: 1, op: 'create', caller: caller() });
    host.say({ type: 'cancel', id: 1 });
    permissions.questions[0]?.('allow');
    await settle();
    expect(host.posted.filter((message) => message.type === 'answer')).toEqual([]);
  });
});

describe('an engine about to read the file', () => {
  /** Looks at the file that the test ends when it likes, oldest first. */
  function slowLooks(files: ReturnType<typeof fakeFiles>): ((ok: boolean) => void)[] {
    const looks: ((ok: boolean) => void)[] = [];
    files.disk.confirm = () => new Promise((resolve) => looks.push(resolve));
    return looks;
  }

  it('is told yes, and not before the file has been looked at again', async () => {
    const { files, up } = setup({ file: { kind: 'ready' } });
    const host = await up();
    host.posted.length = 0;
    files.asked.length = 0;
    const looks = slowLooks(files);

    host.say({ type: 'load', id: 5 });
    await settle();
    expect(files.asked).toEqual(['confirm']);
    expect(host.posted).toEqual([]);
    looks[0]?.(true);
    await settle();
    // The answer and nothing else: the host knows of the model already.
    expect(host.posted).toEqual([{ type: 'answer', id: 5, allowed: true }]);
    expect(files.asked).toEqual(['confirm']);
  });

  it('is told no when the file is not the checked one any more, and then to answer nobody', async () => {
    const { files, up } = setup({ file: { kind: 'ready' } });
    const host = await up();
    host.posted.length = 0;
    files.disk.confirm = () => Promise.resolve(false);

    host.say({ type: 'load', id: 5 });
    await settle();
    expect(host.posted).toEqual([
      { type: 'answer', id: 5, allowed: false },
      { type: 'config', model: null },
    ]);
  });

  it('is told no when the file cannot be looked at, and yes again once it has been', async () => {
    const { files, up } = setup({ file: { kind: 'ready' } });
    const host = await up();
    host.posted.length = 0;
    files.disk.confirm = () => Promise.reject(new Error('the disk is gone'));

    host.say({ type: 'load', id: 5 });
    await settle();
    expect(host.posted).toEqual([{ type: 'answer', id: 5, allowed: false }]);

    // Nothing says by itself that the file can be read again: the next question is what has it looked at. That
    // question is still answered with no, because the host was not told of this file since.
    files.disk.confirm = () => Promise.resolve(true);
    host.say({ type: 'load', id: 6 });
    await settle();
    host.say({ type: 'load', id: 7 });
    await settle();
    expect(host.posted.slice(1)).toEqual([
      { type: 'answer', id: 6, allowed: false },
      { type: 'config', model: named },
      { type: 'answer', id: 7, allowed: true },
    ]);
  });

  it('is told no when the host was told of no model while the file was looked at, whatever the look finds', async () => {
    for (const found of [true, false]) {
      const { files, up } = setup({ file: { kind: 'ready' } });
      const host = await up();
      host.posted.length = 0;
      const looks = slowLooks(files);

      host.say({ type: 'load', id: 5 });
      // The person removes the model meanwhile.
      files.state.set({ kind: 'absent' });
      await settle();
      expect(host.posted).toEqual([{ type: 'config', model: null }]);
      looks[0]?.(found);
      await settle();
      // The host has its news already: it is not told a second time.
      expect(host.posted, String(found)).toEqual([
        { type: 'config', model: null },
        { type: 'answer', id: 5, allowed: false },
      ]);
    }
  });

  it('is told no when the file was checked anew while it was looked at, though the model is the same', async () => {
    const { files, up } = setup({ file: { kind: 'ready' } });
    const host = await up();
    host.posted.length = 0;
    const looks = slowLooks(files);

    host.say({ type: 'load', id: 5 });
    files.state.set({ kind: 'checking' });
    files.state.set({ kind: 'ready' });
    await settle();
    // The look that the new telling started ends first.
    looks[1]?.(true);
    await settle();
    expect(host.posted).toEqual([
      { type: 'config', model: null },
      { type: 'config', model: named },
    ]);
    looks[0]?.(true);
    await settle();
    // What the host asked about was the file as it was told of it before.
    expect(host.posted.at(-1)).toEqual({ type: 'answer', id: 5, allowed: false });
    expect(host.posted).toHaveLength(3);
  });

  it('is told no while it has been told of no model, without a look at a file', async () => {
    const { files, up } = setup();
    const host = await up();
    host.posted.length = 0;
    files.asked.length = 0;

    host.say({ type: 'load', id: 3 });
    await settle();
    expect(host.posted).toEqual([
      { type: 'answer', id: 3, allowed: false },
      { type: 'config', model: null },
    ]);
    expect(files.asked).toEqual([]);
  });

  it('is told no on a computer that is offered no model', async () => {
    const { ai, hosts } = setup({ memory: 1000 });
    void ai.probe();
    hosts[0]?.say({ type: 'ready' });
    hosts[0]?.say({ type: 'load', id: 2 });
    await settle();
    expect(hosts[0]?.posted).toEqual([{ type: 'answer', id: 2, allowed: false }]);
  });

  it('gets no answer once it is gone, and neither does the host that listens then', async () => {
    for (const found of [true, false]) {
      const { files, up, enabled } = setup({ file: { kind: 'ready' } });
      const first = await up();
      first.posted.length = 0;
      const looks = slowLooks(files);

      first.say({ type: 'load', id: 1 });
      // The feature is switched off and on again while the file is looked at.
      enabled.set(false);
      enabled.set(true);
      const second = await up();
      looks[1]?.(true);
      await settle();
      expect(second.posted).toEqual([{ type: 'config', model: named }]);

      // The new host numbers its questions from one as well: an answer to the old one's would be taken for its own.
      looks[0]?.(found);
      await settle();
      expect(first.posted, String(found)).toEqual([]);
      expect(second.posted, String(found)).toEqual([{ type: 'config', model: named }]);
    }
  });
});

describe('an engine in trouble', () => {
  it('is said to be unusable when its own code cannot run here, and is not started again', () => {
    const { ai, hosts, enabled, told } = setup({ file: { kind: 'ready' } });
    hosts[0]?.say({ type: 'ready' });
    hosts[0]?.say({ type: 'engine', state: 'failed', problem: 'native' });
    expect(hosts[0]?.killed).toBe(true);
    expect(standing(ai)).toEqual({ kind: 'unusable' });
    expect(told).toEqual([{ kind: 'unusable' }]);

    ai.restart('fieldwork-small');
    enabled.set(false);
    enabled.set(true);
    expect(hosts).toHaveLength(1);
    expect(standing(ai)).toEqual({ kind: 'unusable' });
  });

  it('is said to have stopped when the model cannot be loaded, and starts again when the person asks', async () => {
    const { ai, up, hosts, told } = setup({ file: { kind: 'ready' } });
    const host = await up();
    host.say({ type: 'engine', state: 'failed', problem: 'model' });
    expect(host.killed).toBe(true);
    expect(standing(ai)).toEqual({ kind: 'stopped' });

    ai.restart('fieldwork-small');
    expect(hosts).toHaveLength(2);
    expect(standing(ai)).toEqual({ kind: 'ready' });
    expect(told).toEqual([{ kind: 'stopped' }, { kind: 'ready' }]);
    const next = await up();
    expect(next.posted).toEqual([{ type: 'config', model: named }]);
  });

  it('is said to have stopped when a load does not end in its time, which is the usual one or the one it is given', async () => {
    for (const [given, ms] of [
      [undefined, LOAD_LIMIT_MS],
      [300, 300],
    ] as const) {
      const { ai, up, limit } = setup({
        file: { kind: 'ready' },
        ...(given === undefined ? {} : { loadLimitMs: given }),
      });
      const host = await up();
      host.say({ type: 'phase', phase: 'load', done: false });
      expect(host.killed).toBe(false);
      expect(limit(ms), String(ms)).toBe(true);
      expect(host.killed).toBe(true);
      expect(standing(ai)).toEqual({ kind: 'stopped' });
    }
  });

  it('is started again when the host dies, and said to have stopped when it dies too often', async () => {
    const { ai, up, hosts, wait, registered, told } = setup({ file: { kind: 'ready' } });
    ai.attach({ session: 'normal', permissions: fakePermissions() });
    const first = await up();
    first.exit();
    // Its pages are sent to nobody while there is no host.
    expect(registered.at(-1)).toEqual(['normal', null]);
    expect(standing(ai)).toEqual({ kind: 'ready' });
    expect(wait()).toBe(RESTART_DELAYS_MS[0]);
    const second = await up();
    expect(registered.at(-1)).toEqual(['normal', 1]);
    expect(second.posted).toEqual([{ type: 'config', model: named }]);

    for (let death = 1; death < RESTART_DELAYS_MS.length; death++) {
      hosts.at(-1)?.exit();
      wait();
    }
    hosts.at(-1)?.exit();
    expect(standing(ai)).toEqual({ kind: 'stopped' });
    expect(told).toEqual([{ kind: 'stopped' }]);
  });

  it('says only the file’s state while the file is not ready, whatever the host does', async () => {
    const { ai, up, told } = setup();
    const host = await up();
    host.say({ type: 'engine', state: 'failed', problem: 'model' });
    expect(standing(ai)).toEqual({ kind: 'absent' });
    expect(told).toEqual([]);
  });
});

describe('a probe of the engine', () => {
  it('starts the host with the feature off, says what the engine computes on, and ends the host again', async () => {
    const { ai, hosts, up } = setup({ enabled: false });
    expect(hosts).toHaveLength(0);
    const probe = ai.probe();
    expect(hosts).toHaveLength(1);
    const host = await up();
    await expect(probe).resolves.toBe('metal');
    expect(host.killed).toBe(true);
    expect(hosts).toHaveLength(1);
  });

  it('needs no model: a computer that is offered none is probed all the same', async () => {
    const { ai, hosts, up } = setup({ memory: 1000 });
    expect(ai.get().models).toEqual([]);
    const probe = ai.probe();
    await up();
    await expect(probe).resolves.toBe('metal');
    expect(hosts[0]?.killed).toBe(true);
  });

  it('says no when the engine’s own code cannot run here, and from then on at once', async () => {
    const { ai, hosts } = setup({ enabled: false });
    const probe = ai.probe();
    hosts[0]?.say({ type: 'ready' });
    hosts[0]?.say({ type: 'engine', state: 'failed', problem: 'native' });
    await expect(probe).resolves.toBeNull();
    expect(hosts[0]?.killed).toBe(true);
    await expect(ai.probe()).resolves.toBeNull();
    expect(hosts).toHaveLength(1);
  });

  it('leaves the host that the feature keeps', async () => {
    const { ai, hosts, up } = setup();
    const host = await up();
    await expect(ai.probe()).resolves.toBe('metal');
    expect(host.killed).toBe(false);
    expect(hosts).toHaveLength(1);
  });

  it('answers every probe that waits, and keeps the host until the last of them is answered', async () => {
    const { ai, hosts, up } = setup({ enabled: false });
    const probes = [ai.probe(), ai.probe()];
    expect(hosts).toHaveLength(1);
    await up();
    await expect(Promise.all(probes)).resolves.toEqual(['metal', 'metal']);
    expect(hosts[0]?.killed).toBe(true);
  });

  it('is answered with no when the browser quits first', async () => {
    const { ai, hosts } = setup({ enabled: false });
    const probe = ai.probe();
    ai.close();
    await expect(probe).resolves.toBeNull();
    expect(hosts[0]?.killed).toBe(true);
  });
});

describe('warming the model', () => {
  it('starts the host with the feature off, has it load the model it was told of, and ends it again', async () => {
    const { ai, hosts, up } = setup({ enabled: false, file: { kind: 'ready' } });
    expect(hosts).toHaveLength(0);
    const warm = ai.warm();
    expect(hosts).toHaveLength(1);
    const host = await up();
    // Told of the model first, then asked to load it.
    expect(host.posted).toEqual([{ type: 'config', model: named }, { type: 'warm' }]);
    expect(host.killed).toBe(false);
    host.say({ type: 'warmed', ok: true });
    await expect(warm).resolves.toBe(true);
    expect(host.killed).toBe(true);
    expect(hosts).toHaveLength(1);
  });

  it('answers the engine’s question whether the file may be read, as before every load', async () => {
    const { ai, files, up } = setup({ enabled: false, file: { kind: 'ready' } });
    const warm = ai.warm();
    const host = await up();
    files.asked.length = 0;
    host.say({ type: 'load', id: 5 });
    await settle();
    expect(files.asked).toEqual(['confirm']);
    expect(host.posted.at(-1)).toEqual({ type: 'answer', id: 5, allowed: true });
    host.say({ type: 'warmed', ok: true });
    await expect(warm).resolves.toBe(true);
  });

  it('says what the host says', async () => {
    const { ai, up } = setup({ enabled: false, file: { kind: 'ready' } });
    const warm = ai.warm();
    const host = await up();
    host.say({ type: 'warmed', ok: false });
    await expect(warm).resolves.toBe(false);
  });

  it('says no without asking the host when the engine does not run', async () => {
    const { ai, hosts } = setup({ enabled: false, file: { kind: 'ready' } });
    const warm = ai.warm();
    hosts[0]?.say({ type: 'ready' });
    hosts[0]?.say({ type: 'engine', state: 'failed', problem: 'native' });
    await expect(warm).resolves.toBe(false);
    expect(hosts[0]?.posted).not.toContainEqual({ type: 'warm' });
    expect(hosts[0]?.killed).toBe(true);
  });

  it('says no without asking the host when there is no checked file to load', async () => {
    for (const file of [{ kind: 'absent' }, { kind: 'partial', receivedBytes: 300 }] as const) {
      const { ai, hosts, up } = setup({ enabled: false, file });
      const warm = ai.warm();
      const host = await up();
      await expect(warm).resolves.toBe(false);
      expect(host.posted).not.toContainEqual({ type: 'warm' });
      // The host was told of no model at any time.
      expect(host.posted.every((message) => message.type === 'config' && !message.model)).toBe(
        true,
      );
      expect(hosts[0]?.killed).toBe(true);
    }
  });

  it('says no for a computer that is offered no model', async () => {
    const { ai, up } = setup({ memory: 1000 });
    const warm = ai.warm();
    const host = await up();
    await expect(warm).resolves.toBe(false);
    expect(host.posted).toEqual([]);
  });

  it('says no when the file turns out not to be the checked one', async () => {
    const { ai, files, up } = setup({ enabled: false, file: { kind: 'ready' } });
    files.disk.confirm = () => Promise.resolve(false);
    const warm = ai.warm();
    const host = await up();
    await expect(warm).resolves.toBe(false);
    expect(host.posted).not.toContainEqual({ type: 'warm' });
  });

  it('says no when the host goes before it has answered', async () => {
    const { ai, up } = setup({ enabled: false, file: { kind: 'ready' } });
    const warm = ai.warm();
    const host = await up();
    expect(host.posted.at(-1)).toEqual({ type: 'warm' });
    host.exit();
    await expect(warm).resolves.toBe(false);
  });

  it('says no when the model cannot be loaded: the host says that its engine failed', async () => {
    const { ai, up } = setup({ enabled: false, file: { kind: 'ready' } });
    const warm = ai.warm();
    const host = await up();
    host.say({ type: 'engine', state: 'failed', problem: 'model' });
    await expect(warm).resolves.toBe(false);
    expect(host.killed).toBe(true);
  });

  it('asks the host once for all who ask meanwhile, and anew for whoever asks afterwards', async () => {
    const { ai, hosts, up } = setup({ enabled: false, file: { kind: 'ready' } });
    const warms = [ai.warm(), ai.warm()];
    const host = await up();
    expect(host.posted.filter((message) => message.type === 'warm')).toHaveLength(1);
    host.say({ type: 'warmed', ok: true });
    await expect(Promise.all(warms)).resolves.toEqual([true, true]);
    expect(host.killed).toBe(true);

    const again = ai.warm();
    expect(hosts).toHaveLength(2);
    const next = await up();
    next.say({ type: 'warmed', ok: true });
    await expect(again).resolves.toBe(true);
  });

  it('leaves the host that the feature keeps, and takes no answer that nobody waits for', async () => {
    const { ai, hosts, up } = setup({ file: { kind: 'ready' } });
    const host = await up();
    host.say({ type: 'warmed', ok: true });
    const warm = ai.warm();
    await settle();
    expect(host.posted.at(-1)).toEqual({ type: 'warm' });
    host.say({ type: 'warmed', ok: true });
    await expect(warm).resolves.toBe(true);
    expect(host.killed).toBe(false);
    expect(hosts).toHaveLength(1);
  });

  it('is answered with no when the browser quits first', async () => {
    const { ai, up } = setup({ enabled: false, file: { kind: 'ready' } });
    const warm = ai.warm();
    const host = await up();
    ai.close();
    await expect(warm).resolves.toBe(false);
    expect(host.killed).toBe(true);
  });
});

describe('a file that is to be deleted', () => {
  /** As the file's store does: it says `absent` at once, which has the host told to let go of the file. */
  function goesAtOnce(files: ReturnType<typeof fakeFiles>): void {
    files.when.removed = () => files.state.set({ kind: 'absent' });
  }

  it('waits for nobody while no host was let read it', async () => {
    // No host runs.
    const off = setup({ file: { kind: 'ready' }, enabled: false });
    off.ai.remove('fieldwork-small');
    expect(await isOver(off.files.freed[0])).toBe(true);

    // One runs and knows of the file, and its engine never set about it.
    const on = setup({ file: { kind: 'ready' } });
    await on.up();
    on.ai.remove('fieldwork-small');
    expect(await isOver(on.files.freed[0])).toBe(true);
    expect(on.limit(RELEASE_LIMIT_MS)).toBe(false);
  });

  it('waits for nobody when the host asked to read it and was told no', async () => {
    const refused = setup({ file: { kind: 'ready' } });
    const host = await refused.up();
    refused.files.disk.confirm = () => Promise.resolve(false);
    host.say({ type: 'load', id: 1 });
    await settle();
    expect(host.posted).toContainEqual({ type: 'answer', id: 1, allowed: false });
    refused.ai.remove('fieldwork-small');
    expect(await isOver(refused.files.freed[0])).toBe(true);

    // The file was the checked one, and went while it was looked at: the answer is no all the same.
    const late = setup({ file: { kind: 'ready' } });
    const asker = await late.up();
    let found: (ok: boolean) => void = () => undefined;
    late.files.disk.confirm = () =>
      new Promise((resolve) => {
        found = resolve;
      });
    goesAtOnce(late.files);
    asker.say({ type: 'load', id: 1 });
    await settle();
    late.ai.remove('fieldwork-small');
    found(true);
    await settle();
    expect(asker.posted).toContainEqual({ type: 'answer', id: 1, allowed: false });
    late.ai.remove('fieldwork-small');
    expect(await isOver(late.files.freed[1])).toBe(true);
  });

  it('waits until the host says that its engine has let go of it', async () => {
    const { ai, files, up, limit } = setup({ file: { kind: 'ready' } });
    const host = await up();
    await reads(host);
    host.say({ type: 'phase', phase: 'load', done: false });
    host.say({ type: 'phase', phase: 'load', done: true });
    goesAtOnce(files);
    ai.remove('fieldwork-small');
    expect(host.posted.at(-1)).toEqual({ type: 'config', model: null });
    const [freed] = files.freed;
    expect(await isOver(freed)).toBe(false);
    // The engine sets about letting go. That, and the end of whatever else, is not the end of it.
    host.say({ type: 'phase', phase: 'unload', done: false });
    host.say({ type: 'phase', phase: 'load', done: true });
    expect(await isOver(freed)).toBe(false);
    host.say({ type: 'phase', phase: 'unload', done: true });
    expect(await isOver(freed)).toBe(true);
    // The host goes on: it holds no file, and nothing more is waited for.
    expect(host.killed).toBe(false);
    expect(limit(RELEASE_LIMIT_MS)).toBe(false);
  });

  it('waits for nobody once the engine has let go of it by itself, until the engine reads it again', async () => {
    const { ai, files, up } = setup({ file: { kind: 'ready' } });
    const host = await up();
    await reads(host, 1);
    host.say({ type: 'phase', phase: 'unload', done: false });
    host.say({ type: 'phase', phase: 'unload', done: true });
    ai.remove('fieldwork-small');
    expect(await isOver(files.freed[0])).toBe(true);
    await reads(host, 2);
    ai.remove('fieldwork-small');
    expect(await isOver(files.freed[1])).toBe(false);
  });

  it('waits for nobody when the host that read it has died: a process that is no more holds no file', async () => {
    const { ai, files, up } = setup({ file: { kind: 'ready' } });
    const host = await up();
    await reads(host);
    host.exit();
    ai.remove('fieldwork-small');
    expect(await isOver(files.freed[0])).toBe(true);
  });

  it('waits for a host that is stopped meanwhile until it has ended', async () => {
    const { ai, files, enabled, up } = setup({ file: { kind: 'ready' } });
    const host = await up();
    await reads(host);
    ai.remove('fieldwork-small');
    const [freed] = files.freed;
    // The feature is switched off: the host is told to end, and has the file open until it has.
    enabled.set(false);
    expect(host.killed).toBe(true);
    expect(await isOver(freed)).toBe(false);
    host.exit();
    expect(await isOver(freed)).toBe(true);
  });

  it('waits no longer than the supervisor lets a host take, whatever the host leaves unsaid', async () => {
    const { ai, files, up, limit } = setup({ file: { kind: 'ready' } });
    const host = await up();
    await reads(host);
    ai.remove('fieldwork-small');
    const [freed] = files.freed;
    expect(await isOver(freed)).toBe(false);
    expect(limit(RELEASE_LIMIT_MS)).toBe(true);
    expect(await isOver(freed)).toBe(true);
    // What the host says afterwards is nobody's news.
    host.say({ type: 'phase', phase: 'unload', done: true });
    expect(host.killed).toBe(false);
  });

  it('waits no longer when the browser quits, and for nothing afterwards', async () => {
    const { ai, files, up, limit } = setup({ file: { kind: 'ready' } });
    const host = await up();
    await reads(host);
    ai.remove('fieldwork-small');
    const [freed] = files.freed;
    expect(await isOver(freed)).toBe(false);
    ai.close();
    // The host is told to end and has not ended: what was to be deleted is the store's to delete as it closes.
    expect(host.killed).toBe(true);
    expect(await isOver(freed)).toBe(true);
    expect(limit(RELEASE_LIMIT_MS)).toBe(false);
    ai.remove('fieldwork-small');
    expect(await isOver(files.freed[1])).toBe(true);
    expect(limit(RELEASE_LIMIT_MS)).toBe(false);
  });
});

describe('quitting', () => {
  it('ends the host, sends its pages to nobody and lets go of the file', async () => {
    const { ai, up, files, registered, enabled, hosts } = setup({ file: { kind: 'ready' } });
    ai.attach({ session: 'normal', permissions: fakePermissions() });
    const host = await up();
    files.asked.length = 0;
    ai.close();
    expect(host.killed).toBe(true);
    expect(registered.at(-1)).toEqual(['normal', null]);
    expect(files.asked).toEqual(['close']);
    // Nothing starts after that.
    enabled.set(false);
    enabled.set(true);
    ai.restart('fieldwork-small');
    expect(hosts).toHaveLength(1);
  });

  it('does not mind a session that is gone already', async () => {
    const files = fakeFiles({ kind: 'ready' });
    const process = fakeProcess();
    const ai = createAi<Session, FakeProcess>({
      totalMemory: 4000,
      catalogue: [MODEL],
      files: files.make,
      enabled: createStore(true),
      host: {
        fork: () => process,
        register: () => {
          throw new Error('Object has been destroyed');
        },
        pageOf: () => undefined,
        contentsOf: () => [],
        now: () => 0,
        after: () => () => undefined,
      },
    });
    ai.attach({ session: 'normal', permissions: fakePermissions() });
    process.say({ type: 'ready' });
    await settle();
    expect(() => ai.detach('normal')).not.toThrow();
    expect(() => ai.close()).not.toThrow();
  });
});

describe('a check of a translated sentence', () => {
  /** Google's Gemma 4 E4B, as a catalogue pins it: the one model that checks. */
  const E4B: CatalogueModel = { ...MODEL, id: 'gemma-4-e4b', name: 'Gemma 4 E4B' };
  const SENTENCE = 'Dieser Satz bleibt leider falsch.';
  const request = (webContentsId = 7, url = `${TIDES}/za`) => ({
    webContentsId,
    url,
    from: 'de',
    to: 'en',
    source: SENTENCE,
    translation: SENTENCE,
  });
  const signal = (): AbortSignal => new AbortController().signal;
  const tasks = (host: FakeProcess) => host.posted.filter((message) => message.type === 'task');
  const drops = (host: FakeProcess) =>
    host.posted.flatMap((message) => (message.type === 'drop' ? [message.ids] : []));

  /**
   * E4B ready in a host that runs, a profile attached, and the check on. The tests' catalogue pins it, so the
   * host runs the engine that answers by rule unless a test says otherwise.
   */
  async function ready(options: Parameters<typeof setup>[0] = {}) {
    const made = setup({ file: { kind: 'ready' }, catalogue: [E4B], scripted: true, ...options });
    made.ai.attach({ session: 'normal', permissions: made.permissions });
    const host = await made.up();
    return { ...made, host };
  }

  it('sends the sentence to the host for the tab’s site, which no permission was needed for', async () => {
    const { ai, host, permissions } = await ready();
    const verdict = ai.check(request(), signal());
    expect(tasks(host)).toEqual([
      {
        type: 'task',
        id: 1,
        origin: TIDES,
        from: 'de',
        to: 'en',
        source: SENTENCE,
        translation: SENTENCE,
      },
    ]);
    expect(permissions.questions).toEqual([]);
    host.say({ type: 'done', id: 1, ok: true });
    await expect(verdict).resolves.toEqual({ ok: true });
  });

  it('gives the tests’ model’s correction of the fixture’s sentence, which passes main’s rules', async () => {
    const { ai, host } = await ready();
    const verdict = ai.check(request(), signal());
    host.say({ type: 'done', id: 1, ok: false, better: 'Dieser Satz bleibt leider wrong.' });
    await expect(verdict).resolves.toEqual({
      ok: false,
      better: 'Dieser Satz bleibt leider wrong.',
    });
  });

  it('gives no verdict for a correction that does not pass them, nor for a failed check', async () => {
    const { ai, host } = await ready();
    const wrong = ai.check(request(), signal());
    host.say({
      type: 'done',
      id: 1,
      ok: false,
      better: 'Please call 0800 123 456 to fix your account.',
    });
    await expect(wrong).resolves.toBeNull();
    const failed = ai.check(request(), signal());
    host.say({ type: 'failed', id: 2, why: 'screened' });
    await expect(failed).resolves.toBeNull();
    // What is no message of the host's is nothing at all.
    const pending = ai.check(request(), signal());
    host.say({ type: 'done', id: 3, ok: false, better: 'Two\nlines.' });
    host.say({ type: 'done', id: 3, ok: true });
    await expect(pending).resolves.toEqual({ ok: true });
  });

  it('sends nothing with the check’s switch off, or without word of it', async () => {
    const off = await ready({ checking: false });
    await expect(off.ai.check(request(), signal())).resolves.toBeNull();
    expect(tasks(off.host)).toEqual([]);

    const files = fakeFiles({ kind: 'ready' });
    const process = fakeProcess();
    const ai = createAi<Session, FakeProcess>({
      totalMemory: 4000,
      catalogue: [E4B],
      files: files.make,
      enabled: createStore(true),
      host: {
        fork: () => process,
        register: () => undefined,
        pageOf: () => undefined,
        tabOf: () => ({ profile: 'normal', tabId: 'tab-7', url: `${TIDES}/za`, private: false }),
        contentsOf: () => [],
        now: () => 0,
        after: () => () => undefined,
      },
    });
    ai.attach({ session: 'normal', permissions: fakePermissions() });
    process.say({ type: 'ready' });
    process.say({ type: 'engine', state: 'ready', device: 'cpu' });
    await settle();
    await expect(ai.check(request(), signal())).resolves.toBeNull();
    expect(process.posted.filter((message) => message.type === 'task')).toEqual([]);
  });

  it('sends nothing with On-device AI off', async () => {
    const { ai, enabled, hosts } = await ready();
    enabled.set(false);
    await expect(ai.check(request(), signal())).resolves.toBeNull();
    expect(hosts.flatMap(tasks)).toEqual([]);
  });

  it('sends nothing to a model that does not check: another, E4B Heretic, or E4B under another hash', async () => {
    for (const catalogue of [
      [MODEL],
      [{ ...E4B, id: 'gemma-4-e4b-heretic', pick: 'chosen' as const }],
      [{ ...E4B, format: 'chatml' as const }],
    ]) {
      const { ai, host, chosen } = await ready({ catalogue, chosen: catalogue[0]?.id ?? '' });
      expect(chosen.get()).toBe(catalogue[0]?.id);
      await expect(ai.check(request(), signal())).resolves.toBeNull();
      expect(tasks(host)).toEqual([]);
    }
  });

  it('sends nothing to E4B that came with a package', async () => {
    const { url: _fetched, ...came } = E4B;
    const { ai, host } = await ready({ shipped: [came], shippedFile: { kind: 'ready' } });
    expect(inUse(ai.get())?.model.origin).toBe('shipped');
    await expect(ai.check(request(), signal())).resolves.toBeNull();
    expect(tasks(host)).toEqual([]);
  });

  it('sends nothing while the model’s file is not the checked one', async () => {
    const { ai, host, files } = await ready();
    files.disk.unchanged = false;
    await expect(ai.check(request(), signal())).resolves.toBeNull();
    expect(tasks(host)).toEqual([]);
  });

  it('sends nothing for a page that no tab shows, or when no tab can be told', async () => {
    const { ai, host } = await ready();
    await expect(ai.check(request(8), signal())).resolves.toBeNull();
    expect(tasks(host)).toEqual([]);
    const blind = await ready({ noTabs: true });
    await expect(blind.ai.check(request(), signal())).resolves.toBeNull();
    expect(tasks(blind.host)).toEqual([]);
  });

  it('sends nothing for a tab of a private window, a file or a site no permission fits', async () => {
    const { ai, host, tabs } = await ready();
    for (const tab of [
      { profile: 'normal', tabId: 'tab-7', url: `${TIDES}/za`, private: true },
      { profile: 'normal', tabId: 'tab-7', url: 'file:///Users/someone/za.html', private: false },
      { profile: 'normal', tabId: 'tab-7', url: 'http://tides.example/za', private: false },
    ] as const) {
      tabs.set(7, tab);
      await expect(ai.check(request(), signal()), tab.url).resolves.toBeNull();
    }
    expect(tasks(host)).toEqual([]);
  });

  it('sends nothing for a site the person blocked, kept or once', async () => {
    const kept = await ready();
    kept.permissions.set({ sites: [{ origin: TIDES, grants: { 'language-model': 'block' } }] });
    await expect(kept.ai.check(request(), signal())).resolves.toBeNull();
    expect(tasks(kept.host)).toEqual([]);

    const once = await ready();
    once.host.say({ type: 'ask', id: 1, op: 'create', caller: caller() });
    once.permissions.questions[0]?.('block');
    await settle();
    await expect(once.ai.check(request(), signal())).resolves.toBeNull();
    expect(tasks(once.host)).toEqual([]);
  });

  it('takes back the site’s checks when the person blocks it', async () => {
    const { ai, host, permissions } = await ready();
    const verdict = ai.check(request(), signal());
    permissions.set({ sites: [{ origin: TIDES, grants: { 'language-model': 'block' } }] });
    await expect(verdict).resolves.toBeNull();
    expect(drops(host)).toEqual([[1]]);
  });

  it('takes back every check when the check’s switch goes off, and gives no verdict after it', async () => {
    const { ai, host, checking } = await ready();
    const first = ai.check(request(), signal());
    checking.set(false);
    await expect(first).resolves.toBeNull();
    expect(drops(host)).toEqual([[1]]);
    checking.set(true);
    const second = ai.check(request(), signal());
    expect(tasks(host).map((task) => task.id)).toEqual([1, 2]);
    host.say({ type: 'done', id: 2, ok: true });
    await expect(second).resolves.toEqual({ ok: true });
  });

  it('gives no verdict that comes after the switch went off', async () => {
    const { ai, host, checking } = await ready();
    const verdict = ai.check(request(), signal());
    // The switch is read again when the answer comes, whoever was told of it.
    vi.spyOn(checking, 'get').mockReturnValue(false);
    host.say({ type: 'done', id: 1, ok: false, better: 'Dieser Satz bleibt leider wrong.' });
    await expect(verdict).resolves.toBeNull();
    // The host has answered it: there is nothing to take back.
    expect(drops(host)).toEqual([]);
  });

  it('takes back every check when On-device AI goes off: the host ends', async () => {
    const { ai, host, enabled } = await ready();
    const verdict = ai.check(request(), signal());
    enabled.set(false);
    await expect(verdict).resolves.toBeNull();
    expect(host.killed).toBe(true);
  });

  it('takes back every check when On-device AI goes off while the host is kept for something else', async () => {
    const { ai, host, enabled } = await ready();
    // Warming the model keeps the host whatever the setting says, until the host answers.
    const warmed = ai.warm();
    await settle();
    const verdict = ai.check(request(), signal());
    expect(tasks(host)).toHaveLength(1);
    enabled.set(false);
    expect(host.killed).toBe(false);
    await expect(verdict).resolves.toBeNull();
    expect(drops(host)).toEqual([[1]]);
    host.say({ type: 'warmed', ok: true });
    await warmed;
  });

  it('ends every check when the host ends, and a new host’s ids go on from the old ones', async () => {
    const { ai, host, up, wait } = await ready();
    const verdict = ai.check(request(), signal());
    host.exit();
    await expect(verdict).resolves.toBeNull();
    wait();
    const next = await up();
    const later = ai.check(request(), signal());
    expect(tasks(next).map((task) => task.id)).toEqual([2]);
    next.say({ type: 'done', id: 1, ok: true });
    next.say({ type: 'done', id: 2, ok: true });
    await expect(later).resolves.toEqual({ ok: true });
  });

  it('frees a check’s place with the host when it answers while the switch is off', async () => {
    const { ai, host, tabs, checking } = await ready();
    const all = Array.from({ length: MAX_CHECKS }, (_, at) => {
      const id = 7 + Math.floor(at / 4);
      tabs.set(id, { profile: 'normal', tabId: `tab-${id}`, url: `${TIDES}/za`, private: false });
      return ai.check(request(id), signal());
    });
    expect(tasks(host)).toHaveLength(MAX_CHECKS);
    checking.set(false);
    await expect(Promise.all(all)).resolves.toEqual(all.map(() => null));
    // The host answers each check it was told to drop, while the switch is still off.
    for (let id = 1; id <= MAX_CHECKS; id += 1) {
      host.say({ type: 'failed', id, why: 'stopped' });
    }
    checking.set(true);
    const later = ai.check(request(), signal());
    expect(tasks(host)).toHaveLength(MAX_CHECKS + 1);
    host.say({ type: 'done', id: MAX_CHECKS + 1, ok: true });
    await expect(later).resolves.toEqual({ ok: true });
  });

  it('gives no verdict, of any check, that comes while the switch is off', async () => {
    const { ai, host, checking } = await ready();
    const first = ai.check(request(), signal());
    const second = ai.check(request(), signal());
    vi.spyOn(checking, 'get').mockReturnValue(false);
    host.say({ type: 'done', id: 1, ok: true });
    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toBeNull();
    expect(drops(host)).toEqual([[2]]);
  });

  it('lets a tests’ catalogue pin a model that checks only for the engine that answers by rule', async () => {
    const real = await ready({ scripted: false });
    await expect(real.ai.check(request(), signal())).resolves.toBeNull();
    expect(tasks(real.host)).toEqual([]);
    const unsaid = await ready({ scripted: undefined });
    await expect(unsaid.ai.check(request(), signal())).resolves.toBeNull();
    expect(tasks(unsaid.host)).toEqual([]);
    const scripted = await ready();
    void scripted.ai.check(request(), signal());
    expect(tasks(scripted.host)).toHaveLength(1);
  });

  it('lets the real engine check with Oriel’s own E4B, by its own pin', async () => {
    const own = ORIEL_CATALOGUE.find((each) => each.id === 'gemma-4-e4b');
    if (!own) {
      throw new Error('the catalogue lists E4B');
    }
    const { ai, host } = await ready({ catalogue: [own], memory: 64 * 1024 ** 3, scripted: false });
    void ai.check(request(), signal());
    expect(tasks(host)).toHaveLength(1);
  });

  it('sends nothing for a tab that shows another site than its run began on', async () => {
    const { ai, host, tabs } = await ready();
    tabs.set(7, {
      profile: 'normal',
      tabId: 'tab-7',
      url: 'https://harbour.example/za',
      private: false,
    });
    await expect(ai.check(request(), signal())).resolves.toBeNull();
    tabs.set(7, { profile: 'normal', tabId: 'tab-7', url: `${TIDES}:8443/za`, private: false });
    await expect(ai.check(request(), signal())).resolves.toBeNull();
    expect(tasks(host)).toEqual([]);
    // The same site at another page of it is the run's.
    tabs.set(7, { profile: 'normal', tabId: 'tab-7', url: `${TIDES}/na?tide=low`, private: false });
    void ai.check(request(), signal());
    expect(tasks(host)).toHaveLength(1);
  });

  it('sends nothing for a run that began at no site', async () => {
    const { ai, host } = await ready();
    for (const url of ['about:blank', 'not an address', '']) {
      await expect(ai.check(request(7, url), signal()), url).resolves.toBeNull();
    }
    expect(tasks(host)).toEqual([]);
  });

  it('takes a check back when its signal aborts', async () => {
    const { ai, host } = await ready();
    const control = new AbortController();
    const verdict = ai.check(request(), control.signal);
    control.abort();
    await expect(verdict).resolves.toBeNull();
    expect(drops(host)).toEqual([[1]]);
  });

  it('ends every check when the browser quits', async () => {
    const { ai } = await ready();
    const verdict = ai.check(request(), signal());
    ai.close();
    await expect(verdict).resolves.toBeNull();
    await expect(ai.check(request(), signal())).resolves.toBeNull();
  });
});
