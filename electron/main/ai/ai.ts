/**
 * The language model on this computer, put together: which model the computer is offered, where its file stands
 * (`model-store.ts`), the process that runs it (`host-supervisor.ts`) and who may use it (`ai-gate.ts`). This
 * module holds no rule of its own. It says to each part what the others found out, and publishes the `ai` slice.
 *
 * The host runs while the person has the feature switched on, so that a computer the engine cannot run on is
 * known before anybody fetches gigabytes for it. It is told which file to load only once that file is checked,
 * and told to let go of it as soon as it is not. It asks again each time its engine is about to read the file,
 * and the file is looked at again before the answer. Switching the feature off ends the process, and with it
 * every conversation.
 *
 * Pure: Electron's parts are handed in (`host-parts.ts`). `S` is a session and `P` the host process, and
 * nothing in here looks into either.
 */
import type { AiState } from '@oriel/contract';
import type { Caller, HostModel } from '../../ai-host/protocol';
import { createStore, type Store } from '../store';
import { type CallingPage, createAiGate, type GatePermissions } from './ai-gate';
import { aiStateOf, type EngineState, NO_FILE } from './ai-state';
import {
  CATALOGUE,
  type CatalogueModel,
  isFetched,
  type OfferedModel,
  offeredModels,
  pickModel,
  type ShippedModel,
} from './catalogue';
import { createHostSupervisor, type HostProcess, type HostState } from './host-supervisor';
import type { ModelStore } from './model-store';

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
  readonly now: () => number;
  /** Calls `then` once, `ms` from now. Returns a function that calls it off. */
  readonly after: (ms: number, then: () => void) => () => void;
  /** The time between two questions to a host at work, when it is not the usual one (`pingEveryOf`). */
  readonly pingEveryMs?: number;
}

export interface AiDeps<S, P extends HostProcess> {
  /** How much memory the computer has, in bytes. It decides which model the computer is offered. */
  readonly totalMemory: number;
  /** The models to choose from. `CATALOGUE` unless an unpackaged Oriel was given one (`app/services.ts`). */
  readonly catalogue?: readonly CatalogueModel[];
  /** Keeps the offered model's file (`model-store.ts`). `null`: there is nowhere to keep it, so none is fetched. */
  readonly files: ((model: CatalogueModel) => ModelStore) | null;
  /**
   * The models that came with this copy of Oriel, and what looks after the file of one (`shipped-store.ts`).
   * They are offered before the catalogue's: a file that is there already need not be fetched.
   */
  readonly shipped?: {
    readonly models: readonly ShippedModel[];
    readonly files: (model: ShippedModel) => ModelStore;
  };
  /** Whether the person has switched the feature on. */
  readonly enabled: Store<boolean>;
  readonly host: AiHostParts<S, P>;
}

/** A profile whose pages may reach the model. */
export interface AiProfile<S> {
  readonly session: S;
  readonly permissions: GatePermissions;
}

/** What the rest of the main process may ask about the model. `services.ts` names it for Electron's session. */
export interface AiService<S> extends Store<AiState> {
  download(): void;
  cancel(): void;
  remove(): void;
  restart(): void;
  /**
   * Starts the host, whatever the setting says and whether or not there is a model, and resolves with what its
   * engine computes on, or with `null` when the engine does not start. The packaging check asks this of a
   * packaged Oriel: it is the one place where the engine's native files are loaded from beside the archive.
   */
  probe(): Promise<string | null>;
  /**
   * Has the host put the offered model in memory now, whatever the setting says, and resolves with whether it
   * is there: the engine runs, the model's file is the checked one, and the engine could read it. The
   * packaging check asks this of a packaged Oriel: it is the one place where a host reads a model from where
   * a package keeps it.
   */
  warm(): Promise<boolean>;
  attach(profile: AiProfile<S>): void;
  detach(session: S): void;
  close(): void;
}

export function createAi<S, P extends HostProcess>(deps: AiDeps<S, P>): AiService<S> {
  const { host } = deps;
  const model = pickModel(
    offeredModels(deps.totalMemory, deps.catalogue ?? CATALOGUE, deps.shipped?.models),
  );
  const files = model ? keeper(deps, model) : null;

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
    if (!listening || !files || !model) {
      return;
    }
    const usable = files.get().kind === 'ready' && (await files.confirm());
    if (mine !== telling) {
      return;
    }
    const path = usable ? files.path() : null;
    const named: HostModel | null =
      path === null ? null : { path, format: model.format, contextTokens: model.contextTokens };
    configured = supervisor.send({ type: 'config', model: named }) && named !== null;
  }

  /** `tell`, whatever happens: a file that cannot be looked at is one nobody is answered from. */
  const retell = (): void => void tell().catch(() => undefined);

  /**
   * Answers the host's question whether its engine may read the model's file now. The engine reads the file
   * anew whenever the model was not in memory, which is long after the file was checked for the host's sake:
   * so it is looked at again here, and hashed again when it is not as it was. A no is followed by what the
   * host is to do instead.
   */
  async function mayLoad(id: number): Promise<void> {
    const asker = listening;
    const mine = telling;
    let allowed = false;
    try {
      allowed = configured && files !== null && (await files.confirm());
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

  const supervisor = createHostSupervisor<P>({
    fork: host.fork,
    now: host.now,
    after: host.after,
    pingEveryMs: host.pingEveryMs,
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
      gate.reset();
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
  });

  function engine(): EngineState {
    if (unusable) {
      return 'unusable';
    }
    return supervisor.get().kind === 'stopped' ? 'stopped' : 'ok';
  }
  const stateNow = (): AiState =>
    aiStateOf({ model, file: files?.get() ?? NO_FILE, engine: engine() });
  const store = createStore<AiState>(stateNow());
  /** Publishes the slice when it says something else than it did. */
  function publish(): void {
    const next = stateNow();
    if (JSON.stringify(next) !== JSON.stringify(store.get())) {
      store.set(next);
    }
  }

  /** The host runs while the feature is on and there is a model that could be kept here, and for a probe. */
  function follow(): void {
    supervisor.want(
      !closed && !unusable && (probing > 0 || (files !== null && deps.enabled.get())),
    );
  }

  supervisor.subscribe((state) => {
    if (state.kind === 'unusable' && !unusable) {
      // Starting it again would end the same way: it is left alone until the browser starts anew.
      unusable = true;
      follow();
    }
    publish();
  });
  const stopFiles = files?.subscribe((file) => {
    const nowReady = file.kind === 'ready';
    if (nowReady !== fileReady) {
      fileReady = nowReady;
      retell();
    }
    publish();
  });
  const stopEnabled = deps.enabled.subscribe(follow);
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

  return {
    get: store.get,
    subscribe: store.subscribe,
    download: () => files?.download(),
    cancel: () => files?.cancel(),
    remove: () => files?.remove(),
    restart() {
      // A model that came with Oriel is said to have stopped when its file is not the one the package listed.
      // Asking again looks at that file again; nothing is ever fetched for it.
      if (model && !isFetched(model)) {
        files?.download();
      }
      supervisor.restart();
    },

    probe,

    warm() {
      warming ??= warmHost().finally(() => {
        warming = null;
      });
      return warming;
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
      stopEnabled();
      stopFiles?.();
      supervisor.close();
      files?.close();
    },
  };
}

/**
 * What looks after the offered model's file, or `null` when there is nothing that could (no folder to fetch
 * into) or it cannot be made: the browser starts without a model then.
 */
function keeper<S, P extends HostProcess>(
  deps: AiDeps<S, P>,
  model: OfferedModel,
): ModelStore | null {
  try {
    if (isFetched(model)) {
      return deps.files?.(model) ?? null;
    }
    return deps.shipped?.files(model) ?? null;
  } catch {
    console.error("Oriel: the model's file has no place on the disk.");
    return null;
  }
}
