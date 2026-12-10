/**
 * Page translation in the main process: what each tab's page is in, whether it is offered, fetched,
 * translated or failed, and the languages' files. The tab controller tells it when a page is ready or gone;
 * the window tells it what the person asked; it tells them back through `onChange` and `languages`.
 *
 * - **A document's token.** Each document is known by the token its script took. `pageReady` always probes
 *   with a new token first, the only call that carries the script's text: a document that takes it is new, and
 *   whatever the tab had is stopped and forgotten. One that refuses it is asked, without the script, for the
 *   tab's own token (`find`), and answers as the same document, or not at all, which leaves everything as it
 *   is. A token goes with the script once, so no two documents ever hold one token, and a call that carries a
 *   token can act in one document only: Electron may run a call in the document after the one it was meant
 *   for. When nothing answers, the probe is made again with a token of its own, `PAGE_TRIES` rounds in all;
 *   each round's token that no document answered to is kept as a stray, so that the document that took it
 *   late is known by it.
 * - **Each tab's calls to its page go one at a time**, in the order they were made. So a probe never passes a
 *   run's call, a restore lands after the last write, and a call of a run that was stopped is never sent.
 * - **Oriel never fetches a language unasked.** A page is translated by itself only in a language marked
 *   "always" whose files are here; a private tab and a profile that keeps nothing fetch nothing.
 * - **One probe of a tab waits at a time**: a `pageReady` that comes while one waits takes its place.
 * - **A run that fails** puts the page back as it was, and the next run starts with a restore of its own.
 * - **The engine stops twice for one site**, and that site is not translated again until Oriel starts anew.
 *
 * Nothing a page says is trusted or logged. Pure: no Electron, no Node.
 */
import { type LanguagePair, NO_TRANSLATION, type TabTranslation } from '@oriel/contract';

import { MAX_PAGE_CHECKS } from '../ai/check-types';
import { permissionOrigin } from '../permissions/origin';
import { createStore } from '../store';
import { detect } from './detect';
import { type JobCounts, type JobEnd, PAGE_RETRY_MS, PAGE_TRIES, runTabJob } from './tab-job';
import type {
  EngineSites,
  PageDoor,
  PackState,
  Probe,
  TabFacts,
  Translation,
  TranslationDeps,
} from './types';

/** The language every page is translated into, in this version. */
export const TARGET = 'en';

/** How many tabs' stray tokens are kept, at most, and how many of one tab: two probes' worth (see `strays`). */
const STRAYS_KEPT = 64;
const STRAYS_A_TAB = 2 * PAGE_TRIES;

/** One run of a tab: its stop, and the language it translates from. */
interface Run {
  readonly controller: AbortController;
  readonly from: string;
}

/** What the service knows of a tab whose page is ready, for the document its token names. */
interface Tab {
  facts: TabFacts;
  door: PageDoor;
  /** The token the document took; `null` until one did. */
  token: string | null;
  /** The language that was offered, or translated by itself: where Show original and Cancel go back to. */
  offered: string | null;
  /** Checks sent for this document, across its runs. */
  checks: number;
  /** The run, until it is stopped or fails. A run that has translated the page keeps it for its checks. */
  run: Run | null;
  /** The language whose download the tab waits for. */
  waiting: string | null;
  state: TabTranslation;
  /** The tab's calls to its page, one after the other. */
  queue: Promise<unknown>;
  /** The tab failed in this document: its next run begins with a restore. */
  restoreFirst: boolean;
  /** A probe waits in `queue`, and has not started. */
  probeWaiting: boolean;
}

/** A state of one tab. */
function stateOf(
  phase: TabTranslation['phase'],
  fields: Partial<Omit<TabTranslation, 'phase'>> = {},
): TabTranslation {
  return { ...NO_TRANSLATION, phase, ...fields };
}

function sameState(one: TabTranslation, other: TabTranslation): boolean {
  return (
    one.phase === other.phase &&
    one.from === other.from &&
    one.to === other.to &&
    one.done === other.done &&
    one.total === other.total &&
    one.partial === other.partial &&
    one.checked === other.checked &&
    one.changed === other.changed &&
    one.problem === other.problem
  );
}

/** The site a run's failures are counted for: the origin of the tab's address, or the address itself. */
const siteOf = (url: string): string => permissionOrigin(url) ?? url;

/** `work`'s value, or `null` when it throws or rejects. */
async function settled<T>(work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch {
    return null;
  }
}

export function createTranslation(deps: TranslationDeps): Translation {
  const tabs = new Map<string, Tab>();
  const listeners = new Set<(tabId: string) => void>();
  /** Engine failures by site, in this run of Oriel: the pictures service counts in it too (`sites`). */
  const failures = new Map<string, number>();
  const sites: EngineSites = {
    blocked: (url) => (failures.get(siteOf(url)) ?? 0) >= 2,
    stopped: (url) => {
      const site = siteOf(url);
      failures.set(site, (failures.get(site) ?? 0) + 1);
    },
  };
  /**
   * For each tab, the newest first, the tokens that went with the script and that no document answered to: a
   * document may have taken one late. Each was never sent in anything but a probe, so it may be asked for with
   * `find`, which carries no script.
   */
  const strays = new Map<string, readonly string[]>();
  let closed = false;

  // ---------------------------------------------------------------------------------------------------------
  // The languages.

  const pairsNow = (): readonly LanguagePair[] => {
    const always = new Set(deps.always.get());
    return deps.packs.get().map((pack) => ({
      from: pack.from,
      to: pack.to,
      sizeBytes: pack.sizeBytes,
      files: pack.files,
      always: always.has(pack.from),
    }));
  };
  const languages = createStore<readonly LanguagePair[]>(pairsNow());

  const packOf = (from: string): PackState | undefined =>
    deps.packs.get().find((pack) => pack.from === from);
  const isAlways = (from: string): boolean => deps.always.get().includes(from);
  const filesReady = (from: string): boolean => packOf(from)?.files.kind === 'ready';

  // ---------------------------------------------------------------------------------------------------------
  // State.

  const tell = (tabId: string): void => {
    for (const listener of [...listeners]) {
      listener(tabId);
    }
  };

  const setState = (tab: Tab, next: TabTranslation): void => {
    if (sameState(tab.state, next)) {
      return;
    }
    tab.state = next;
    tell(tab.facts.id);
  };

  /** Whether `tab` is still what the service knows of its tab, and not a document it has forgotten. */
  const current = (tab: Tab): boolean => !closed && tabs.get(tab.facts.id) === tab;

  /** Where Show original and a cancelled download go back to: offered, or nothing. */
  const resting = (tab: Tab): TabTranslation =>
    tab.offered === null ? NO_TRANSLATION : stateOf('offered', { from: tab.offered });

  const stopRun = (tab: Tab): void => {
    tab.run?.controller.abort();
    tab.run = null;
    tab.waiting = null;
  };

  /** Runs `work` after every call the tab has made to its page. */
  const enqueue = <T>(tab: Tab, work: () => Promise<T>): Promise<T> => {
    const next = tab.queue.then(work, work);
    tab.queue = next.catch(() => undefined);
    return next;
  };

  /** A call to the page that is sent only when its turn comes and the run has not been stopped by then. */
  const pageCall = <T>(tab: Tab, signal: AbortSignal, work: () => Promise<T>): Promise<T | null> =>
    enqueue(tab, () => (signal.aborted ? Promise.resolve(null) : settled(work)));

  /** Resolves after `ms`. */
  const pause = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      deps.timers.setTimeout(resolve, ms);
    });

  /**
   * Asks the page, in the tab's turn, to put back what was written under `token`: `PAGE_TRIES` times at most,
   * `PAGE_RETRY_MS` apart, until it says it did, and while the tab is still in that document.
   */
  const restorePage = (tab: Tab, token: string): void => {
    void enqueue(tab, async () => {
      for (let tries = 0; tries < PAGE_TRIES; tries += 1) {
        if (tries > 0) {
          await pause(PAGE_RETRY_MS);
        }
        if (!current(tab) || tab.token !== token) {
          return;
        }
        const door = tab.door;
        if ((await settled(() => deps.script.restore(door, token))) === true) {
          return;
        }
      }
    });
  };

  // ---------------------------------------------------------------------------------------------------------
  // A run.

  const startRun = (tab: Tab, from: string): void => {
    const token = tab.token;
    if (token === null) {
      return;
    }
    stopRun(tab);
    const controller = new AbortController();
    const run: Run = { controller, from };
    const { signal } = controller;
    const door = tab.door;
    const restoreFirst = tab.restoreFirst;
    tab.restoreFirst = false;
    tab.run = run;
    setState(tab, stateOf('working', { from }));

    const progress = (counts: JobCounts): void => {
      if (!current(tab) || tab.run !== run) {
        return;
      }
      const { phase } = tab.state;
      if (phase === 'working' || phase === 'translated') {
        setState(tab, { ...tab.state, ...counts });
      }
    };
    const end = (ended: JobEnd): void => {
      if (!current(tab) || tab.run !== run || ended.kind === 'stopped') {
        return;
      }
      if (ended.kind === 'translated') {
        setState(tab, { ...tab.state, phase: 'translated', partial: ended.partial });
        return;
      }
      stopRun(tab);
      let problem: TabTranslation['problem'] = ended.problem;
      if (ended.problem === 'engine') {
        sites.stopped(tab.facts.url);
        if (sites.blocked(tab.facts.url)) {
          problem = 'site';
        }
      }
      // The page goes back to what it was, and the counts to nothing.
      setState(tab, stateOf('failed', { from, problem }));
      restorePage(tab, token);
    };

    void runTabJob({
      from,
      to: TARGET,
      webContentsId: tab.facts.webContentsId,
      url: tab.facts.url,
      page: {
        collect: () => pageCall(tab, signal, () => deps.script.collect(door, token, from)),
        apply: (writes) => pageCall(tab, signal, () => deps.script.apply(door, token, writes)),
        restore: async () =>
          (await pageCall(tab, signal, () => deps.script.restore(door, token))) === true,
      },
      restoreFirst,
      engine: deps.engine,
      check: deps.check,
      checkOn: () => deps.settings.check(),
      doubtful: deps.doubtful,
      takeCheck: () => {
        if (tab.checks >= MAX_PAGE_CHECKS) {
          return false;
        }
        tab.checks += 1;
        return true;
      },
      timers: deps.timers,
      signal,
      progress,
    })
      .then(end, () => {
        end({ kind: 'failed', problem: 'engine' });
      })
      // A listener that throws while it is told must not leave a rejection that nobody handles.
      .catch(() => undefined);
  };

  /** Whether the engine has stopped twice for the tab's site in this run of Oriel. */
  const siteBlocked = (tab: Tab): boolean => sites.blocked(tab.facts.url);

  /** What the tab does about a language whose files are not ready. */
  const fetchFor = (tab: Tab, from: string): void => {
    if (tab.facts.private || !deps.packs.writable || packOf(from) === undefined) {
      setState(tab, stateOf('failed', { from, problem: 'files' }));
      return;
    }
    tab.waiting = from;
    setState(tab, stateOf('fetching', { from }));
    if (packOf(from)?.files.kind !== 'downloading') {
      deps.packs.download(from);
    }
    if (tab.waiting !== from || !current(tab)) {
      // The store answered at once, and the tab has moved on already.
      return;
    }
    const files = packOf(from)?.files.kind;
    if (files === 'ready') {
      tab.waiting = null;
      startRun(tab, from);
    } else if (files !== 'downloading') {
      // Nothing was started.
      tab.waiting = null;
      setState(tab, stateOf('failed', { from, problem: 'files' }));
    }
  };

  /** The tabs that wait for a download, told where it stands. */
  const downloadsMoved = (): void => {
    for (const tab of [...tabs.values()]) {
      const from = tab.waiting;
      if (from === null) {
        continue;
      }
      const files = packOf(from)?.files.kind;
      if (files === 'downloading') {
        continue;
      }
      tab.waiting = null;
      if (files === 'ready') {
        startRun(tab, from);
      } else if (files === 'failed') {
        setState(tab, stateOf('failed', { from, problem: 'files' }));
      } else {
        // Cancelled, or the pair is gone.
        setState(tab, resting(tab));
      }
    }
  };

  // ---------------------------------------------------------------------------------------------------------
  // Documents.

  /** The tab's page is a new document, which holds `token`: whatever the tab had is forgotten. */
  const newDocument = (tab: Tab, token: string, probe: Probe): void => {
    stopRun(tab);
    tab.token = token;
    tab.offered = null;
    tab.checks = 0;
    tab.restoreFirst = false;
    const found = detect(
      probe,
      deps.packs.get().map((pack) => pack.from),
      TARGET,
    );
    if (found === null) {
      setState(tab, NO_TRANSLATION);
      return;
    }
    const always = isAlways(found) && filesReady(found);
    const offer = deps.settings.offer();
    if (siteBlocked(tab)) {
      setState(
        tab,
        always || offer ? stateOf('failed', { from: found, problem: 'site' }) : NO_TRANSLATION,
      );
      return;
    }
    if (always) {
      tab.offered = found;
      startRun(tab, found);
    } else if (offer) {
      tab.offered = found;
      setState(tab, stateOf('offered', { from: found }));
    } else {
      setState(tab, NO_TRANSLATION);
    }
  };

  /** Keeps `token` as the newest stray of the tab. */
  const keepStray = (tabId: string, token: string): void => {
    const list = [token, ...(strays.get(tabId) ?? []).filter((one) => one !== token)];
    strays.delete(tabId);
    strays.set(tabId, list.slice(0, STRAYS_A_TAB));
    for (const oldest of strays.keys()) {
      if (strays.size <= STRAYS_KEPT) {
        break;
      }
      strays.delete(oldest);
    }
  };

  const dropStray = (tabId: string, token: string): void => {
    const list = (strays.get(tabId) ?? []).filter((one) => one !== token);
    if (list.length > 0) {
      strays.set(tabId, list);
    } else {
      strays.delete(tabId);
    }
  };

  /**
   * The probes of `pageReady`, in the tab's turn. Each round's token goes with the script in that round's probe,
   * and never again; the tab's own token and the strays are asked for with `find`.
   */
  const probe = async (tab: Tab): Promise<void> => {
    if (!current(tab)) {
      // The tab left its document while the probe waited: there is nothing to ask, and no token to make.
      return;
    }
    const tabId = tab.facts.id;
    for (let round = 0; round < PAGE_TRIES; round += 1) {
      if (round > 0) {
        await pause(PAGE_RETRY_MS);
      }
      if (!current(tab)) {
        return;
      }
      const fresh = deps.token();
      const door = tab.door;
      const first = await settled(() => deps.script.probe(door, fresh));
      if (first !== null && current(tab)) {
        // A document takes the first token it is given: this one has none of Oriel's.
        newDocument(tab, fresh, first);
        return;
      }
      // A document may have taken the token without its answer reaching main: from now on it is asked for.
      keepStray(tabId, fresh);
      const earlier = (strays.get(tabId) ?? []).filter((stray) => stray !== fresh);
      if (!current(tab)) {
        return;
      }
      const own = tab.token;
      if (own !== null) {
        const same = await settled(() => deps.script.find(door, own));
        if (!current(tab)) {
          return;
        }
        if (same !== null) {
          // The same document as before: everything stays.
          return;
        }
      }
      // A probe that came too late for an earlier document of the tab may have reached this one.
      for (const stray of earlier) {
        const found = await settled(() => deps.script.find(door, stray));
        if (!current(tab)) {
          return;
        }
        if (found !== null) {
          dropStray(tabId, stray);
          newDocument(tab, stray, found);
          return;
        }
      }
    }
    // Nothing answered: whatever the tab had stays as it is.
  };

  // ---------------------------------------------------------------------------------------------------------

  const stopPacks = deps.packs.subscribe(() => {
    if (closed) {
      return;
    }
    languages.set(pairsNow());
    downloadsMoved();
  });

  return {
    stateOf: (tabId) => tabs.get(tabId)?.state ?? NO_TRANSLATION,

    pageReady(facts, door) {
      if (closed) {
        return;
      }
      let tab = tabs.get(facts.id);
      if (tab) {
        tab.facts = facts;
        tab.door = door;
      } else {
        tab = {
          facts,
          door,
          token: null,
          offered: null,
          checks: 0,
          run: null,
          waiting: null,
          state: NO_TRANSLATION,
          queue: Promise.resolve(),
          restoreFirst: false,
          probeWaiting: false,
        };
        tabs.set(facts.id, tab);
      }
      // A probe that waits already takes this one's place: it reads the tab's facts and door when it starts.
      if (tab.probeWaiting) {
        return;
      }
      tab.probeWaiting = true;
      const known = tab;
      void enqueue(known, () => {
        known.probeWaiting = false;
        return probe(known);
      });
    },

    pageGone(tabId) {
      const tab = tabs.get(tabId);
      if (!tab) {
        return;
      }
      stopRun(tab);
      tabs.delete(tabId);
      if (!sameState(tab.state, NO_TRANSLATION)) {
        tell(tabId);
      }
    },

    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    translate(tabId, from) {
      const tab = tabs.get(tabId);
      if (closed || !tab || tab.token === null || !deps.packs.has(from)) {
        return;
      }
      const { phase, problem } = tab.state;
      if (phase !== 'none' && phase !== 'offered' && phase !== 'failed') {
        return;
      }
      if (phase === 'failed' && problem === 'site') {
        return;
      }
      if (siteBlocked(tab)) {
        setState(tab, stateOf('failed', { from, problem: 'site' }));
        return;
      }
      if (phase === 'failed') {
        // Whatever the failure's own restore did, the next run reads the page from its top.
        tab.restoreFirst = true;
      }
      if (filesReady(from)) {
        startRun(tab, from);
      } else {
        fetchFor(tab, from);
      }
    },

    showOriginal(tabId) {
      const tab = tabs.get(tabId);
      const token = tab?.token ?? null;
      if (closed || !tab || token === null) {
        return;
      }
      const { phase } = tab.state;
      if (phase === 'failed') {
        // The failure asked for the original already: ask once more, and the phase stays.
        restorePage(tab, token);
        return;
      }
      if (phase !== 'working' && phase !== 'translated') {
        return;
      }
      stopRun(tab);
      setState(tab, resting(tab));
      restorePage(tab, token);
    },

    pageOf(tabId) {
      const tab = tabs.get(tabId);
      const token = tab?.token ?? null;
      if (closed || !tab || token === null) {
        return null;
      }
      return {
        facts: tab.facts,
        door: tab.door,
        token,
        // In the tab's turn, and only while the tab is still in the document that holds `token`.
        call: <T>(signal: AbortSignal, work: () => Promise<T>): Promise<T | null> =>
          pageCall<T | null>(tab, signal, () =>
            current(tab) && tab.token === token ? work() : Promise.resolve(null),
          ),
      };
    },

    sites,
    languages,
    writable: deps.packs.writable,

    download(from) {
      if (!closed && deps.packs.writable && deps.packs.has(from)) {
        deps.packs.download(from);
      }
    },

    cancel(from) {
      if (!closed && deps.packs.writable && deps.packs.has(from)) {
        deps.packs.cancel(from);
      }
    },

    remove(from) {
      if (!closed && deps.packs.writable && deps.packs.has(from)) {
        deps.packs.remove(from);
      }
    },

    setAlways(from, always) {
      if (closed || !deps.packs.writable || !deps.packs.has(from)) {
        return;
      }
      const list = deps.always.get();
      if (list.includes(from) === always) {
        return;
      }
      deps.always.set(always ? [...list, from] : list.filter((language) => language !== from));
      languages.set(pairsNow());
    },

    close() {
      if (closed) {
        return;
      }
      closed = true;
      stopPacks();
      for (const tab of tabs.values()) {
        stopRun(tab);
      }
      deps.packs.close();
      deps.engine.close();
    },
  };
}
