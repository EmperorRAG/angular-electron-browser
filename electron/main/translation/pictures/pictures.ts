/**
 * Picture translation in the main process: for each tab, whether its pictures are being read, have been, or
 * failed, and the picture readers' files. It sits beside the translation service, not inside it: a tab's page
 * comes from that service (`pageOf`), so every call to a page goes through the tab's one turn and its
 * document's token, and a picture's lines are translated by the same engine as a page's text.
 *
 * - **Never by itself.** Pictures are read only when the person asks (`translate`), and the reader's or the
 *   language's files are fetched only then, never in a private tab nor where Oriel keeps nothing on disk.
 * - **A tab's downloads go one after the other**: the language's files first, then the reader's, so a language
 *   that cannot be fetched fails at once with nothing else under way, and the tab never has two of its own at
 *   once. A download already under way (started in Settings) is waited for, not started again. The tab goes on
 *   by itself when both are here. A failure of the download it waits for is `failed` with `files`; a cancel of
 *   it, from the popup or from Settings, sends the tab back to rest: `none`, or `done` with its counts where
 *   the boxes of an earlier run are still there. The tab says which part it is about (`part`): while `fetching`,
 *   the one downloading now; with `failed` and `files`, the one that failed, or the first that is missing where
 *   nothing may be fetched.
 * - **Lines add up** over the runs of one document. A run that fails takes away every box of the document, as
 *   Show original does: a failed tab offers no Show original, and keeps nothing on the page. Both send `clear`
 *   whenever a run has begun in the document since the last one, whether or not a line was counted.
 * - **The reader stops twice for one site**, and that site's pictures are not read again until Oriel starts
 *   anew. Nor are they once the engine has stopped twice for the site: its stops are one count with page
 *   translation's (`sites`), so a site the engine stops for twice is not translated again, text or pictures.
 *
 * Nothing a page or a picture says is trusted or logged. Pure: no Electron, no Node.
 */
import {
  NO_PICTURES,
  type PictureReader,
  type PicturesPart,
  type TabPictures,
} from '@oriel/contract';

import { permissionOrigin } from '../../permissions/origin';
import { TARGET } from '../translation';
import { runPictureJob } from './picture-job';
import type { PictureCounts, PictureJobEnd, Pictures, PicturesDeps, TabPage } from './types';

/** One run of a tab: its stop, and the language it reads. */
interface Run {
  readonly controller: AbortController;
  readonly from: string;
}

/** What the service knows of a tab whose pictures were asked for, in the document its page names. */
interface Tab {
  readonly id: string;
  page: TabPage;
  state: TabPictures;
  /** The run, until it ends, is stopped or fails. */
  run: Run | null;
  /** The download the tab waits for: the language's files (`pair`) or the reader's. */
  waiting: Waiting | null;
  /** The state before the press that started the downloads. */
  before: TabPictures;
  /** Lines shown in this document by the runs that ended. */
  lines: number;
  /**
   * A run has begun in this document since its boxes were last taken away: it may have left boxes, also where
   * none was counted (an overlay that landed after main stopped waiting for it).
   */
  touched: boolean;
}

/** A download a tab waits for: the language's files, or the reader's. */
interface Waiting {
  readonly from: string;
  readonly part: PicturesPart;
}

type Problem = NonNullable<TabPictures['problem']>;

function sameState(one: TabPictures, other: TabPictures): boolean {
  return (
    one.phase === other.phase &&
    one.from === other.from &&
    one.done === other.done &&
    one.total === other.total &&
    one.lines === other.lines &&
    one.skipped === other.skipped &&
    one.more === other.more &&
    one.problem === other.problem &&
    one.part === other.part
  );
}

/** The site a run's failures are counted for: the origin of the tab's address, or the address itself. */
const siteOf = (url: string): string => permissionOrigin(url) ?? url;

/** The counts of a run that has counted nothing. */
const NO_COUNTS: PictureCounts = { done: 0, total: 0, lines: 0, skipped: 0, more: false };

/** A signal that is never aborted: for a call that must go whatever became of the run. */
const ALWAYS = new AbortController().signal;

export function createPictures(deps: PicturesDeps): Pictures {
  const tabs = new Map<string, Tab>();
  const listeners = new Set<(tabId: string) => void>();
  /** Reader failures by site, in this run of Oriel. */
  const failures = new Map<string, number>();
  let closed = false;

  // ---------------------------------------------------------------------------------------------------------
  // The files.

  const readerFiles = (from: string): string | undefined =>
    deps.readers.get().find((reader) => reader.from === from)?.files.kind;
  const pairFiles = (from: string): string | undefined =>
    deps.packs.get().find((pack) => pack.from === from)?.files.kind;

  // ---------------------------------------------------------------------------------------------------------
  // State.

  const tell = (tabId: string): void => {
    for (const listener of [...listeners]) {
      listener(tabId);
    }
  };

  const setState = (tab: Tab, next: TabPictures): void => {
    if (sameState(tab.state, next)) {
      return;
    }
    tab.state = next;
    tell(tab.id);
  };

  /** Whether `tab` is still what the service knows of its tab, and not a document it has forgotten. */
  const current = (tab: Tab): boolean => !closed && tabs.get(tab.id) === tab;

  const stopRun = (tab: Tab): void => {
    tab.run?.controller.abort();
    tab.run = null;
    tab.waiting = null;
  };

  /** Takes every box of the tab's document away, after the calls to the page that went before. */
  const clearPage = (tab: Tab): void => {
    const { page } = tab;
    tab.touched = false;
    void page.call(ALWAYS, () => deps.script.clear(page.door, page.token)).catch(() => undefined);
  };

  /**
   * The tab has failed: it stops, and its document keeps no box. `part` goes with `files` alone: the part that
   * failed, or the first that is missing.
   */
  const fail = (
    tab: Tab,
    from: string,
    problem: Problem,
    part: PicturesPart | null = null,
  ): void => {
    const boxes = tab.touched;
    stopRun(tab);
    tab.lines = 0;
    setState(tab, {
      ...NO_PICTURES,
      phase: 'failed',
      from,
      problem,
      part: problem === 'files' ? part : null,
    });
    if (boxes) {
      clearPage(tab);
    }
  };

  /** Whether the reader, or the engine, has stopped twice for the tab's site in this run of Oriel. */
  const siteBlocked = (tab: Tab): boolean =>
    (failures.get(siteOf(tab.page.facts.url)) ?? 0) >= 2 || deps.sites.blocked(tab.page.facts.url);

  // ---------------------------------------------------------------------------------------------------------
  // A run.

  const startRun = (tab: Tab, from: string): void => {
    stopRun(tab);
    const controller = new AbortController();
    const run: Run = { controller, from };
    const { signal } = controller;
    const { page } = tab;
    const { door, token } = page;
    const base = tab.lines;
    tab.run = run;
    tab.touched = true;
    setState(tab, { ...NO_PICTURES, phase: 'working', from, lines: base });

    const progress = (counts: PictureCounts): void => {
      if (!current(tab) || tab.run !== run) {
        return;
      }
      setState(tab, { ...tab.state, ...counts, lines: base + counts.lines });
    };
    const end = (ended: PictureJobEnd): void => {
      if (!current(tab) || tab.run !== run) {
        return;
      }
      if (ended.ok) {
        tab.run = null;
        tab.lines = base + ended.counts.lines;
        setState(tab, {
          ...NO_PICTURES,
          phase: 'done',
          from,
          ...ended.counts,
          lines: tab.lines,
        });
        return;
      }
      if (ended.why === 'stopped') {
        // Whoever stopped the run says what comes next.
        return;
      }
      let problem: Problem = ended.why;
      if (ended.why === 'reader') {
        const site = siteOf(page.facts.url);
        const count = (failures.get(site) ?? 0) + 1;
        failures.set(site, count);
        if (count >= 2) {
          problem = 'site';
        }
      } else if (ended.why === 'engine') {
        // One count with page translation's: a text run's end adds to it in the same way.
        deps.sites.stopped(page.facts.url);
        if (deps.sites.blocked(page.facts.url)) {
          problem = 'site';
        }
      }
      fail(tab, from, problem);
    };

    void runPictureJob({
      page: {
        pictures: () => page.call(signal, () => deps.script.pictures(door, token)),
        pixels: (id) => page.call(signal, () => deps.script.pixels(door, token, id)),
        overlay: (shown) => page.call(signal, () => deps.script.overlay(door, token, shown)),
      },
      from,
      to: TARGET,
      // No referrer: a picture host that answers only to one is skipped.
      referrer: null,
      fetch: deps.fetch,
      reader: deps.reader,
      engine: deps.engine,
      timers: deps.timers,
      signal,
      progress,
    })
      .then(end, () => {
        end({ ok: false, why: 'reader', counts: NO_COUNTS });
      })
      // A listener that throws while it is told must not leave a rejection that nobody handles.
      .catch(() => undefined);
  };

  const filesOf = (part: PicturesPart, from: string): string | undefined =>
    part === 'language' ? pairFiles(from) : readerFiles(from);

  /** The first part of `from`'s that is not ready, the language's before the reader's, or `null` for none. */
  const missing = (from: string): PicturesPart | null =>
    pairFiles(from) !== 'ready' ? 'language' : readerFiles(from) !== 'ready' ? 'reader' : null;

  /** Where a cancelled download sends the tab: `done` with its counts while its boxes are there, else `none`. */
  const rest = (tab: Tab): TabPictures =>
    tab.before.phase === 'done' && tab.lines > 0
      ? { ...tab.before, lines: tab.lines }
      : { ...NO_PICTURES, lines: tab.lines };

  /**
   * The tab's next step towards `from`'s files, one download at a time: the language's first, then the reader's,
   * then the run. A download under way is waited for; one that is not is asked for, and one that does not start
   * at once is `failed` with `files`.
   */
  const step = (tab: Tab, from: string): void => {
    tab.waiting = null;
    const part = missing(from);
    if (part === null) {
      startRun(tab, from);
      return;
    }
    // The tab says which part it fetches now: the language's, and then the reader's.
    setState(tab, { ...tab.state, part });
    const { state } = tab;
    if (filesOf(part, from) !== 'downloading') {
      // While the store is told, the tab waits for nothing: what the store says at once is read below.
      if (part === 'language') {
        deps.packs.download(from);
      } else {
        deps.readers.download(from);
      }
      if (!current(tab) || tab.state !== state || tab.run !== null || tab.waiting !== null) {
        // The tab moved on while the store was told.
        return;
      }
    }
    const files = filesOf(part, from);
    if (files === 'downloading') {
      tab.waiting = { from, part };
    } else if (files === 'ready') {
      step(tab, from);
    } else {
      // It failed at once, or nothing was started.
      fail(tab, from, 'files', part);
    }
  };

  /** Where a tab that waits for a download stands now. */
  const look = (tab: Tab, waiting: Waiting): void => {
    const files = filesOf(waiting.part, waiting.from);
    if (files === 'downloading') {
      return;
    }
    if (files === 'ready') {
      step(tab, waiting.from);
    } else if (files === 'failed') {
      fail(tab, waiting.from, 'files', waiting.part);
    } else {
      // Cancelled, from the popup or from Settings, or the reader or the pair is gone.
      tab.waiting = null;
      setState(tab, rest(tab));
    }
  };

  /** What the tab does about a reader or a language whose files are not ready. */
  const fetchFor = (tab: Tab, from: string): void => {
    const readerHere = readerFiles(from) === 'ready';
    const pairHere = pairFiles(from) === 'ready';
    if (
      tab.page.facts.private ||
      (!readerHere && !deps.readers.writable) ||
      (!pairHere && !deps.packs.writable)
    ) {
      // Nothing is fetched: the tab names the first part that is missing.
      fail(tab, from, 'files', missing(from));
      return;
    }
    tab.before = tab.state;
    setState(tab, {
      ...NO_PICTURES,
      phase: 'fetching',
      from,
      lines: tab.lines,
      part: missing(from),
    });
    step(tab, from);
  };

  /** The tabs that wait for a download, told where it stands. */
  const downloadsMoved = (): void => {
    if (closed) {
      return;
    }
    for (const tab of [...tabs.values()]) {
      const { waiting } = tab;
      if (waiting !== null && current(tab)) {
        look(tab, waiting);
      }
    }
  };

  const stopReaders = deps.readers.subscribe(downloadsMoved);
  const stopPacks = deps.packs.subscribe(downloadsMoved);

  // ---------------------------------------------------------------------------------------------------------

  return {
    stateOf: (tabId) => tabs.get(tabId)?.state ?? NO_PICTURES,

    pageGone(tabId) {
      const tab = tabs.get(tabId);
      if (!tab) {
        return;
      }
      stopRun(tab);
      tabs.delete(tabId);
      if (!sameState(tab.state, NO_PICTURES)) {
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
      if (closed || !deps.readers.has(from) || !deps.packs.has(from)) {
        return;
      }
      const page = deps.pageOf(tabId);
      if (page === null) {
        return;
      }
      let tab = tabs.get(tabId);
      if (tab && tab.page.token !== page.token) {
        // Another document: what the tab had is forgotten.
        stopRun(tab);
        tabs.delete(tabId);
        tab = undefined;
      }
      if (tab) {
        // The same document, perhaps through a newer door.
        tab.page = page;
      } else {
        tab = {
          id: tabId,
          page,
          state: NO_PICTURES,
          run: null,
          waiting: null,
          before: NO_PICTURES,
          lines: 0,
          touched: false,
        };
        tabs.set(tabId, tab);
      }
      const { phase, problem } = tab.state;
      if (phase !== 'none' && phase !== 'done' && phase !== 'failed') {
        return;
      }
      if (phase === 'failed' && problem === 'site') {
        return;
      }
      if (siteBlocked(tab)) {
        fail(tab, from, 'site');
        return;
      }
      if (readerFiles(from) === 'ready' && pairFiles(from) === 'ready') {
        startRun(tab, from);
      } else {
        fetchFor(tab, from);
      }
    },

    showOriginal(tabId) {
      const tab = tabs.get(tabId);
      if (closed || !tab) {
        return;
      }
      if (tab.state.phase === 'failed' && tab.state.problem === 'site') {
        // The site stays off: there is no box to take away, and the button would only fail again.
        return;
      }
      const boxes = tab.touched;
      stopRun(tab);
      tab.lines = 0;
      setState(tab, NO_PICTURES);
      if (boxes) {
        clearPage(tab);
      }
    },

    readers: {
      get: () => deps.readers.get(),
      subscribe: (listener: (value: readonly PictureReader[]) => void) =>
        deps.readers.subscribe(listener),
    },
    writable: deps.readers.writable,

    download(from) {
      if (!closed && deps.readers.writable && deps.readers.has(from)) {
        deps.readers.download(from);
      }
    },

    cancel(from) {
      if (!closed && deps.readers.writable && deps.readers.has(from)) {
        deps.readers.cancel(from);
      }
    },

    remove(from) {
      if (!closed && deps.readers.writable && deps.readers.has(from)) {
        deps.readers.remove(from);
      }
    },

    close() {
      if (closed) {
        return;
      }
      closed = true;
      stopReaders();
      stopPacks();
      for (const tab of tabs.values()) {
        stopRun(tab);
      }
      deps.reader.close();
      deps.readers.close();
    },
  };
}
