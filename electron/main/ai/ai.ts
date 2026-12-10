/**
 * The language model on this computer, put together: which models the computer is offered and which of them it
 * uses, where each one's file stands (`model-store.ts`), the process that runs the one in use
 * (`host-supervisor.ts`) and who may use it (`ai-gate.ts`). This module holds no rule of its own. It says to
 * each part what the others found out, and publishes the `ai` slice.
 *
 * The model in use is the one the person chose, and the one Oriel picked while the person chose none. Every
 * offered model has its file looked after, so that one can be fetched while another answers, and each request
 * about a file names its model.
 *
 * A person can add model files of their own (`addFile`). Such a model is listed after the offered ones and is
 * theirs alone to choose: Oriel never picks it. Its file is Oriel's copy (`own-store.ts`), and when the person
 * removes it, or stops its copy, it leaves the list.
 *
 * The host runs while the person has the feature switched on, so that a computer the engine cannot run on is
 * known before anybody fetches gigabytes for it. It is told which file to load only once that file is checked,
 * and told to let go of it as soon as it is not. It asks again each time its engine is about to read the file,
 * and the file is looked at again before the answer. Switching the feature off ends the process, and with it
 * every conversation. So does another model coming into use: no conversation goes on with a model it did not
 * begin with.
 *
 * A model's file is deleted only once no host has it open (`released`): the host says when its engine has let
 * go of a file, and a host that was stopped holds one until it has ended.
 *
 * Oriel gives the model one kind of work of its own: the check of a sentence of a translated page (`check`).
 * The translation of a tab asks for it, and main decides for every sentence (`mayCheck` in `ai-gate.ts`): the
 * check's switch stands in for the site's permission, and everything else that keeps text from the model holds.
 * The checks that wait are taken back when the host ends, when the switch or the feature goes off, and when the
 * person blocks the site. A tab whose page goes ends the signal it asked with, which takes its checks back too.
 *
 * Pure: Electron's parts are handed in (`host-parts.ts`). `S` is a session and `P` the host process, and
 * nothing in here looks into either.
 */
import type { AiAddResult, AiState } from '@oriel/contract';
import type { Caller, HostModel } from '../../ai-host/protocol';
import { permissionOrigin } from '../permissions/origin';
import { createStore, type Store } from '../store';
import { type CallingPage, type CheckTab, createAiGate, type GatePermissions } from './ai-gate';
import { aiStateOf, type EngineState, NO_FILE } from './ai-state';
import {
  type AddedModel,
  CATALOGUE,
  type CatalogueModel,
  isAdded,
  isCheckModel,
  isFetched,
  isShipped,
  type KnownModel,
  offeredModels,
  pickModel,
  type ShippedModel,
} from './catalogue';
import type { Check } from './check-types';
import { createChecks } from './checks';
import type { ModelFileFacts } from './gguf-rules';
import {
  createHostSupervisor,
  type HostProcess,
  type HostState,
  LOAD_LIMIT_MS,
  UNLOAD_LIMIT_MS,
} from './host-supervisor';
import type { ModelStore } from './model-store';
import type { HeadRead } from './own-files';
import { addQuestion, type AddQuestion, listedName, MAX_ADDED, ownId } from './own-models';

/** The process that runs the model, and what the browser knows that the rules need. */
export interface AiHostParts<S, P extends HostProcess> {
  /** Starts the host process. */
  readonly fork: () => P;
  /** Sends the pages of a session to this host from now on, or to nobody (`null`). */
  readonly register: (session: S, process: P | null) => void;
  /** The page behind a call, from what the browser itself knows of it. */
  readonly pageOf: (caller: Caller) => CallingPage<S> | undefined;
  /** The ids of the web contents that show pages of a session. */
  readonly contentsOf: (session: S) => readonly number[];
  /**
   * The tab that shows a page, by the page's web contents, from what the browser itself knows of it. Left out,
   * or `undefined`: no tab of Oriel's shows it, and no check runs for it.
   */
  readonly tabOf?: (webContentsId: number) => CheckTab<S> | undefined;
  readonly now: () => number;
  /** Calls `then` once, `ms` from now. Returns a function that calls it off. */
  readonly after: (ms: number, then: () => void) => () => void;
  /**
   * The host runs the engine that answers by rule (`ORIEL_AI_ENGINE=scripted`, which only an unpackaged Oriel
   * takes). Only then may a catalogue the tests give pin a model that checks.
   */
  readonly scripted?: boolean;
  /** The time between two questions to a host at work, when it is not the usual one (`pingEveryOf`). */
  readonly pingEveryMs?: number;
  /** The time the engine may take to read a model's file, when it is not the usual one (`loadLimitOf`). */
  readonly loadLimitMs?: number;
}

/**
 * The longest that whoever deletes a model's file waits for a host to let go of it. The supervisor ends a
 * host sooner than this when it stops answering while it works for a site, or takes too long to read a model
 * or to let go of one. A host that works for no site and never says that it began to let go of the model is
 * neither asked nor timed (`host-supervisor.ts`): that wait ends at this limit alone. The file is then deleted
 * all the same, which fails where an open file cannot be deleted.
 */
export const RELEASE_LIMIT_MS = LOAD_LIMIT_MS + 2 * UNLOAD_LIMIT_MS;

/** What `createAi` needs for the model files a person adds. The disk's side of each is `own-files.ts`. */
export interface OwnModelParts {
  /** The added models the document lists, oldest first. */
  readonly listed: () => readonly AddedModel[];
  /** Deletes the copies in the models folder that belong to none of the models with these ids. */
  readonly sweep: (listed: readonly string[]) => void;
  /**
   * What looks after a model's copy (`own-store.ts`): of a model the document lists, or, with `adding`, of
   * one that is added now from the file at `source`, in which `facts` were read.
   */
  readonly files: (
    model: AddedModel,
    adding?: { readonly source: string; readonly facts: ModelFileFacts },
  ) => ModelStore;
  /** Looks into the file at a path: whether it is a model Oriel runs (`readModelHead`). */
  readonly head: (source: string) => Promise<HeadRead>;
  /** The name of the file at a path, without its folders. */
  readonly nameOf: (source: string) => string;
  /** Four bytes of chance, for a new model's id. */
  readonly chance: () => Uint8Array;
}

/** How the person is asked about a file to add. The window that asked for one does it (`windows/window.ts`). */
export interface AddAsk {
  /** Opens the system's dialog for one model file, and resolves with its path, or `null` for no file. */
  pick(): Promise<string | null>;
  /** Asks the question, and resolves with whether the person wants the file added. */
  confirm(question: AddQuestion): Promise<boolean>;
}

/** How many ids are tried for a new model before giving up. One of chance is free at the first try. */
const ID_TRIES = 8;

export interface AiDeps<S, P extends HostProcess> {
  /** How much memory the computer has, in bytes. It decides which models the computer is offered. */
  readonly totalMemory: number;
  /** The models to choose from. `CATALOGUE` unless an unpackaged Oriel was given one (`app/services.ts`). */
  readonly catalogue?: readonly CatalogueModel[];
  /** Keeps the file of a model to fetch (`model-store.ts`). `null`: there is nowhere to keep one, so none is fetched. */
  readonly files: ((model: CatalogueModel) => ModelStore) | null;
  /**
   * The models that came with this copy of Oriel, and what looks after the file of one (`shipped-store.ts`).
   * They are offered before the catalogue's: a file that is there already need not be fetched.
   */
  readonly shipped?: {
    readonly models: readonly ShippedModel[];
    readonly files: (model: ShippedModel) => ModelStore;
  };
  /** Model files of the person's own. Without it none is listed, and none can be added. */
  readonly own?: OwnModelParts;
  /**
   * The model the person chose, by its id, and the empty text while Oriel is to pick. An id that names no model
   * this computer can use counts as none. Without it Oriel always picks.
   */
  readonly chosen?: Store<string>;
  /**
   * Sets the person's choice back to none, so that Oriel picks again. Asked when the choice names no model this
   * computer can use, and when the file of the chosen model is removed.
   */
  readonly unchoose?: () => void;
  /** Whether the person has switched the feature on. */
  readonly enabled: Store<boolean>;
  /**
   * Whether the person has switched the check of translations on. Left out: it is off. It is read again on
   * every change `enabled` tells of, which is every change of the settings (`app/services.ts`), and before
   * every verdict.
   */
  readonly checking?: () => boolean;
  readonly host: AiHostParts<S, P>;
  /** An extension holds the tab, or controls its window: a kept allow for the model is not used there (`ai-gate.ts`). */
  readonly controlled?: (tabId: string) => boolean;
}

/** A profile whose pages may reach the model. */
export interface AiProfile<S> {
  readonly session: S;
  readonly permissions: GatePermissions;
}

/**
 * What the rest of the main process may ask about the models. `services.ts` names it for Electron's session.
 * The four requests name a model by its id, and do nothing for an id that names none this computer can use.
 */
export interface AiService<S> extends Store<AiState> {
  download(id: string): void;
  /** Stops a download. Of a file the person added it stops the copy, and the model leaves the list. */
  cancel(id: string): void;
  /**
   * Deletes the model's file. When the model was the person's choice, the choice goes back to Oriel's pick. A
   * file the person added leaves the list with its copy; the file it was added from is not touched.
   */
  remove(id: string): void;
  /**
   * Adds a model file of the person's own: they pick one, Oriel looks into it and asks, and on a yes the model
   * is listed at once while its file is copied and checked. Resolves with what became of it. Rejects while no
   * file can be added here (`AiState.canAdd`).
   */
  addFile(ask: AddAsk): Promise<AiAddResult>;
  /**
   * Looks again at the file of a model that came with Oriel, and starts the host again when the model is the
   * one in use.
   */
  restart(id: string): void;
  /**
   * Starts the host, whatever the setting says and whether or not there is a model, and resolves with what its
   * engine computes on, or with `null` when the engine does not start. The packaging check asks this of a
   * packaged Oriel: it is the one place where the engine's native files are loaded from beside the archive.
   */
  probe(): Promise<string | null>;
  /**
   * Has the host put the model in use in memory now, whatever the setting says, and resolves with whether it
   * is there: the engine runs, the model's file is the checked one, and the engine could read it. The
   * packaging check asks this of a packaged Oriel: it is the one place where a host reads a model from where
   * a package keeps it.
   */
  warm(): Promise<boolean>;
  /**
   * Has the model check one sentence of a tab's translated page, when main allows it for that tab now. `null`:
   * no verdict. A correction that comes out of it has passed `acceptBetter`. Never rejects.
   */
  readonly check: Check;
  attach(profile: AiProfile<S>): void;
  detach(session: S): void;
  close(): void;
}

export function createAi<S, P extends HostProcess>(deps: AiDeps<S, P>): AiService<S> {
  const { host } = deps;
  const catalogue = deps.catalogue ?? CATALOGUE;
  const offered = offeredModels(deps.totalMemory, catalogue, deps.shipped?.models);
  /**
   * What pins a model that checks (`isCheckModel`): Oriel's own catalogue, whose files' vocabularies were read.
   * A tests' catalogue pins one only for the engine that answers by rule, which reads no vocabulary at all.
   */
  const checkPins = host.scripted === true ? catalogue : CATALOGUE;
  /** The model Oriel picks while the person has chosen none. Never a file the person added. */
  const picked = pickModel(offered);
  const { own } = deps;
  /**
   * The models from files the person added, oldest first. No id of theirs is an offered model's: no list of
   * Oriel's may name a model so (`isOwnId`).
   */
  const added: AddedModel[] = [];
  try {
    added.push(...(own?.listed() ?? []));
    // What a copy that was never finished left, and what could not be deleted when a model was removed.
    own?.sweep(added.map((each) => each.id));
  } catch {
    console.error('Oriel: the model files that were added could not be looked at.');
  }

  /** Every model this computer can use: those it is offered, then the files the person added. */
  const known = (): readonly KnownModel[] => [...offered, ...added];
  const knownAs = (id: string): KnownModel | null => known().find((each) => each.id === id) ?? null;

  /** The model the person chose, when this computer can use it. */
  function chosenModel(): KnownModel | null {
    const id = deps.chosen?.get() ?? '';
    return id === '' ? null : knownAs(id);
  }

  /** A choice that names no model this computer can use is set back to none: it is nobody's choice here. */
  function settleChoice(): void {
    const id = deps.chosen?.get() ?? '';
    if (id !== '' && !knownAs(id)) {
      deps.unchoose?.();
    }
  }

  /** The model to use: the one the person chose, and else Oriel's pick. */
  const modelToUse = (): KnownModel | null => chosenModel() ?? picked;

  settleChoice();
  /** The model in use. */
  let model = modelToUse();
  /**
   * What looks after each model's file, by the model's id. A model without one has no place on this disk. The
   * file of the model in use is taken up first: whatever the stores do one after another begins with it.
   */
  const stores = new Map<string, ModelStore>();
  for (const each of model ? [model, ...known().filter((other) => other !== model)] : known()) {
    const store = keeper(deps, each);
    if (store) {
      stores.set(each.id, store);
    }
  }
  const storeOf = (of: KnownModel | null): ModelStore | null => (of && stores.get(of.id)) ?? null;
  /** What looks after the file of the model in use. */
  let files = storeOf(model);
  /** A file is being added: its dialogs are open, or it is being looked into. One at a time, for all windows. */
  let adding = false;

  /** The sessions whose pages may reach the model. */
  const sessions = new Set<S>();
  /** The host that listens, when one does. */
  let listening: P | null = null;
  /** The host that listens was told to answer with the model, and nothing has changed since. */
  let configured = false;
  /** Counts what the host was told: what an older telling finds out afterwards is dropped. */
  let telling = 0;
  /** The file was `ready` when it was last looked at. */
  let fileReady = files?.get().kind === 'ready';
  /** The engine's own code cannot run on this computer. Nothing changes that while the browser runs. */
  let unusable = false;
  /** How many `probe()`s and `warm()`s wait for the host: it runs for them. */
  let probing = 0;
  /** A `warm()` that is under way. A second one asked meanwhile gets the same answer. */
  let warming: Promise<boolean> | null = null;
  /** Takes the host's answer to a `warm`, while one is awaited. */
  let warmed: ((ok: boolean) => void) | null = null;
  /**
   * The model whose file the engine of the host that listens may have open: the host was told that it may
   * read it, and has not said since that it let go. A host has one model for as long as it listens.
   */
  let held: string | null = null;
  /** Who looks again when the host that listens holds no file any more. */
  let onLetGo: (() => void)[] = [];
  /** Ends each wait for a file to be let go of, whatever it still waits for. */
  const waits = new Set<() => void>();
  let closed = false;

  /** A session that is gone has nobody to send anywhere. */
  function register(session: S, process: P | null): void {
    try {
      host.register(session, process);
    } catch {
      // The session ended with its profile.
    }
  }

  /**
   * Tells the host which model to answer with: the file when it is `ready` and still the one that was checked,
   * otherwise none. `confirm()` hashes a file again that is not as it was, and says so in the file's state, which
   * brings this function round once more.
   */
  async function tell(): Promise<void> {
    telling += 1;
    const mine = telling;
    configured = false;
    // The model in use now: by the time the file has been looked at, another may be.
    const of = model;
    const store = files;
    if (!listening || !store || !of) {
      return;
    }
    const usable = store.get().kind === 'ready' && (await store.confirm());
    if (mine !== telling) {
      return;
    }
    const path = usable ? store.path() : null;
    const named: HostModel | null =
      path === null ? null : { path, format: of.format, contextTokens: of.contextTokens };
    configured = supervisor.send({ type: 'config', model: named }) && named !== null;
  }

  /** `tell`, whatever happens: a file that cannot be looked at is one nobody is answered from. */
  const retell = (): void => void tell().catch(() => undefined);

  /** The host that listens has let go of the model's file, or is gone: whoever waited for that looks again. */
  function letGo(): void {
    held = null;
    const all = onLetGo;
    onLetGo = [];
    for (const look of all) {
      look();
    }
  }

  /**
   * Resolves once no host has this model's file open, as far as can be told: the host that listens was never
   * let read it or has said that it let go, and every host that was stopped has ended. Whoever deletes a
   * model's file waits for this first (`ModelStore.remove`): where an open file cannot be deleted, on Windows,
   * the file would stay otherwise, and be the model's again.
   *
   * It is an order kept among Oriel's own parts and no safeguard. A host that says it let go when it did not
   * gains nothing: the deletion fails as it did before anybody waited. Never rejects. It never waits past
   * `RELEASE_LIMIT_MS`, nor past the browser's quitting.
   */
  function released(id: string): Promise<void> {
    return new Promise<void>((resolve) => {
      if (closed) {
        resolve();
        return;
      }
      let over = false;
      let callOff = (): void => undefined;
      const end = (): void => {
        if (!over) {
          over = true;
          callOff();
          waits.delete(end);
          resolve();
        }
      };
      const look = (): void => {
        if (over) {
          return;
        }
        if (held === id) {
          onLetGo.push(look);
        } else {
          void supervisor.gone().then(end);
        }
      };
      waits.add(end);
      callOff = host.after(RELEASE_LIMIT_MS, end);
      look();
    });
  }

  /**
   * Answers the host's question whether its engine may read the model's file now. The engine reads the file
   * anew whenever the model was not in memory, which is long after the file was checked for the host's sake:
   * so it is looked at again here, and hashed again when it is not as it was. A no is followed by what the
   * host is to do instead.
   */
  async function mayLoad(id: number): Promise<void> {
    const asker = listening;
    const mine = telling;
    const store = files;
    const of = model;
    let allowed = false;
    try {
      allowed = configured && store !== null && (await store.confirm());
    } catch {
      // A file that cannot be looked at is not the checked one.
    }
    if (listening !== asker) {
      // The host that asked is gone. The one that listens now never asked this, and may have a question of
      // its own under the same number.
      return;
    }
    // What the host was told may have changed while the file was looked at: then it has other news already.
    const stands = mine === telling;
    if (allowed && stands && of) {
      // From this word on the engine may have the file open, until the host says that it has let go of it.
      held = of.id;
    }
    supervisor.send({ type: 'answer', id, allowed: allowed && stands });
    if (!allowed && stands) {
      retell();
    }
  }

  /** Whether a page may be answered now: the engine runs, and the model it was told of is still the checked file. */
  function ready(): boolean {
    if (!configured || !files || supervisor.get().kind !== 'ready') {
      return false;
    }
    if (files.unchanged()) {
      return true;
    }
    // The file is not as it was when it was checked: nobody is answered from it until it has been hashed again.
    retell();
    return false;
  }

  /** Whether the check of translations is on, as the person set it. Whatever cannot be read is off. */
  function checking(): boolean {
    try {
      return !closed && (deps.checking?.() ?? false);
    } catch {
      return false;
    }
  }

  const checks = createChecks({
    send: (message) => supervisor.send(message),
    after: host.after,
  });

  const supervisor = createHostSupervisor<P>({
    fork: host.fork,
    now: host.now,
    after: host.after,
    pingEveryMs: host.pingEveryMs,
    loadLimitMs: host.loadLimitMs,
    up(process) {
      listening = process;
      for (const session of sessions) {
        register(session, process);
      }
      retell();
    },
    down() {
      listening = null;
      configured = false;
      telling += 1;
      // A host that is gone has put nothing in memory.
      warmed?.(false);
      // Nor does it hold a file, once it has ended (`supervisor.gone`).
      letGo();
      gate.reset();
      // Nor will it answer the checks it was given.
      checks.reset();
      for (const session of sessions) {
        register(session, null);
      }
    },
    heard(message) {
      switch (message.type) {
        case 'ask':
          gate.ask(message);
          break;
        case 'cancel':
          gate.cancel(message.id);
          break;
        case 'load':
          void mayLoad(message.id);
          break;
        case 'warmed':
          warmed?.(message.ok);
          break;
        case 'done':
        case 'failed': {
          // The answer frees its check's place with the host, whatever the switch says. A verdict that comes
          // after the person switched the check off is nobody's, and nor is any other.
          const on = checking();
          checks.heard(message, on);
          if (!on) {
            checks.dropAll();
          }
          break;
        }
        case 'phase':
          // How long each may take is the supervisor's to count. Here, the end of an unload frees the file.
          if (message.phase === 'unload' && message.done) {
            letGo();
          }
          break;
      }
    },
  });

  const gate = createAiGate<S>({
    enabled: () => !closed && deps.enabled.get(),
    ready,
    struck: (origin) => supervisor.struck(origin),
    pageOf: host.pageOf,
    contentsOf: host.contentsOf,
    send: (message) => supervisor.send(message),
    checking,
    checkModel: () => isCheckModel(model, checkPins),
    blocked: (_profile, origin) => checks.dropSite(origin),
    controlled: deps.controlled,
  });

  /** Takes back every check that waits once the check or the feature is off. */
  function followChecks(): void {
    if (!checking() || !deps.enabled.get()) {
      checks.dropAll();
    }
  }

  function engine(): EngineState {
    if (unusable) {
      return 'unusable';
    }
    return supervisor.get().kind === 'stopped' ? 'stopped' : 'ok';
  }
  /**
   * Whether a file of the person's own can be added: there is somewhere to keep one, the list has room, and
   * the engine can run here. An add that is under way does not change the answer: a second one is told to wait.
   */
  const canAdd = (): boolean =>
    !closed && !unusable && own !== undefined && added.length < MAX_ADDED;
  const stateNow = (): AiState =>
    aiStateOf({
      models: known().map((each) => ({ model: each, file: stores.get(each.id)?.get() ?? NO_FILE })),
      chosen: chosenModel()?.id ?? null,
      picked: picked?.id ?? null,
      engine: engine(),
      canAdd: canAdd(),
    });
  const store = createStore<AiState>(stateNow());
  /** Publishes the slice when it says something else than it did. */
  function publish(): void {
    const next = stateNow();
    if (JSON.stringify(next) !== JSON.stringify(store.get())) {
      store.set(next);
    }
  }

  /** The host runs while the feature is on and the model in use could be kept here, and for a probe. */
  function follow(): void {
    supervisor.want(
      !closed && !unusable && (probing > 0 || (files !== null && deps.enabled.get())),
    );
  }

  /**
   * Takes another model into use when the person's choice names another. The host that answered with the model
   * before ends, and with it every conversation and whatever was still being found out for that model (`down`).
   * The host that starts in its place hears of the new model alone.
   */
  function rechoose(): void {
    settleChoice();
    const next = modelToUse();
    if (next !== model) {
      const ran = supervisor.get().kind !== 'off';
      model = next;
      files = storeOf(next);
      fileReady = files?.get().kind === 'ready';
      follow();
      if (ran) {
        // Nothing happens here when the host is not wanted any more: `follow` has ended it then.
        supervisor.restart();
      }
    }
    // Whose choice the model in use is belongs to the slice too, also when the model stays the same.
    publish();
  }

  supervisor.subscribe((state) => {
    if (state.kind === 'unusable' && !unusable) {
      // Starting it again would end the same way: it is left alone until the browser starts anew.
      unusable = true;
      follow();
    }
    publish();
  });
  /** Ends the listening to each model's file, by the model's id. */
  const stopFiles = new Map<string, () => void>();
  /** Listens to what becomes of a model's file. */
  function watch(id: string, store: ModelStore): void {
    stopFiles.set(
      id,
      store.subscribe((file) => {
        // Only the file of the model in use is the host's business.
        if (store === files) {
          const nowReady = file.kind === 'ready';
          if (nowReady !== fileReady) {
            fileReady = nowReady;
            retell();
          }
        }
        publish();
      }),
    );
  }
  for (const [id, store] of stores) {
    watch(id, store);
  }
  const stopEnabled = deps.enabled.subscribe(() => {
    followChecks();
    follow();
  });
  const stopChosen = deps.chosen?.subscribe(rechoose);
  follow();

  function probe(): Promise<string | null> {
    return new Promise<string | null>((resolve) => {
      let settled = false;
      let stop = (): void => undefined;
      const look = (state: HostState): void => {
        // An engine that cannot run here is known by `unusable`: its host is not wanted from then on, and
        // the supervisor says `off` for it.
        const over = state.kind === 'ready' || state.kind === 'stopped' || unusable;
        // Off or starting: the answer is still to come, unless the browser is quitting.
        if (settled || !(over || closed)) {
          return;
        }
        settled = true;
        stop();
        probing -= 1;
        // The host goes again unless the feature, or somebody else who waits, keeps it.
        follow();
        resolve(state.kind === 'ready' ? state.device : null);
      };
      probing += 1;
      stop = supervisor.subscribe(look);
      follow();
      look(supervisor.get());
    });
  }

  /** The host's answer to a `warm`, or no when no host listens or the one that does goes first. */
  function hostWarmed(): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      warmed = (ok) => {
        warmed = null;
        resolve(ok);
      };
      if (!supervisor.send({ type: 'warm' })) {
        warmed(false);
      }
    });
  }

  async function warmHost(): Promise<boolean> {
    // The host is kept for the whole question: a probe by itself lets it go once the engine has answered.
    probing += 1;
    try {
      if ((await probe()) === null) {
        return false;
      }
      if (!configured) {
        // The host has not been told of the model yet, or was told of none: the file is looked at once more.
        await tell().catch(() => undefined);
      }
      // The host loads what it was told of, and nothing when it was told of nothing.
      return configured && !closed && (await hostWarmed());
    } finally {
      probing -= 1;
      follow();
    }
  }

  /**
   * Takes a file the person added off the list, and deletes Oriel's copy of it, whole or not. When it was the
   * model in use, the computer goes back to the one Oriel picks first, so that the host that may hold the
   * file ends before the file is deleted.
   */
  function dropAdded(of: AddedModel): void {
    const copy = stores.get(of.id);
    added.splice(added.indexOf(of), 1);
    stopFiles.get(of.id)?.();
    stopFiles.delete(of.id);
    stores.delete(of.id);
    // The choice names no model now, when it named this one: `rechoose` sets it back, takes up the pick, and
    // publishes the list without this model.
    rechoose();
    // The store goes on by itself until the copy is deleted, which waits for the host that may still have it
    // open. Nothing listens to the store any more.
    copy?.remove(() => released(of.id));
  }

  /** An id for a model that is added now: one that no model here has. */
  function freeId(parts: OwnModelParts): string {
    for (let tries = 0; tries < ID_TRIES; tries += 1) {
      const id = ownId(parts.chance());
      if (!knownAs(id)) {
        return id;
      }
    }
    throw new Error('ai:add-file: no id is free');
  }

  async function addFile(ask: AddAsk): Promise<AiAddResult> {
    if (!own || !canAdd()) {
      throw new Error('ai:add-file: no file can be added here');
    }
    if (adding) {
      return { kind: 'refused', reason: 'busy' };
    }
    adding = true;
    try {
      const source = await ask.pick();
      if (source === null) {
        return { kind: 'cancelled' };
      }
      const head = await own.head(source);
      if (head.kind === 'refused') {
        return { kind: 'refused', reason: head.reason };
      }
      const { facts, sizeBytes } = head;
      const name = listedName(
        own.nameOf(source),
        known().map((each) => each.name),
      );
      const wanted = await ask.confirm(addQuestion({ name, facts, sizeBytes }));
      // The question was open for as long as the person liked: what could be added then may not be now.
      if (!wanted || !canAdd()) {
        return { kind: 'cancelled' };
      }
      const of: AddedModel = {
        id: freeId(own),
        name,
        sizeBytes,
        format: facts.format,
        contextTokens: facts.contextTokens,
        origin: 'added',
      };
      // Listed from now on, while its file is copied and checked.
      const copy = own.files(of, { source, facts });
      added.push(of);
      stores.set(of.id, copy);
      watch(of.id, copy);
      publish();
      return { kind: 'added', id: of.id };
    } finally {
      adding = false;
    }
  }

  return {
    get: store.get,
    subscribe: store.subscribe,
    download: (id) => stores.get(id)?.download(),

    cancel(id) {
      const of = knownAs(id);
      if (of && isAdded(of)) {
        // Nothing is kept of a copy that was stopped: the model leaves the list.
        if (stores.get(id)?.get().kind === 'copying') {
          dropAdded(of);
        }
        return;
      }
      stores.get(id)?.cancel();
    },

    remove(id) {
      const of = knownAs(id);
      if (of && isAdded(of)) {
        dropAdded(of);
        return;
      }
      // A file that came with Oriel is the app's, not the person's to delete.
      if (!of || !isFetched(of)) {
        return;
      }
      // The file says `absent` at once, and the host is told to let go of it (`watch`). Its bytes go once it has.
      stores.get(id)?.remove(() => released(id));
      if (of === chosenModel()) {
        // A model without its file answers nobody: the computer goes back to the one Oriel picks.
        deps.unchoose?.();
      }
    },

    addFile,

    restart(id) {
      const of = knownAs(id);
      if (!of) {
        return;
      }
      // A model that came with Oriel is said to have stopped when its file is not the one the package listed.
      // Asking again looks at that file again; nothing is ever fetched for it. Nothing is asked of a file that
      // was added: there is nowhere to get it from again.
      if (isShipped(of)) {
        stores.get(id)?.download();
      }
      // The host runs the model in use and no other.
      if (of === model) {
        supervisor.restart();
      }
    },

    probe,

    warm() {
      warming ??= warmHost().finally(() => {
        warming = null;
      });
      return warming;
    },

    async check(request, signal) {
      try {
        if (!checking()) {
          return null;
        }
        const { webContentsId, url, from, to, source, translation } = request;
        const tab = host.tabOf?.(webContentsId);
        // The run read its page at `url`. A tab that shows another site by now is not that page's.
        const site = typeof url === 'string' ? permissionOrigin(url) : null;
        if (!tab || site === null || site !== permissionOrigin(tab.url)) {
          return null;
        }
        const origin = gate.mayCheck(tab);
        if (origin === null) {
          return null;
        }
        return await checks.run(
          { tab: webContentsId, origin, from, to, source, translation },
          signal,
        );
      } catch {
        return null;
      }
    },

    attach(profile) {
      sessions.add(profile.session);
      gate.attach({ key: profile.session, permissions: profile.permissions });
      if (listening) {
        register(profile.session, listening);
      }
    },

    detach(session) {
      if (sessions.delete(session)) {
        gate.detach(session);
        register(session, null);
      }
    },

    close() {
      closed = true;
      checks.reset();
      stopEnabled();
      stopChosen?.();
      for (const stop of stopFiles.values()) {
        stop();
      }
      supervisor.close();
      // Nobody waits for a host any more. A store that was still to delete a file does so as it closes.
      for (const end of [...waits]) {
        end();
      }
      for (const store of stores.values()) {
        store.close();
      }
    },
  };
}

/**
 * What looks after a model's file, or `null` when there is nothing that could (no folder to fetch into) or it
 * cannot be made: the browser goes without that model then.
 */
function keeper<S, P extends HostProcess>(
  deps: AiDeps<S, P>,
  model: KnownModel,
): ModelStore | null {
  try {
    if (isAdded(model)) {
      return deps.own?.files(model) ?? null;
    }
    if (isFetched(model)) {
      return deps.files?.(model) ?? null;
    }
    return deps.shipped?.files(model) ?? null;
  } catch {
    console.error("Oriel: the model's file has no place on the disk.");
    return null;
  }
}
