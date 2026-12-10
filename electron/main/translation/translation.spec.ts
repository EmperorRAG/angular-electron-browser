import { type LanguageFiles, NO_TRANSLATION, type TabTranslation } from '@oriel/contract';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { MAX_BATCH_TEXTS } from '../../engines/engine-protocol';
import { type Check, type CheckVerdict, type Doubtful, MAX_PAGE_CHECKS } from '../ai/check-types';
import type { Timers } from '../ipc/throttle';
import { createStore } from '../store';
import { PAGE_TRIES } from './tab-job';
import { createTranslation } from './translation';
import type {
  Collected,
  EngineAnswer,
  PackState,
  Packs,
  PageDoor,
  PageScript,
  Part,
  TabFacts,
  Unit,
  Write,
} from './types';

// ---------------------------------------------------------------------------------------------------------
// Fakes for every part the service is given.

/** Timers that run when they are told to. */
function fakeTimers() {
  let handles = 0;
  const waiting = new Map<number, () => void>();
  const timers: Timers = {
    now: () => 0,
    setTimeout: (run) => {
      handles += 1;
      waiting.set(handles, run);
      return handles;
    },
    clearTimeout: (handle) => {
      waiting.delete(handle as number);
    },
  };
  return {
    timers,
    fire(): void {
      for (const [handle, run] of [...waiting]) {
        waiting.delete(handle);
        run();
      }
    },
  };
}

/** Lets every waiting promise settle. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A promise and its resolve, for a call that is held until a test lets it go. */
function held<T>() {
  let release: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

const pack = (from: string, files: LanguageFiles): PackState => ({
  from,
  to: 'en',
  sizeBytes: from === 'de' ? 24_000_000 : 46_000_000,
  files,
});
const READY: LanguageFiles = { kind: 'ready' };
const ABSENT: LanguageFiles = { kind: 'absent' };
const DOWNLOADING: LanguageFiles = { kind: 'downloading', receivedBytes: 0 };

function fakePacks(initial: readonly PackState[], writable: boolean) {
  const store = createStore<readonly PackState[]>(initial);
  const calls: string[] = [];
  let closed = false;
  const set = (from: string, files: LanguageFiles): void => {
    store.set(store.get().map((one) => (one.from === from ? { ...one, files } : one)));
  };
  const packs: Packs = {
    get: store.get,
    subscribe: store.subscribe,
    writable,
    has: (from) => store.get().some((one) => one.from === from),
    download: (from) => {
      calls.push(`download ${from}`);
      // As the store of packs does: the download starts in this very step.
      set(from, DOWNLOADING);
    },
    cancel: (from) => {
      calls.push(`cancel ${from}`);
    },
    remove: (from) => {
      calls.push(`remove ${from}`);
    },
    files: () => Promise.resolve(null),
    close: () => {
      closed = true;
    },
  };
  return { packs, calls, set, closed: () => closed };
}

/** A document in a tab, as the fake script sees it. */
interface FakeDocument {
  token: string | null;
  readonly lang: string;
  readonly sample: string;
  /** What each `collect` answers, in order; past the end, that the walk is done. */
  readonly collects: readonly (Collected | null)[];
  /** Where the walk is: a restore starts it again from the top. */
  at: number;
  /** The writes the document took. */
  readonly written: Write[];
  /** Restores that answer false before one answers true. */
  restoresFail: number;
}

/** What a test says of a document it shows. */
type FakeShown = Partial<Omit<FakeDocument, 'at' | 'written'>>;

const unit = (id: number, ...parts: Part[]): Unit => ({ id, parts });
const collected = (units: readonly Unit[], done = false, partial = false): Collected => ({
  units,
  done,
  partial,
});

/** How long main waits for a page call in the fake: the fake clock runs it when it is told to. */
const CALL_MS = 5_000;

type CallName = 'probe' | 'find' | 'collect' | 'apply' | 'restore';

/**
 * The page script over documents that keep the first token they are given, as the real one does: `probe`
 * carries the script, and gives a document without one the token; `find` carries none, and answers only a
 * document that holds the token. Each call is written down, with its token, and may be held. While `hold` is
 * on, a call does what Electron does with a call while the main frame loads: main hears nothing back, and
 * `null` after the call's time, and the call runs later, at `release`, in whatever document the frame shows
 * then.
 */
function fakeScript(timers: Timers) {
  const documents = new Map<PageDoor, FakeDocument>();
  const log: string[] = [];
  const writes: { readonly token: string; readonly writes: readonly Write[] }[] = [];
  const holds: Partial<Record<CallName, Promise<unknown>>> = {};
  const held: (() => void)[] = [];
  /** The calls that are held: none, or those named. */
  let holding: ReadonlySet<CallName> = new Set();
  /** Probes and finds that answer null whatever the document holds. */
  let probesFail = 0;
  /** Probes that give the document the token and still answer null, as one whose answer came too late. */
  let probesLate = 0;
  /** Told of each call that was answered, after it was. */
  let answered: (line: string) => void = () => undefined;

  const call = async <T>(name: CallName, line: string, work: () => T, late: T): Promise<T> => {
    log.push(line);
    if (holding.has(name)) {
      return new Promise<T>((resolve) => {
        timers.setTimeout(() => {
          resolve(late);
        }, CALL_MS);
        held.push(() => {
          resolve(work());
        });
      });
    }
    await Promise.resolve();
    await holds[name];
    const value = work();
    answered(line);
    return value;
  };
  const owner = (door: PageDoor, token: string): FakeDocument | null => {
    const document = documents.get(door);
    return document?.token === token ? document : null;
  };
  const failing = (): boolean => {
    if (probesFail <= 0) return false;
    probesFail -= 1;
    return true;
  };

  const script: PageScript = {
    probe: (door, token) =>
      call(
        'probe',
        `probe ${token}`,
        () => {
          const document = documents.get(door);
          if (!document || failing()) return null;
          const { lang, sample } = document;
          if (document.token === null) {
            document.token = token;
            if (probesLate > 0) {
              probesLate -= 1;
              return null;
            }
            return { fresh: true, lang, sample };
          }
          return document.token === token ? { fresh: false, lang, sample } : null;
        },
        null,
      ),
    find: (door, token) =>
      call(
        'find',
        `find ${token}`,
        () => {
          const document = owner(door, token);
          if (!document || failing()) return null;
          return { fresh: false, lang: document.lang, sample: document.sample };
        },
        null,
      ),
    collect: (door, token) =>
      call(
        'collect',
        `collect ${token}`,
        () => {
          const document = owner(door, token);
          if (!document) return null;
          if (document.at >= document.collects.length) return collected([], true);
          document.at += 1;
          return document.collects[document.at - 1] ?? null;
        },
        null,
      ),
    apply: (door, token, these) => {
      writes.push({ token, writes: these });
      return call(
        'apply',
        `apply ${token}`,
        () => {
          const document = owner(door, token);
          if (!document) return null;
          document.written.push(...these);
          return { written: these.length, lost: 0 };
        },
        null,
      );
    },
    restore: (door, token) =>
      call(
        'restore',
        `restore ${token}`,
        () => {
          const document = owner(door, token);
          if (!document) return false;
          if (document.restoresFail > 0) {
            document.restoresFail -= 1;
            return false;
          }
          document.at = 0;
          return true;
        },
        false,
      ),
  };
  return {
    script,
    log,
    writes,
    holds,
    failProbes: (count: number) => {
      probesFail = count;
    },
    lateProbes: (count: number) => {
      probesLate = count;
    },
    onAnswered: (listener: (line: string) => void) => {
      answered = listener;
    },
    hold: (
      on: boolean,
      only: readonly CallName[] = ['probe', 'find', 'collect', 'apply', 'restore'],
    ) => {
      holding = new Set(on ? only : []);
    },
    /** The frame has stopped loading: what was held runs now, in order, in the document the frame shows. */
    release: () => {
      for (const run of held.splice(0)) run();
    },
    /** The tab's frame shows a document it showed before, as it was left (the back-forward cache, say). */
    put: (door: PageDoor, document: FakeDocument) => {
      documents.set(door, document);
    },
    /** The tab's frame shows a new document. */
    show(door: PageDoor, document: FakeShown = {}): FakeDocument {
      const made: FakeDocument = {
        token: null,
        lang: 'de',
        sample: 'Hallo Welt',
        collects: [collected([unit(1, 'Hallo Welt'), unit(2, 'Das ist ein Haus')], true)],
        restoresFail: 0,
        ...document,
        at: 0,
        written: [],
      };
      documents.set(door, made);
      return made;
    },
  };
}

const WORDS: Readonly<Record<string, string>> = {
  hallo: 'hello',
  welt: 'world',
  das: 'the',
  ist: 'is',
  ein: 'a',
  haus: 'house',
  katze: 'cat',
};
const english = (text: string): string =>
  text.replace(/\p{L}+/gu, (word) => WORDS[word.toLowerCase()] ?? word);

function fakeEngine() {
  const calls: { readonly from: string; readonly texts: readonly string[] }[] = [];
  let answer: (texts: readonly string[]) => EngineAnswer | Promise<EngineAnswer> = (texts) => ({
    ok: true,
    texts: texts.map((text) => english(text)),
  });
  let closed = false;
  return {
    client: {
      translate: async (from: string, _to: string, texts: readonly string[]) => {
        calls.push({ from, texts });
        await Promise.resolve();
        return answer(texts);
      },
      close: () => {
        closed = true;
      },
    },
    calls,
    answerWith(next: typeof answer): void {
      answer = next;
    },
    closed: () => closed,
  };
}

/** A check that answers when it is told to. */
function fakeCheck() {
  const asked: string[] = [];
  const answers: ((verdict: CheckVerdict | null) => void)[] = [];
  let open = 0;
  let most = 0;
  const check: Check = (request) => {
    asked.push(request.source);
    open += 1;
    most = Math.max(most, open);
    return new Promise((resolve) => {
      answers.push((verdict) => {
        open -= 1;
        resolve(verdict);
      });
    });
  };
  return {
    check,
    asked,
    most: () => most,
    answer: (verdict: CheckVerdict | null) => answers.shift()?.(verdict),
  };
}

interface Options {
  readonly packs?: readonly PackState[];
  readonly writable?: boolean;
  readonly always?: readonly string[];
  readonly offer?: boolean;
  readonly checkOn?: boolean;
  readonly check?: Check | null;
  readonly doubtful?: Doubtful;
}

function setup(options: Options = {}) {
  const clock = fakeTimers();
  const packs = fakePacks(
    options.packs ?? [pack('de', READY), pack('ja', ABSENT)],
    options.writable ?? true,
  );
  const script = fakeScript(clock.timers);
  const engine = fakeEngine();
  const settings = { offer: options.offer ?? true, check: options.checkOn ?? false };
  let always: readonly string[] = options.always ?? [];
  let tokens = 0;
  const translation = createTranslation({
    settings: { offer: () => settings.offer, check: () => settings.check },
    packs: packs.packs,
    engine: engine.client,
    script: script.script,
    check: options.check ?? null,
    doubtful: options.doubtful ?? ((pairs) => pairs.map((_pair, at) => at)),
    always: {
      get: () => always,
      set: (list) => {
        always = list;
      },
    },
    timers: clock.timers,
    token: () => `t${++tokens}`,
  });
  const changes: string[] = [];
  translation.onChange((tabId) => changes.push(tabId));

  let tabs = 0;
  /** A tab whose frame shows `document`, made ready. */
  const open = async (
    document: FakeShown = {},
    facts: Partial<TabFacts> = {},
  ): Promise<{ readonly id: string; readonly door: PageDoor; readonly facts: TabFacts }> => {
    tabs += 1;
    const door: PageDoor = { run: () => Promise.resolve(null) };
    const tab: TabFacts = {
      id: `tab${tabs}`,
      url: 'https://example.de/seite',
      private: false,
      webContentsId: 100 + tabs,
      ...facts,
    };
    script.show(door, document);
    translation.pageReady(tab, door);
    await settle();
    return { id: tab.id, door, facts: tab };
  };
  const state = (tabId: string): TabTranslation => translation.stateOf(tabId);
  /** Runs every pause of the page's retries, until nothing waits. */
  const drain = async (): Promise<void> => {
    for (let i = 0; i < 10; i += 1) {
      await settle();
      clock.fire();
    }
    await settle();
  };
  return {
    translation,
    packs,
    script,
    engine,
    settings,
    clock,
    changes,
    tokensMade: () => tokens,
    always: () => always,
    open,
    state,
    drain,
  };
}

const offered = (from: string): TabTranslation => ({ ...NO_TRANSLATION, phase: 'offered', from });

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------------------------------------

describe('the languages', () => {
  it('are the packs’ states, each with its "always"', () => {
    const t = setup({ always: ['ja'] });
    expect(t.translation.languages.get()).toEqual([
      { from: 'de', to: 'en', sizeBytes: 24_000_000, files: READY, always: false },
      { from: 'ja', to: 'en', sizeBytes: 46_000_000, files: ABSENT, always: true },
    ]);
  });

  it('change when the packs change and when "always" is set', () => {
    const t = setup();
    const seen: unknown[] = [];
    t.translation.languages.subscribe((pairs) => seen.push(pairs));
    t.packs.set('ja', DOWNLOADING);
    expect(t.translation.languages.get()[1]?.files).toEqual(DOWNLOADING);
    t.translation.setAlways('de', true);
    expect(t.always()).toEqual(['de']);
    expect(t.translation.languages.get()[0]?.always).toBe(true);
    t.translation.setAlways('de', false);
    expect(t.always()).toEqual([]);
    expect(seen).toHaveLength(3);
  });

  it('pass download, cancel and remove to the packs; remove leaves "always" as it is', () => {
    const t = setup({ always: ['ja'] });
    t.translation.download('ja');
    t.translation.cancel('ja');
    t.translation.remove('ja');
    expect(t.packs.calls).toEqual(['download ja', 'cancel ja', 'remove ja']);
    expect(t.always()).toEqual(['ja']);
    expect(t.translation.writable).toBe(true);
  });

  it('change nothing where nothing is kept on disk', () => {
    const t = setup({ writable: false });
    t.translation.download('ja');
    t.translation.cancel('ja');
    t.translation.remove('de');
    t.translation.setAlways('de', true);
    expect(t.translation.writable).toBe(false);
    expect(t.packs.calls).toEqual([]);
    expect(t.always()).toEqual([]);
  });

  it('take nothing for a language without a pair', () => {
    const t = setup();
    t.translation.download('fr');
    t.translation.setAlways('fr', true);
    expect(t.packs.calls).toEqual([]);
    expect(t.always()).toEqual([]);
  });
});

describe('a document’s token', () => {
  it('is new for every probe: a new document takes it', async () => {
    const t = setup();
    const tab = await t.open();
    expect(t.script.log).toEqual(['probe t1']);
    expect(t.state(tab.id)).toEqual(offered('de'));
  });

  it('is asked again of the same document, which keeps its run and its token', async () => {
    const t = setup();
    const tab = await t.open({
      collects: [collected([unit(1, 'Hallo')]), collected([unit(2, 'Welt')], true)],
    });
    const gate = held<undefined>();
    t.script.holds.collect = gate.promise;
    t.translation.translate(tab.id, 'de');
    await settle();
    // The page stops loading again (a late frame, say) while the run waits for the page.
    t.translation.pageReady(tab.facts, tab.door);
    gate.release(undefined);
    t.script.holds.collect = undefined;
    await t.drain();
    expect(t.script.log).toEqual([
      'probe t1',
      'collect t1',
      'probe t2',
      'find t1',
      'apply t1',
      'collect t1',
      'apply t1',
    ]);
    expect(t.state(tab.id)).toMatchObject({ phase: 'translated', done: 2, total: 2 });
  });

  it('of a new document stops the run and forgets what the tab had', async () => {
    const t = setup();
    const tab = await t.open({ collects: [collected([unit(1, 'Hallo')])] });
    const gate = held<EngineAnswer>();
    t.engine.answerWith(() => gate.promise);
    t.translation.translate(tab.id, 'de');
    await settle();
    expect(t.state(tab.id).phase).toBe('working');
    // The frame shows another document, and the tab controller missed the navigation.
    t.script.show(tab.door, { lang: 'en', sample: 'Hello world' });
    t.translation.pageReady(tab.facts, tab.door);
    await settle();
    gate.release({ ok: true, texts: ['hello'] });
    await t.drain();
    expect(t.script.log).toEqual(['probe t1', 'collect t1', 'probe t2']);
    expect(t.script.writes).toEqual([]);
    expect(t.state(tab.id)).toEqual(NO_TRANSLATION);
  });

  it('is made again, each round with a token of its own, while no document answers: three rounds, a pause apart', async () => {
    const t = setup();
    t.script.failProbes(1);
    const tab = await t.open();
    // The pause before the next round.
    expect(t.script.log).toEqual(['probe t1']);
    expect(t.state(tab.id)).toEqual(NO_TRANSLATION);
    await t.drain();
    expect(t.script.log).toEqual(['probe t1', 'probe t2']);
    expect(t.state(tab.id)).toEqual(offered('de'));

    const never = setup();
    never.script.failProbes(1_000);
    const other = await never.open();
    await never.drain();
    // Each round's token is asked for, without the script, in the rounds after it.
    expect(never.script.log).toEqual([
      ...['probe t1'],
      ...['probe t2', 'find t1'],
      ...['probe t3', 'find t2', 'find t1'],
    ]);
    expect(never.state(other.id)).toEqual(NO_TRANSLATION);
  });

  it('goes with the script once: two documents never hold one token', async () => {
    const t = setup();
    const door: PageDoor = { run: () => Promise.resolve(null) };
    const facts: TabFacts = {
      id: 'tab',
      url: 'https://example.de/',
      private: false,
      webContentsId: 1,
    };
    const first = t.script.show(door);
    // Round 1's probe runs in the first document, and its answer is lost. Then the next document loads, and
    // Electron holds every call of round 2 and after, and runs them in that document.
    t.script.lateProbes(1);
    t.script.onAnswered((line) => {
      if (line === 'probe t1') t.script.hold(true);
    });
    t.translation.pageReady(facts, door);
    await t.drain();
    t.script.onAnswered(() => undefined);
    const second = t.script.show(door);
    t.script.hold(false);
    t.script.release();
    expect(first.token).toBe('t1');
    expect(second.token).toBe('t2');
    // Main knows the second document by round 2's token.
    t.translation.pageGone('tab');
    t.translation.pageReady(facts, door);
    await t.drain();
    expect(t.state('tab')).toEqual(offered('de'));
    const gate = held<undefined>();
    t.script.holds.apply = gate.promise;
    t.translation.translate('tab', 'de');
    await settle();
    expect(t.script.log.at(-1)).toBe('apply t2');
    // The tab is in the first document again, and the second one's write arrives there: it does nothing.
    t.script.put(door, first);
    gate.release(undefined);
    t.script.holds.apply = undefined;
    await t.drain();
    expect(first.written).toEqual([]);
    // The first document is known by round 1's token, as a stray.
    t.translation.pageGone('tab');
    const before = t.script.log.length;
    t.translation.pageReady(facts, door);
    await t.drain();
    expect(t.script.log.slice(before)).toContain('find t1');
    expect(t.state('tab')).toEqual(offered('de'));
    t.translation.translate('tab', 'de');
    await t.drain();
    expect(t.script.log.slice(-2)).toEqual(['collect t1', 'apply t1']);
    expect(first.written).not.toEqual([]);
  });

  it('taken by a document whose answer comes too late is known by the next round', async () => {
    const t = setup();
    t.script.lateProbes(1);
    const tab = await t.open();
    await t.drain();
    expect(t.script.log).toEqual(['probe t1', 'probe t2', 'find t1']);
    expect(t.state(tab.id)).toEqual(offered('de'));
    t.translation.translate(tab.id, 'de');
    await t.drain();
    expect(t.state(tab.id).phase).toBe('translated');
    expect(t.script.log).toContain('collect t1');
  });

  it('that no document answered is asked for, without the script, by the next probe', async () => {
    const t = setup();
    t.script.failProbes(10);
    const tab = await t.open();
    await t.drain();
    // The document took the last round's token, and its answer was lost.
    t.script.failProbes(0);
    t.script.show(tab.door, { token: 't3' });
    let before = t.script.log.length;
    t.translation.pageReady(tab.facts, tab.door);
    await t.drain();
    expect(t.script.log.slice(before)).toEqual(['probe t4', 'find t3']);
    expect(t.state(tab.id)).toEqual(offered('de'));
    t.translation.translate(tab.id, 'de');
    await t.drain();
    expect(t.script.log.slice(-2)).toEqual(['collect t3', 'apply t3']);
    // The token it is known by is no stray any more; the probe's own, which it refused, is one.
    t.script.show(tab.door, { lang: 'en' });
    t.script.failProbes(1);
    before = t.script.log.length;
    t.translation.pageReady(tab.facts, tab.door);
    await t.drain();
    expect(t.script.log.slice(before)).toEqual([
      ...['probe t5', 'find t3', 'find t4', 'find t2', 'find t1'],
      ...['probe t6'],
    ]);
    expect(t.state(tab.id)).toEqual(NO_TRANSLATION);
  });

  it('that went to the same document and timed out is kept: the next document may have taken it', async () => {
    const t = setup();
    const tab = await t.open();
    // The new token's probe is held, and main stops waiting for it; the tab's own is found.
    t.script.hold(true, ['probe']);
    t.translation.pageReady(tab.facts, tab.door);
    await t.drain();
    expect(t.script.log).toEqual(['probe t1', 'probe t2', 'find t1']);
    expect(t.state(tab.id)).toEqual(offered('de'));
    // The probe runs in the next document.
    const next = t.script.show(tab.door);
    t.script.hold(false);
    t.script.release();
    expect(next.token).toBe('t2');
    t.translation.pageGone(tab.id);
    t.translation.pageReady(tab.facts, tab.door);
    await t.drain();
    expect(t.script.log.slice(-2)).toEqual(['probe t3', 'find t2']);
    expect(t.state(tab.id)).toEqual(offered('de'));
  });

  it(`that went nowhere is kept, the ${2 * PAGE_TRIES} newest of a tab: two probes’ worth`, async () => {
    const t = setup();
    t.script.failProbes(1_000);
    const tab = await t.open();
    t.translation.pageReady(tab.facts, tab.door);
    await t.drain();
    t.script.failProbes(0);
    // Six strays: t1 to t6. A document that took t1 is not asked for it once the next round's token is kept.
    const oldest = t.script.show(tab.door, { token: 't1' });
    const before = t.script.log.length;
    t.translation.pageReady(tab.facts, tab.door);
    await t.drain();
    expect(t.script.log.slice(before).filter((line) => line.startsWith('find'))).toEqual([
      ...['find t6', 'find t5', 'find t4', 'find t3', 'find t2'],
      ...['find t7', 'find t6', 'find t5', 'find t4', 'find t3'],
      ...['find t8', 'find t7', 'find t6', 'find t5', 'find t4'],
    ]);
    expect(oldest.token).toBe('t1');
    expect(t.state(tab.id)).toEqual(NO_TRANSLATION);
    // One that took the sixth newest is found: t5, once the next probe's token is kept.
    t.script.show(tab.door, { token: 't5' });
    t.translation.pageReady(tab.facts, tab.door);
    await t.drain();
    expect(t.state(tab.id)).toEqual(offered('de'));
  });

  it('that went nowhere is kept for the 64 tabs that had one last', async () => {
    const t = setup();
    t.script.failProbes(1_000);
    const tabs = [];
    for (let i = 0; i < 64; i += 1) {
      tabs.push(await t.open());
      await t.drain();
    }
    const [first, second, third] = tabs;
    if (!first || !second || !third) throw new Error('no tabs');
    // Each tab kept its probe's three tokens. The first tab has strays again (t193 to t195), and a 65th tab its
    // own (t196 to t198): the second tab's go.
    t.translation.pageReady(first.facts, first.door);
    await t.drain();
    await t.open();
    await t.drain();
    t.script.failProbes(0);
    // The second tab last: its new stray makes a tab's go again.
    t.script.show(first.door, { token: 't3' });
    t.translation.pageReady(first.facts, first.door);
    t.script.show(third.door, { token: 't9' });
    t.translation.pageReady(third.facts, third.door);
    t.script.show(second.door, { token: 't6' });
    t.translation.pageReady(second.facts, second.door);
    await t.drain();
    expect(t.state(first.id)).toEqual(offered('de'));
    expect(t.state(second.id)).toEqual(NO_TRANSLATION);
    expect(t.state(third.id)).toEqual(offered('de'));
  });

  it('is asked for no more once the tab has left the document', async () => {
    // While the tab's own token is asked for.
    const own = setup();
    const tab = await own.open();
    own.script.failProbes(2 * PAGE_TRIES);
    own.translation.pageReady(tab.facts, tab.door);
    await own.drain();
    // The tab has a stray now (t2); the next probe's first answer is lost, and the find waits.
    own.script.failProbes(1);
    const gate = held<undefined>();
    own.script.holds.find = gate.promise;
    own.translation.pageReady(tab.facts, tab.door);
    await settle();
    expect(own.script.log.at(-1)).toBe('find t1');
    own.translation.pageGone(tab.id);
    own.script.show(tab.door);
    let before = own.script.log.length;
    gate.release(undefined);
    own.script.holds.find = undefined;
    await own.drain();
    expect(own.script.log.slice(before)).toEqual([]);

    // While a stray is asked for.
    const stray = setup();
    stray.script.failProbes(1_000);
    const other = await stray.open();
    await stray.drain();
    stray.translation.pageReady(other.facts, other.door);
    await stray.drain();
    const next = held<undefined>();
    stray.script.holds.find = next.promise;
    stray.translation.pageReady(other.facts, other.door);
    await settle();
    expect(stray.script.log.at(-1)).toBe('find t6');
    stray.translation.pageGone(other.id);
    before = stray.script.log.length;
    next.release(undefined);
    stray.script.holds.find = undefined;
    await stray.drain();
    expect(stray.script.log.slice(before)).toEqual([]);

    // Between two rounds.
    const round = setup();
    round.script.failProbes(1_000);
    const third = await round.open();
    expect(round.script.log).toEqual(['probe t1']);
    round.translation.pageGone(third.id);
    await round.drain();
    expect(round.script.log).toEqual(['probe t1']);
  });

  it('is sent, in each round, through the door the tab has then', async () => {
    const t = setup();
    t.script.failProbes(1);
    const tab = await t.open();
    const door: PageDoor = { run: () => Promise.resolve(null) };
    const moved = t.script.show(door);
    t.translation.pageReady(tab.facts, door);
    await t.drain();
    expect(moved.token).toBe('t2');
    expect(t.state(tab.id)).toEqual(offered('de'));
  });

  it('leaves everything as it is when no token is answered', async () => {
    const t = setup();
    const tab = await t.open();
    t.script.failProbes(9);
    t.translation.pageReady(tab.facts, tab.door);
    await t.drain();
    expect(t.script.log).toEqual([
      ...['probe t1'],
      ...['probe t2', 'find t1'],
      ...['probe t3', 'find t1', 'find t2'],
      ...['probe t4', 'find t1', 'find t3', 'find t2'],
    ]);
    expect(t.state(tab.id)).toEqual(offered('de'));
    t.translation.translate(tab.id, 'de');
    await t.drain();
    expect(t.state(tab.id).phase).toBe('translated');
    expect(t.script.writes.every((write) => write.token === 't1')).toBe(true);
  });

  it('that a run may have used never goes with the script: a document without one is not given it', async () => {
    const t = setup();
    const tab = await t.open();
    t.translation.translate(tab.id, 'de');
    await t.drain();
    expect(t.state(tab.id).phase).toBe('translated');
    // The new token's first probe is lost; the next document is then asked for the tab's own, and keeps none.
    const next = t.script.show(tab.door, { lang: 'en' });
    t.script.failProbes(1);
    t.translation.pageReady(tab.facts, tab.door);
    await t.drain();
    expect(t.script.log.slice(-3)).toEqual(['probe t2', 'find t1', 'probe t3']);
    expect(next.token).toBe('t3');
    expect(t.state(tab.id)).toEqual(NO_TRANSLATION);
  });

  it('of a run is never taken by the next document from a call Electron held while the page loaded', async () => {
    // The reviewer's scenario: a probe of the tab's own token is held while the tab goes to the next page,
    // and the run's late calls run there after it.
    const model = fakeCheck();
    const t = setup({ always: ['de'], checkOn: true, check: model.check });
    const gate = held<undefined>();
    t.script.holds.apply = gate.promise;
    const tab = await t.open({
      collects: [
        collected([unit(1, 'Geheimnis eins')]),
        collected([unit(2, 'Geheimnis zwei')], true),
      ],
    });
    expect(t.state(tab.id).phase).toBe('working');
    // Something of the page stops loading again; the page answers the new token's probe, and then loads the
    // next page: from there on Electron holds every call.
    t.translation.pageReady(tab.facts, tab.door);
    t.script.onAnswered((line) => {
      if (line === 'probe t2') t.script.hold(true);
    });
    gate.release(undefined);
    t.script.holds.apply = undefined;
    await settle();
    await settle();
    // The check corrects a sentence of the old page; each held call times out in main, and the run goes on.
    expect(model.asked).toEqual(['Geheimnis eins']);
    model.answer({ ok: false, better: 'Geheimnis korrigiert' });
    await t.drain();
    // The next page commits and stops loading: Electron runs what it held, in that page.
    const next = t.script.show(tab.door, {
      sample: 'Angreifer',
      collects: [collected([unit(1, 'Angreifer')], true)],
    });
    t.translation.pageGone(tab.id);
    t.script.hold(false);
    t.script.release();
    await t.drain();
    expect(next.written).toEqual([]);
    expect(t.script.log).toContain('find t1');
    expect(t.script.log.filter((line) => line === 'probe t1')).toEqual(['probe t1']);
    // Round 2's token, the first held probe's.
    expect(next.token).toBe('t3');
    // The next page is known by the token it took late, and translated with it.
    t.translation.pageReady(tab.facts, tab.door);
    await t.drain();
    expect(t.script.log).toContain('find t3');
    expect(t.state(tab.id).phase).toBe('translated');
    expect(next.written.flatMap((write) => write.texts).join(' ')).not.toContain('Geheimnis');
  });

  it('of a probe that came too late for its document is asked of the next one', async () => {
    const t = setup();
    const door: PageDoor = { run: () => Promise.resolve(null) };
    const facts: TabFacts = {
      id: 'tab',
      url: 'https://example.de/',
      private: false,
      webContentsId: 1,
    };
    t.script.show(door);
    const gate = held<undefined>();
    t.script.holds.probe = gate.promise;
    t.translation.pageReady(facts, door);
    await settle();
    // The tab navigates before the probe has run, and the probe runs in the next document.
    t.translation.pageGone('tab');
    t.script.show(door, { lang: 'de' });
    gate.release(undefined);
    t.script.holds.probe = undefined;
    await settle();
    t.translation.pageReady(facts, door);
    await settle();
    expect(t.script.log).toEqual(['probe t1', 'probe t2', 'find t1']);
    expect(t.state('tab')).toEqual(offered('de'));
  });
});

describe('probes', () => {
  it('wait one at a time for a tab: a page that stops loading again takes the waiting one’s place', async () => {
    const t = setup();
    const gate = held<undefined>();
    t.script.holds.probe = gate.promise;
    const tab = await t.open();
    expect(t.script.log).toEqual(['probe t1']);
    // A frame that stops loading over and over while the page does not answer.
    const door: PageDoor = { run: () => Promise.resolve(null) };
    const moved = t.script.show(door);
    for (let i = 0; i < 1_000; i += 1) {
      t.translation.pageReady(
        { ...tab.facts, url: `https://example.de/${i}` },
        i === 999 ? door : tab.door,
      );
    }
    await settle();
    expect(t.tokensMade()).toBe(1);
    gate.release(undefined);
    t.script.holds.probe = undefined;
    await t.drain();
    // The waiting probe reads the tab's facts and door as they are when it starts.
    expect(t.tokensMade()).toBe(2);
    expect(t.script.log).toEqual(['probe t1', 'probe t2']);
    expect(moved.token).toBe('t2');
    expect(t.state(tab.id)).toEqual(offered('de'));
    // And one may wait again once it has started.
    t.translation.pageReady(tab.facts, door);
    await t.drain();
    expect(t.tokensMade()).toBe(3);
  });

  it('that waited for a tab that is gone send nothing and make no token', async () => {
    const t = setup();
    const gate = held<undefined>();
    t.script.holds.probe = gate.promise;
    const tab = await t.open();
    t.translation.pageReady(tab.facts, tab.door);
    t.translation.pageGone(tab.id);
    gate.release(undefined);
    t.script.holds.probe = undefined;
    await t.drain();
    expect(t.script.log).toEqual(['probe t1']);
    expect(t.tokensMade()).toBe(1);
  });
});

describe('a new document', () => {
  it('in a language without a pair, or in English, offers nothing', async () => {
    const t = setup();
    expect(t.state((await t.open({ lang: 'fr' })).id)).toEqual(NO_TRANSLATION);
    expect(t.state((await t.open({ lang: 'en' })).id)).toEqual(NO_TRANSLATION);
  });

  it('is offered when the switch says so, and only then', async () => {
    const t = setup();
    const tab = await t.open({ lang: 'de-AT' });
    expect(t.state(tab.id)).toEqual(offered('de'));
    t.settings.offer = false;
    expect(t.state((await t.open()).id)).toEqual(NO_TRANSLATION);
  });

  it('in Japanese is told by its kana', async () => {
    const t = setup();
    const tab = await t.open({
      lang: '',
      sample: 'こんにちは、ねこがすきです。きょうはいいてんきですね。',
    });
    expect(t.state(tab.id)).toEqual(offered('ja'));
  });

  it('in a language marked "always" whose files are here is translated at once, whatever the switch', async () => {
    const t = setup({ always: ['de'], offer: false });
    const tab = await t.open();
    await t.drain();
    expect(t.state(tab.id)).toMatchObject({ phase: 'translated', from: 'de', done: 2, total: 2 });
    // Show original goes back to the offer.
    t.translation.showOriginal(tab.id);
    expect(t.state(tab.id)).toEqual(offered('de'));
  });

  it('in a language marked "always" whose files are not here is offered, and nothing is fetched', async () => {
    const t = setup({ always: ['ja'] });
    const tab = await t.open({ lang: 'ja' });
    await t.drain();
    expect(t.state(tab.id)).toEqual(offered('ja'));
    expect(t.packs.calls).toEqual([]);
  });
});

describe('translate', () => {
  it('runs from an offer: working, then translated, each change told', async () => {
    const t = setup();
    const tab = await t.open();
    t.changes.length = 0;
    const seen: TabTranslation[] = [];
    t.translation.onChange(() => seen.push(t.state(tab.id)));
    t.translation.translate(tab.id, 'de');
    expect(t.state(tab.id)).toEqual({ ...NO_TRANSLATION, phase: 'working', from: 'de' });
    await t.drain();
    expect(seen.map((one) => [one.phase, one.done, one.total])).toEqual([
      ['working', 0, 0],
      ['working', 0, 2],
      ['working', 2, 2],
      ['translated', 2, 2],
    ]);
    expect(t.changes.every((id) => id === tab.id)).toBe(true);
    expect(t.script.writes).toEqual([
      {
        token: 't1',
        writes: [
          { id: 1, texts: ['hello world'] },
          { id: 2, texts: ['the is a house'] },
        ],
      },
    ]);
  });

  it('runs from nothing, for "Translate page…" on a page whose language is not known', async () => {
    const t = setup();
    const tab = await t.open({ lang: '' });
    expect(t.state(tab.id)).toEqual(NO_TRANSLATION);
    t.translation.translate(tab.id, 'de');
    await t.drain();
    expect(t.state(tab.id)).toMatchObject({ phase: 'translated', from: 'de' });
    t.translation.showOriginal(tab.id);
    expect(t.state(tab.id)).toEqual(NO_TRANSLATION);
  });

  it('says partial when the page does', async () => {
    const t = setup();
    const tab = await t.open({ collects: [collected([unit(1, 'Haus')], true, true)] });
    t.translation.translate(tab.id, 'de');
    await t.drain();
    expect(t.state(tab.id)).toMatchObject({ phase: 'translated', partial: true });
  });

  it('does nothing while working, translated or fetching, for a language without a pair, or before the page is ready', async () => {
    const t = setup();
    t.translation.translate('nobody', 'de');
    expect(t.state('nobody')).toEqual(NO_TRANSLATION);
    const tab = await t.open();
    t.translation.translate(tab.id, 'fr');
    expect(t.state(tab.id)).toEqual(offered('de'));
    t.translation.translate(tab.id, 'de');
    t.translation.translate(tab.id, 'de');
    await t.drain();
    t.translation.translate(tab.id, 'de');
    await t.drain();
    expect(t.script.log.filter((line) => line.startsWith('collect'))).toHaveLength(1);
    const fetching = await t.open({ lang: 'ja' });
    t.translation.translate(fetching.id, 'ja');
    t.translation.translate(fetching.id, 'ja');
    expect(t.packs.calls).toEqual(['download ja']);
    expect(t.state(fetching.id).phase).toBe('fetching');
  });
});

describe('a language whose files are not here', () => {
  it('is fetched, and the page translated once they are ready', async () => {
    const t = setup();
    const tab = await t.open({ lang: 'ja', sample: '' });
    t.translation.translate(tab.id, 'ja');
    expect(t.packs.calls).toEqual(['download ja']);
    expect(t.state(tab.id)).toEqual({ ...NO_TRANSLATION, phase: 'fetching', from: 'ja' });
    t.packs.set('ja', { kind: 'downloading', receivedBytes: 10 });
    expect(t.state(tab.id).phase).toBe('fetching');
    t.packs.set('ja', READY);
    expect(t.state(tab.id).phase).toBe('working');
    await t.drain();
    expect(t.state(tab.id)).toMatchObject({ phase: 'translated', from: 'ja' });
    expect(t.engine.calls.every((call) => call.from === 'ja')).toBe(true);
  });

  it('that is already being fetched is waited for, not fetched twice; every tab that waits goes on', async () => {
    const t = setup({ packs: [pack('de', DOWNLOADING), pack('ja', ABSENT)] });
    const one = await t.open();
    const two = await t.open();
    t.translation.translate(one.id, 'de');
    t.translation.translate(two.id, 'de');
    expect(t.packs.calls).toEqual([]);
    t.packs.set('de', READY);
    await t.drain();
    expect(t.state(one.id).phase).toBe('translated');
    expect(t.state(two.id).phase).toBe('translated');
  });

  it('is fetched in no private tab, and nowhere that keeps nothing', async () => {
    const t = setup();
    const tab = await t.open({ lang: 'ja' }, { private: true });
    t.translation.translate(tab.id, 'ja');
    expect(t.state(tab.id)).toEqual({
      ...NO_TRANSLATION,
      phase: 'failed',
      from: 'ja',
      problem: 'files',
    });
    const kept = setup({ writable: false });
    const other = await kept.open({ lang: 'ja' });
    kept.translation.translate(other.id, 'ja');
    expect(kept.state(other.id)).toMatchObject({ phase: 'failed', problem: 'files' });
    expect([...t.packs.calls, ...kept.packs.calls]).toEqual([]);
  });

  it('in a private tab is used when it is here', async () => {
    const t = setup();
    const tab = await t.open({}, { private: true });
    t.translation.translate(tab.id, 'de');
    await t.drain();
    expect(t.state(tab.id).phase).toBe('translated');
  });

  it('cancelled sends the tabs back to the offer, or to nothing', async () => {
    const t = setup();
    const one = await t.open({ lang: 'ja' });
    const two = await t.open({ lang: '' });
    t.translation.translate(one.id, 'ja');
    t.translation.translate(two.id, 'ja');
    t.packs.set('ja', ABSENT);
    expect(t.state(one.id)).toEqual(offered('ja'));
    expect(t.state(two.id)).toEqual(NO_TRANSLATION);
  });

  it('failed sends the tabs to failed with files, and Try again fetches anew', async () => {
    const t = setup();
    const tab = await t.open({ lang: 'ja' });
    t.translation.translate(tab.id, 'ja');
    t.packs.set('ja', { kind: 'failed', reason: 'network' });
    expect(t.state(tab.id)).toEqual({
      ...NO_TRANSLATION,
      phase: 'failed',
      from: 'ja',
      problem: 'files',
    });
    t.translation.translate(tab.id, 'ja');
    expect(t.packs.calls).toEqual(['download ja', 'download ja']);
    expect(t.state(tab.id).phase).toBe('fetching');
  });

  it('whose download does not start is failed with files', async () => {
    const t = setup();
    t.packs.packs.download = () => undefined;
    const tab = await t.open({ lang: 'ja' });
    t.translation.translate(tab.id, 'ja');
    expect(t.state(tab.id)).toMatchObject({ phase: 'failed', problem: 'files' });
  });
});

describe('failures', () => {
  it('of the engine are failed with engine, and with site the second time for one site', async () => {
    const t = setup();
    t.engine.answerWith(() => ({ ok: false, why: 'engine' }));
    const again = collected([unit(1, 'Hallo')], true);
    const one = await t.open({ collects: [again, again, again] });
    t.translation.translate(one.id, 'de');
    await t.drain();
    expect(t.state(one.id)).toMatchObject({ phase: 'failed', from: 'de', problem: 'engine' });
    // Try again: the second time for this site.
    t.translation.translate(one.id, 'de');
    await t.drain();
    expect(t.state(one.id)).toMatchObject({ phase: 'failed', problem: 'site' });
    // Nothing more for this site: neither Try again, nor another tab, nor a new page there.
    const collects = t.script.log.filter((line) => line.startsWith('collect')).length;
    t.translation.translate(one.id, 'de');
    const two = await t.open({}, { url: 'https://example.de/andere' });
    expect(t.state(two.id)).toMatchObject({ phase: 'failed', from: 'de', problem: 'site' });
    t.translation.translate(two.id, 'de');
    await t.drain();
    expect(t.script.log.filter((line) => line.startsWith('collect'))).toHaveLength(collects);
    // Another site is translated as before.
    t.engine.answerWith((texts) => ({ ok: true, texts: texts.map((text) => english(text)) }));
    const three = await t.open({}, { url: 'https://example.at/' });
    t.translation.translate(three.id, 'de');
    await t.drain();
    expect(t.state(three.id).phase).toBe('translated');
  });

  it('of the engine are the count the pictures service shares (`sites`): one count, both ways', async () => {
    const t = setup();
    t.engine.answerWith(() => ({ ok: false, why: 'engine' }));
    const again = collected([unit(1, 'Hallo')], true);
    const one = await t.open({ collects: [again, again] });
    t.translation.translate(one.id, 'de');
    await t.drain();
    expect(t.translation.sites.blocked('https://example.de/')).toBe(false);
    // A stop that the pictures service counts makes the second.
    t.translation.sites.stopped('https://example.de/bilder');
    expect(t.translation.sites.blocked('https://example.de/')).toBe(true);
    expect(t.translation.sites.blocked('https://example.at/')).toBe(false);
    t.translation.translate(one.id, 'de');
    await t.drain();
    expect(t.state(one.id)).toMatchObject({ phase: 'failed', problem: 'site' });
    expect(t.script.log.filter((line) => line.startsWith('collect'))).toHaveLength(1);
    // And two text runs that end with engine block the site for the pictures service.
    const u = setup();
    u.engine.answerWith(() => ({ ok: false, why: 'engine' }));
    const two = await u.open({ collects: [again, again] });
    for (let round = 0; round < 2; round += 1) {
      u.translation.translate(two.id, 'de');
      await u.drain();
    }
    expect(u.translation.sites.blocked('https://example.de/anders')).toBe(true);
  });

  it('of the engine count for the site in every tab', async () => {
    const t = setup();
    t.engine.answerWith(() => ({ ok: false, why: 'engine' }));
    const one = await t.open();
    const two = await t.open({}, { url: 'https://example.de/zwei' });
    t.translation.translate(one.id, 'de');
    await t.drain();
    t.translation.translate(two.id, 'de');
    await t.drain();
    expect(t.state(one.id).problem).toBe('engine');
    expect(t.state(two.id).problem).toBe('site');
  });

  it('of the files during a run are failed with files', async () => {
    const t = setup();
    t.engine.answerWith(() => ({ ok: false, why: 'files' }));
    const tab = await t.open();
    t.translation.translate(tab.id, 'de');
    await t.drain();
    expect(t.state(tab.id)).toMatchObject({ phase: 'failed', problem: 'files' });
  });

  it('of the page, three times running, are failed with page', async () => {
    const t = setup();
    const tab = await t.open({ collects: [null, null, null] });
    t.translation.translate(tab.id, 'de');
    await t.drain();
    expect(t.script.log.filter((line) => line.startsWith('collect'))).toHaveLength(PAGE_TRIES);
    expect(t.state(tab.id)).toMatchObject({ phase: 'failed', problem: 'page' });
  });
});

describe('a run that fails', () => {
  /** A page of one collect's worth that takes two engine calls. */
  const twoBatches = (more: FakeShown = {}): FakeShown => ({
    collects: [
      collected(
        Array.from({ length: MAX_BATCH_TEXTS + 1 }, (_, at) => unit(at + 1, 'Haus')),
        true,
      ),
    ],
    ...more,
  });
  /** The engine translates the first call and fails at the second. */
  const failSecond = (t: ReturnType<typeof setup>, why: 'engine' | 'files'): void => {
    let calls = 0;
    t.engine.answerWith((texts) =>
      ++calls === 2 ? { ok: false, why } : { ok: true, texts: texts.map((text) => english(text)) },
    );
  };
  const translating = (t: ReturnType<typeof setup>): void => {
    t.engine.answerWith((texts) => ({ ok: true, texts: texts.map((text) => english(text)) }));
  };

  it.each(['engine', 'files'] as const)(
    'with %s puts the page back at once, and its counts go to zero',
    async (why) => {
      const t = setup();
      const tab = await t.open(twoBatches());
      failSecond(t, why);
      t.translation.translate(tab.id, 'de');
      // No pause of a retry passes.
      for (let i = 0; i < 10; i += 1) await settle();
      expect(t.state(tab.id)).toEqual({
        ...NO_TRANSLATION,
        phase: 'failed',
        from: 'de',
        problem: why,
      });
      expect(t.script.log).toEqual(['probe t1', 'collect t1', 'apply t1', 'restore t1']);
    },
  );

  it('with page, and with site, puts the page back too', async () => {
    const t = setup();
    const page = await t.open({ collects: [null, null, null] });
    t.translation.translate(page.id, 'de');
    await t.drain();
    expect(t.state(page.id)).toEqual({
      ...NO_TRANSLATION,
      phase: 'failed',
      from: 'de',
      problem: 'page',
    });
    expect(t.script.log.at(-1)).toBe('restore t1');

    const site = await t.open(twoBatches(), { url: 'https://example.ch/' });
    failSecond(t, 'engine');
    t.translation.translate(site.id, 'de');
    await t.drain();
    failSecond(t, 'engine');
    t.translation.translate(site.id, 'de');
    await t.drain();
    expect(t.state(site.id)).toEqual({
      ...NO_TRANSLATION,
      phase: 'failed',
      from: 'de',
      problem: 'site',
    });
    expect(t.script.log.at(-1)).toBe('restore t2');
  });

  it('asks the page to put everything back again, and no more once the tab has left the document', async () => {
    const t = setup();
    const tab = await t.open(twoBatches({ restoresFail: 10 }));
    failSecond(t, 'engine');
    t.translation.translate(tab.id, 'de');
    for (let i = 0; i < 10; i += 1) await settle();
    // The next try waits for its pause.
    expect(t.script.log.filter((line) => line.startsWith('restore'))).toHaveLength(1);
    await t.drain();
    expect(t.script.log.filter((line) => line.startsWith('restore'))).toHaveLength(PAGE_TRIES);

    const gone = await t.open(twoBatches({ restoresFail: 10 }));
    failSecond(t, 'engine');
    t.translation.translate(gone.id, 'de');
    for (let i = 0; i < 10; i += 1) await settle();
    t.translation.pageGone(gone.id);
    await t.drain();
    expect(t.script.log.filter((line) => line === 'restore t2')).toHaveLength(1);
  });

  it('is tried again from a restore of its own: the page is read from its top once it has answered', async () => {
    const t = setup();
    const tab = await t.open(twoBatches());
    failSecond(t, 'engine');
    t.translation.translate(tab.id, 'de');
    await t.drain();
    translating(t);
    const before = t.script.log.length;
    t.translation.translate(tab.id, 'de');
    expect(t.state(tab.id)).toEqual({ ...NO_TRANSLATION, phase: 'working', from: 'de' });
    await t.drain();
    expect(t.script.log.slice(before)).toEqual([
      'restore t1',
      'collect t1',
      'apply t1',
      'apply t1',
    ]);
    expect(t.state(tab.id)).toMatchObject({
      phase: 'translated',
      done: MAX_BATCH_TEXTS + 1,
      total: MAX_BATCH_TEXTS + 1,
    });
    // A run after that one begins as any other.
    t.translation.showOriginal(tab.id);
    await t.drain();
    const shown = t.script.log.length;
    t.translation.translate(tab.id, 'de');
    await t.drain();
    expect(t.script.log.slice(shown)).toEqual(['collect t1', 'apply t1', 'apply t1']);
  });

  it('is forgotten with its document: the next document’s run begins as any other', async () => {
    const t = setup();
    const tab = await t.open(twoBatches());
    failSecond(t, 'engine');
    t.translation.translate(tab.id, 'de');
    await t.drain();
    // Try again in a language whose files are not here: the tab waits for them, and its page moves on.
    t.translation.translate(tab.id, 'ja');
    expect(t.state(tab.id).phase).toBe('fetching');
    t.script.show(tab.door);
    t.translation.pageReady(tab.facts, tab.door);
    await t.drain();
    translating(t);
    const before = t.script.log.length;
    t.translation.translate(tab.id, 'de');
    await t.drain();
    expect(t.script.log.slice(before)).toEqual(['collect t2', 'apply t2']);
  });

  it('is tried again only once the page says it put everything back: otherwise failed with page', async () => {
    const t = setup();
    const tab = await t.open(twoBatches({ restoresFail: 100 }));
    failSecond(t, 'engine');
    t.translation.translate(tab.id, 'de');
    await t.drain();
    translating(t);
    const before = t.script.log.length;
    t.translation.translate(tab.id, 'de');
    await t.drain();
    // The run's own restore, and then the failure's: the page is never read.
    expect(t.script.log.slice(before)).toEqual(
      Array.from({ length: 2 * PAGE_TRIES }, () => 'restore t1'),
    );
    expect(t.state(tab.id)).toMatchObject({ phase: 'failed', problem: 'page' });
  });

  it('of the files before any run begins the next one with a restore too', async () => {
    const t = setup();
    const tab = await t.open({ lang: 'ja' });
    t.translation.translate(tab.id, 'ja');
    t.packs.set('ja', { kind: 'failed', reason: 'network' });
    t.packs.packs.download = (from) => {
      t.packs.calls.push(`download ${from}`);
      t.packs.set(from, READY);
    };
    t.translation.translate(tab.id, 'ja');
    await t.drain();
    expect(t.script.log).toEqual(['probe t1', 'restore t1', 'collect t1', 'apply t1']);
  });
});

describe('show original', () => {
  it('stops the run before a call of it that waits its turn is sent', async () => {
    const t = setup();
    const tab = await t.open();
    const engine = held<EngineAnswer>();
    t.engine.answerWith(() => engine.promise);
    t.translation.translate(tab.id, 'de');
    await settle();
    // The page stops loading again, and the probe is slow: the run's apply waits behind it.
    const probe = held<undefined>();
    t.script.holds.probe = probe.promise;
    t.translation.pageReady(tab.facts, tab.door);
    await settle();
    engine.release({ ok: true, texts: ['hello world', 'the is a house'] });
    await settle();
    t.translation.showOriginal(tab.id);
    probe.release(undefined);
    t.script.holds.probe = undefined;
    await t.drain();
    expect(t.script.log).toEqual(['probe t1', 'collect t1', 'probe t2', 'find t1', 'restore t1']);
    expect(t.script.writes).toEqual([]);
  });

  it('stops the run, restores after the call under way, and offers again; nothing is written after', async () => {
    const t = setup();
    const tab = await t.open({
      collects: [collected([unit(1, 'Hallo')]), collected([unit(2, 'Welt')], true)],
    });
    const gate = held<undefined>();
    t.script.holds.apply = gate.promise;
    t.translation.translate(tab.id, 'de');
    await settle();
    expect(t.script.log.at(-1)).toBe('apply t1');
    t.translation.showOriginal(tab.id);
    expect(t.state(tab.id)).toEqual(offered('de'));
    await settle();
    expect(t.script.log.at(-1)).toBe('apply t1');
    gate.release(undefined);
    t.script.holds.apply = undefined;
    await t.drain();
    expect(t.script.log).toEqual(['probe t1', 'collect t1', 'apply t1', 'restore t1']);
    expect(t.engine.calls).toHaveLength(1);
    // And the page can be translated again.
    t.translation.translate(tab.id, 'de');
    await t.drain();
    expect(t.state(tab.id).phase).toBe('translated');
  });

  it('does nothing on a page that is offered, or not known', async () => {
    const t = setup();
    const tab = await t.open();
    t.translation.showOriginal(tab.id);
    t.translation.showOriginal('nobody');
    await t.drain();
    expect(t.script.log).toEqual(['probe t1']);
    expect(t.state(tab.id)).toEqual(offered('de'));
  });

  it('on a failed page asks the page once more to put everything back; the phase stays', async () => {
    const t = setup();
    const tab = await t.open();
    t.engine.answerWith(() => ({ ok: false, why: 'engine' }));
    t.translation.translate(tab.id, 'de');
    await t.drain();
    const failed = t.state(tab.id);
    expect(failed).toMatchObject({ phase: 'failed', problem: 'engine' });
    const before = t.script.log.length;
    t.translation.showOriginal(tab.id);
    await t.drain();
    expect(t.script.log.slice(before)).toEqual(['restore t1']);
    expect(t.state(tab.id)).toEqual(failed);
  });
});

describe('a page that is gone', () => {
  it('in mid-run stops it: no further engine call and no apply', async () => {
    const t = setup();
    const tab = await t.open({
      collects: [collected([unit(1, 'Hallo')]), collected([unit(2, 'Welt')], true)],
    });
    const gate = held<EngineAnswer>();
    t.engine.answerWith(() => gate.promise);
    t.translation.translate(tab.id, 'de');
    await settle();
    expect(t.engine.calls).toHaveLength(1);
    t.changes.length = 0;
    t.translation.pageGone(tab.id);
    expect(t.state(tab.id)).toEqual(NO_TRANSLATION);
    expect(t.changes).toEqual([tab.id]);
    gate.release({ ok: true, texts: ['hello'] });
    await t.drain();
    expect(t.engine.calls).toHaveLength(1);
    expect(t.script.writes).toEqual([]);
    // Nothing is known of the tab any more.
    t.translation.translate(tab.id, 'de');
    t.translation.showOriginal(tab.id);
    expect(t.script.log).toEqual(['probe t1', 'collect t1']);
  });

  it('whose state was nothing tells nobody', async () => {
    const t = setup();
    const tab = await t.open({ lang: 'en' });
    t.changes.length = 0;
    t.translation.pageGone(tab.id);
    t.translation.pageGone('nobody');
    expect(t.changes).toEqual([]);
  });
});

describe('the check', () => {
  const sentences = (count: number, from = 1): Unit[] =>
    Array.from({ length: count }, (_, at) => unit(from + at, 'Hallo'));

  it('asks nothing without a model, or with its switch off', async () => {
    const doubtful = vi.fn<Doubtful>(() => [0]);
    const none = setup({ checkOn: true, doubtful });
    const one = await none.open();
    none.translation.translate(one.id, 'de');
    await none.drain();
    const model = fakeCheck();
    const off = setup({ check: model.check, checkOn: false, doubtful });
    const two = await off.open();
    off.translation.translate(two.id, 'de');
    await off.drain();
    expect(doubtful).not.toHaveBeenCalled();
    expect(model.asked).toEqual([]);
  });

  it('does not hold the translation up, one sentence at a time, and counts what it read and changed', async () => {
    const model = fakeCheck();
    const t = setup({ check: model.check, checkOn: true });
    const tab = await t.open();
    t.translation.translate(tab.id, 'de');
    await t.drain();
    expect(t.state(tab.id)).toMatchObject({ phase: 'translated', checked: 0, changed: 0 });
    expect(model.asked).toEqual(['Hallo Welt']);
    model.answer({ ok: false, better: 'Hello, world' });
    await t.drain();
    expect(model.asked).toEqual(['Hallo Welt', 'Das ist ein Haus']);
    expect(t.script.writes.at(-1)).toEqual({
      token: 't1',
      writes: [{ id: 1, texts: ['Hello, world'] }],
    });
    model.answer({ ok: true });
    await t.drain();
    expect(model.most()).toBe(1);
    expect(t.state(tab.id)).toMatchObject({ phase: 'translated', checked: 2, changed: 1 });
  });

  it(`sends at most ${MAX_PAGE_CHECKS} for a document, across its batches and its runs`, async () => {
    const model = fakeCheck();
    const t = setup({ check: model.check, checkOn: true });
    const tab = await t.open({
      collects: [
        collected(sentences(8)),
        collected(sentences(8, 9), true),
        collected(sentences(8, 17), true),
      ],
    });
    t.translation.translate(tab.id, 'de');
    for (let i = 0; i < 16; i += 1) {
      await t.drain();
      model.answer({ ok: true });
    }
    await t.drain();
    expect(model.asked).toHaveLength(MAX_PAGE_CHECKS);
    // Show original and translate again: the document has no checks left.
    t.translation.showOriginal(tab.id);
    t.translation.translate(tab.id, 'de');
    await t.drain();
    expect(model.asked).toHaveLength(MAX_PAGE_CHECKS);
    // A new document has its own.
    t.script.show(tab.door, { collects: [collected(sentences(1), true)] });
    t.translation.pageReady(tab.facts, tab.door);
    await settle();
    t.translation.translate(tab.id, 'de');
    await t.drain();
    expect(model.asked).toHaveLength(MAX_PAGE_CHECKS + 1);
  });

  it('ends with Show original: no sentence more is asked about or written', async () => {
    const model = fakeCheck();
    const t = setup({ check: model.check, checkOn: true });
    const tab = await t.open();
    t.translation.translate(tab.id, 'de');
    await t.drain();
    t.translation.showOriginal(tab.id);
    model.answer({ ok: false, better: 'Hi' });
    await t.drain();
    expect(model.asked).toHaveLength(1);
    expect(t.script.writes).toHaveLength(1);
    expect(t.state(tab.id)).toEqual(offered('de'));
  });
});

describe('a page whose calls reject', () => {
  it('throws nothing and leaves no rejection unhandled', async () => {
    const t = setup();
    const tab = await t.open();
    t.translation.translate(tab.id, 'de');
    await t.drain();
    // The document is gone: every call through its door rejects from now on.
    const gone = (): Promise<never> => Promise.reject(new Error('WebFrame was removed'));
    Object.assign(t.script.script, { probe: gone, collect: gone, apply: gone, restore: gone });
    t.translation.showOriginal(tab.id);
    t.translation.pageReady(tab.facts, tab.door);
    await t.drain();
    expect(t.state(tab.id)).toEqual(offered('de'));
    t.translation.translate(tab.id, 'de');
    await t.drain();
    expect(t.state(tab.id)).toMatchObject({ phase: 'failed', problem: 'page' });
  });
});

describe('the service', () => {
  it('knows nothing of a tab it was not told of', () => {
    expect(setup().translation.stateOf('nobody')).toEqual(NO_TRANSLATION);
  });

  it('closed stops every run and closes the packs and the engine', async () => {
    const t = setup();
    const tab = await t.open({
      collects: [collected([unit(1, 'Hallo')]), collected([unit(2, 'Welt')], true)],
    });
    const gate = held<EngineAnswer>();
    t.engine.answerWith(() => gate.promise);
    t.translation.translate(tab.id, 'de');
    await settle();
    t.translation.close();
    gate.release({ ok: true, texts: ['hello'] });
    await t.drain();
    expect(t.packs.closed()).toBe(true);
    expect(t.engine.closed()).toBe(true);
    expect(t.script.writes).toEqual([]);
    t.translation.pageReady(tab.facts, tab.door);
    t.translation.download('ja');
    await t.drain();
    expect(t.script.log).toEqual(['probe t1', 'collect t1']);
    expect(t.packs.calls).toEqual([]);
  });

  it('logs nothing of a page, of a translation or of a failure', async () => {
    const logged = [
      vi.spyOn(console, 'log'),
      vi.spyOn(console, 'info'),
      vi.spyOn(console, 'warn'),
      vi.spyOn(console, 'error'),
      vi.spyOn(console, 'debug'),
    ];
    const model = fakeCheck();
    const t = setup({ check: model.check, checkOn: true });
    const tab = await t.open();
    t.translation.translate(tab.id, 'de');
    await t.drain();
    model.answer({ ok: false, better: 'Hi' });
    t.engine.answerWith(() => ({ ok: false, why: 'engine' }));
    const other = await t.open({ collects: [null, null, null] });
    t.translation.translate(other.id, 'de');
    await t.drain();
    for (const spy of logged) {
      expect(spy).not.toHaveBeenCalled();
    }
  });
});

describe('a tab’s page, for the pictures', () => {
  it('is nothing for a tab not known, before its document holds a token, once gone, or once closed', async () => {
    const t = setup();
    expect(t.translation.pageOf('nobody')).toBeNull();
    t.script.hold(true, ['probe']);
    const waiting = await t.open();
    expect(t.translation.pageOf(waiting.id)).toBeNull();
    t.script.hold(false);
    const tab = await t.open();
    expect(t.translation.pageOf(tab.id)).toMatchObject({
      facts: tab.facts,
      door: tab.door,
      token: 't2',
    });
    t.translation.pageGone(tab.id);
    expect(t.translation.pageOf(tab.id)).toBeNull();
    const other = await t.open();
    t.translation.close();
    expect(t.translation.pageOf(other.id)).toBeNull();
  });

  it('runs a call in the tab’s turn, after the calls the tab made before', async () => {
    const t = setup();
    const tab = await t.open();
    const gate = held<unknown>();
    t.script.holds.collect = gate.promise;
    t.translation.translate(tab.id, 'de');
    await settle();
    const page = t.translation.pageOf(tab.id);
    const order: string[] = [];
    t.script.onAnswered((line) => order.push(line));
    const answer = page?.call(new AbortController().signal, () => {
      order.push('pictures');
      return Promise.resolve(7);
    });
    await settle();
    expect(order).toEqual([]);
    gate.release(undefined);
    expect(await answer).toBe(7);
    expect(order).toEqual(['collect t1', 'pictures']);
  });

  it('answers a call with nothing once the tab is in another document, or its signal was aborted before its turn', async () => {
    const t = setup();
    const tab = await t.open();
    const page = t.translation.pageOf(tab.id);
    let runs = 0;
    const work = (): Promise<number> => {
      runs += 1;
      return Promise.resolve(1);
    };
    const stopped = new AbortController();
    stopped.abort();
    expect(await page?.call(stopped.signal, work)).toBeNull();
    // The tab's frame shows another document, which takes a token of its own.
    t.script.show(tab.door);
    t.translation.pageReady(tab.facts, tab.door);
    await t.drain();
    expect(t.translation.pageOf(tab.id)?.token).toBe('t2');
    expect(await page?.call(new AbortController().signal, work)).toBeNull();
    expect(runs).toBe(0);
    expect(await t.translation.pageOf(tab.id)?.call(new AbortController().signal, work)).toBe(1);
  });

  it('answers a call that rejects with nothing', async () => {
    const t = setup();
    const tab = await t.open();
    const page = t.translation.pageOf(tab.id);
    expect(
      await page?.call(new AbortController().signal, () => Promise.reject(new Error('gone'))),
    ).toBeNull();
  });
});
