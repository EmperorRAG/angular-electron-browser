import { describe, expect, it } from 'vitest';
import type {
  AiModelState,
  AiState,
  AiStatus,
  PermissionSetting,
  SitePermissionsState,
} from '@oriel/contract';
import type { Caller, FromMain } from '../../ai-host/protocol';
import { createStore } from '../store';
import { type AiService, createAi } from './ai';
import type { CallingPage, GatePermissions } from './ai-gate';
import { RESTART_DELAYS_MS } from './ai-policy';
import type { FileState } from './ai-state';
import type { CatalogueModel, OfferedModel, ShippedModel } from './catalogue';
import type { HostProcess } from './host-supervisor';
import type { ModelStore } from './model-store';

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
  const made: OfferedModel[] = [];
  /** What the file is found to be when it is looked at. */
  const disk = { unchanged: true, confirm: (): Promise<boolean> => Promise.resolve(true) };
  const make = (model: OfferedModel): ModelStore => {
    made.push(model);
    return {
      model,
      get: state.get,
      subscribe: state.subscribe,
      download: () => asked.push('download'),
      cancel: () => asked.push('cancel'),
      remove: () => asked.push('remove'),
      path: () => (state.get().kind === 'ready' ? file : null),
      confirm: () => {
        asked.push('confirm');
        return state.get().kind === 'ready' ? disk.confirm() : Promise.resolve(false);
      },
      unchanged: () => state.get().kind === 'ready' && disk.unchanged,
      close: () => asked.push('close'),
    };
  };
  return { state, asked, made, make, disk };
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
  } = {},
) {
  const files = fakeFiles(options.file);
  const shipped = fakeFiles(options.shippedFile ?? { kind: 'checking' });
  const enabled = createStore(options.enabled ?? true);
  const chosen = createStore(options.chosen ?? '');
  /** The choices that were set back to none, as they stood then. */
  const unchosen: string[] = [];
  const unchoose = (): void => {
    unchosen.push(chosen.get());
    chosen.set('');
  };
  /** The ids of the models whose files were taken up, in that order. */
  const kept: string[] = [];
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
    ...(options.chosen === undefined ? {} : { chosen }),
    ...(options.chosen === undefined || options.unchoose === false ? {} : { unchoose }),
    enabled,
    host: {
      fork: () => {
        const process = fakeProcess();
        hosts.push(process);
        return process;
      },
      register: (session, process) =>
        registered.push([session, process ? hosts.indexOf(process) : null]),
      pageOf: (from) => pages.get(from.webContentsId),
      contentsOf: () => [7],
      now: () => 1_000_000,
      after: (ms, then) => {
        const timer = { ms, then, off: false };
        timers.push(timer);
        return () => {
          timer.off = true;
        };
      },
    },
  });
  const told: unknown[] = [];
  ai.subscribe((value) => told.push(inUse(value)?.status));
  return {
    ai,
    files,
    shipped,
    enabled,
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
  };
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
