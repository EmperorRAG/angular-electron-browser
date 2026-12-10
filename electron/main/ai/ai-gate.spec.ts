import { describe, expect, it } from 'vitest';
import type { PermissionSetting, SitePermissionsState } from '@oriel/contract';
import {
  MAX_ASKS,
  MAX_REVOKED,
  type AskOp,
  type Caller,
  type FromMain,
} from '../../ai-host/protocol';
import { createStore } from '../store';
import {
  createAiGate,
  MAX_ASKING_DOCUMENTS,
  MAX_ONCE,
  MAX_ONCE_BLOCKS,
  type AiGate,
  type CallingPage,
  type CheckTab,
  type GatePermissions,
} from './ai-gate';

const TIDES = 'https://tides.example';
const HARBOUR = 'https://harbour.example';

type Profile = 'normal' | 'private';

/** A calling document, as the host describes it. */
const caller = (frame = 1, origin = TIDES, tab = 7): Caller => ({
  webContentsId: tab,
  renderProcessId: 3,
  frameToken: frame.toString(16).padStart(32, '0'),
  origin,
});

/** The page main finds behind a call. */
const page = (
  profile: Profile,
  tabId: string,
  origin = TIDES,
  frameOrigin: unknown = origin,
): CallingPage<Profile> => ({ profile, tabId, tabUrl: `${origin}/za/hout-bay`, frameOrigin });

const kept = (origin: string, setting: PermissionSetting): SitePermissionsState => ({
  sites: [{ origin, grants: { 'language-model': setting } }],
});

/** A question that is with the person. */
interface OpenQuestion {
  readonly tabId: string;
  readonly origin: string;
  readonly permission: string;
  answer(setting: PermissionSetting | null): void;
  fail(): void;
}

interface FakePermissions extends GatePermissions {
  /** Every question put to the person, oldest first. */
  readonly questions: OpenQuestion[];
  set(state: SitePermissionsState): void;
}

function fakePermissions(): FakePermissions {
  const store = createStore<SitePermissionsState>({ sites: [] });
  const questions: OpenQuestion[] = [];
  return {
    get: store.get,
    subscribe: store.subscribe,
    set: store.set,
    questions,
    request: (tabId, origin, permission) =>
      new Promise((resolve, reject) => {
        questions.push({
          tabId,
          origin,
          permission,
          answer: resolve,
          fail: () => reject(new Error('no window to ask in')),
        });
      }),
  };
}

/** Lets everything that is ready to run, run. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function setup(): {
  readonly gate: AiGate<Profile>;
  readonly sent: FromMain[];
  /** The answers sent to the host, as `[id, allowed]`, oldest first. */
  readonly answers: () => (readonly [number, boolean])[];
  readonly flags: {
    enabled: boolean;
    ready: boolean;
    readyAsked: number;
    checking: boolean;
    checkModel: boolean;
  };
  /** The sites the gate said were blocked, as `[profile, origin]`, oldest first. */
  readonly blocks: (readonly [Profile, string])[];
  readonly struck: Set<string>;
  /** The tabs an extension holds, or whose window it controls. */
  readonly controlled: Set<string>;
  /** The page main finds for a tab's web contents. */
  readonly pages: Map<number, CallingPage<Profile>>;
  readonly contents: Map<Profile, number[]>;
  readonly normal: FakePermissions;
  readonly hidden: FakePermissions;
  readonly ask: (id: number, op: AskOp, from?: Caller) => void;
} {
  const sent: FromMain[] = [];
  const flags = { enabled: true, ready: true, readyAsked: 0, checking: true, checkModel: true };
  const blocks: (readonly [Profile, string])[] = [];
  const struck = new Set<string>();
  const controlled = new Set<string>();
  const pages = new Map<number, CallingPage<Profile>>([
    [7, page('normal', 'tab-7')],
    [9, page('private', 'tab-9')],
  ]);
  const contents = new Map<Profile, number[]>([
    ['normal', [7, 8]],
    ['private', [9]],
  ]);
  const normal = fakePermissions();
  const hidden = fakePermissions();
  const gate = createAiGate<Profile>({
    enabled: () => flags.enabled,
    ready: () => {
      flags.readyAsked += 1;
      return flags.ready;
    },
    struck: (origin) => struck.has(origin),
    pageOf: (from) => pages.get(from.webContentsId),
    contentsOf: (profile) => contents.get(profile) ?? [],
    send: (message) => {
      sent.push(message);
      return true;
    },
    checking: () => flags.checking,
    checkModel: () => flags.checkModel,
    blocked: (profile, origin) => blocks.push([profile, origin]),
    controlled: (tabId) => controlled.has(tabId),
  });
  gate.attach({ key: 'normal', permissions: normal });
  gate.attach({ key: 'private', permissions: hidden });
  return {
    gate,
    sent,
    answers: () =>
      sent.flatMap((message) =>
        message.type === 'answer' ? [[message.id, message.allowed] as const] : [],
      ),
    flags,
    blocks,
    struck,
    controlled,
    pages,
    contents,
    normal,
    hidden,
    ask: (id, op, from = caller()) => gate.ask({ type: 'ask', id, op, caller: from }),
  };
}

describe('the gate', () => {
  it('tells a site that has no answer yet that the model is there, and asks nobody', () => {
    const made = setup();
    made.ask(1, 'availability');
    expect(made.answers()).toEqual([[1, true]]);
    expect(made.normal.questions).toEqual([]);
  });

  it('asks the person before a conversation starts, in the tab of the page', async () => {
    const made = setup();
    made.ask(1, 'create');
    expect(made.answers()).toEqual([]);
    expect(made.normal.questions).toHaveLength(1);
    expect(made.normal.questions[0]).toMatchObject({
      tabId: 'tab-7',
      origin: TIDES,
      permission: 'language-model',
    });
    made.normal.questions[0]?.answer('allow');
    await settle();
    expect(made.answers()).toEqual([[1, true]]);
  });

  it('refuses the conversation the person says no to', async () => {
    const made = setup();
    made.ask(1, 'create');
    made.normal.questions[0]?.answer('block');
    await settle();
    expect(made.answers()).toEqual([[1, false]]);
  });

  it('refuses the conversation the person says no to, whatever they have kept for the site meanwhile', async () => {
    const made = setup();
    made.ask(1, 'create');
    // Allowed in the site's information while the question is open, and then answered with a no.
    made.normal.set(kept(TIDES, 'allow'));
    made.normal.questions[0]?.answer('block');
    await settle();
    expect(made.answers()).toEqual([[1, false]]);
  });

  it('refuses when the question goes away unanswered or cannot be put, and asks again next time', async () => {
    const made = setup();
    made.ask(1, 'create');
    made.normal.questions[0]?.answer(null);
    await settle();
    made.ask(2, 'create');
    made.normal.questions[1]?.fail();
    await settle();
    expect(made.answers()).toEqual([
      [1, false],
      [2, false],
    ]);
    made.ask(3, 'create');
    expect(made.normal.questions).toHaveLength(3);
  });

  it('refuses when the question throws before it is put', async () => {
    const made = setup();
    const broken: GatePermissions = {
      ...made.normal,
      request: () => {
        throw new Error('no queue');
      },
    };
    made.gate.attach({ key: 'normal', permissions: broken });
    made.ask(1, 'create');
    await settle();
    expect(made.answers()).toEqual([[1, false]]);
  });

  it('keeps an answer given once for that document, and for no other', async () => {
    const made = setup();
    made.ask(1, 'create');
    made.normal.questions[0]?.answer('allow');
    await settle();
    // The same document starts another conversation: nobody is asked.
    made.ask(2, 'create');
    made.ask(3, 'availability');
    expect(made.answers()).toEqual([
      [1, true],
      [2, true],
      [3, true],
    ]);
    expect(made.normal.questions).toHaveLength(1);
    // The page was loaded again: another document, another question.
    made.ask(4, 'create', caller(2));
    expect(made.normal.questions).toHaveLength(2);
  });

  it('keeps a no given once for that document: it is told that there is no model', async () => {
    const made = setup();
    made.ask(1, 'create');
    made.normal.questions[0]?.answer('block');
    await settle();
    made.ask(2, 'availability');
    made.ask(3, 'create');
    expect(made.answers()).toEqual([
      [1, false],
      [2, false],
      [3, false],
    ]);
    expect(made.normal.questions).toHaveLength(1);
    // Another document of the site is told that the model is there, and may ask.
    made.ask(4, 'availability', caller(2));
    expect(made.answers().at(-1)).toEqual([4, true]);
  });

  it('follows the answer the person asked to keep, without asking', () => {
    const made = setup();
    made.normal.set(kept(TIDES, 'allow'));
    made.ask(1, 'create');
    made.normal.set(kept(TIDES, 'block'));
    made.ask(2, 'availability');
    made.ask(3, 'create');
    expect(made.answers()).toEqual([
      [1, true],
      [2, false],
      [3, false],
    ]);
    expect(made.normal.questions).toEqual([]);
  });

  it('uses no kept yes in a tab under an extension’s control: the person is asked, as if nothing were kept', async () => {
    const made = setup();
    made.normal.set(kept(TIDES, 'allow'));
    made.controlled.add('tab-7');
    made.ask(1, 'create');
    expect(made.answers()).toEqual([]);
    expect(made.normal.questions).toHaveLength(1);
    expect(made.normal.questions[0]).toMatchObject({ tabId: 'tab-7', origin: TIDES });
    made.normal.questions[0]?.answer('allow');
    await settle();
    expect(made.answers()).toEqual([[1, true]]);
  });

  it('still refuses a site kept blocked in a tab under an extension’s control, asking nobody', () => {
    const made = setup();
    made.normal.set(kept(TIDES, 'block'));
    made.controlled.add('tab-7');
    made.ask(1, 'create');
    made.ask(2, 'availability');
    expect(made.answers()).toEqual([
      [1, false],
      [2, false],
    ]);
    expect(made.normal.questions).toEqual([]);
  });

  it('follows a kept yes in a tab nobody controls, while another tab is controlled', () => {
    const made = setup();
    made.normal.set(kept(TIDES, 'allow'));
    made.controlled.add('tab-8');
    made.ask(1, 'create');
    expect(made.answers()).toEqual([[1, true]]);
    expect(made.normal.questions).toEqual([]);
  });

  it('puts the kept answer before one given once', async () => {
    const made = setup();
    made.ask(1, 'create');
    made.normal.questions[0]?.answer('block');
    await settle();
    // The person changes their mind in the site's information.
    made.normal.set(kept(TIDES, 'allow'));
    made.ask(2, 'create');
    expect(made.answers().at(-1)).toEqual([2, true]);
  });

  it('asks in a private window by its own answers, and keeps the profiles apart', async () => {
    const made = setup();
    made.normal.set(kept(TIDES, 'allow'));
    made.ask(1, 'create', caller(1, TIDES, 9));
    expect(made.hidden.questions).toHaveLength(1);
    expect(made.hidden.questions[0]).toMatchObject({ tabId: 'tab-9', origin: TIDES });
    made.hidden.questions[0]?.answer('allow');
    await settle();
    expect(made.answers()).toEqual([[1, true]]);
    expect(made.normal.questions).toEqual([]);
  });

  it('refuses what main cannot find, whatever the host says of it', () => {
    const made = setup();
    made.normal.set(kept(TIDES, 'allow'));
    made.normal.set({
      sites: [
        { origin: TIDES, grants: { 'language-model': 'allow' } },
        { origin: HARBOUR, grants: { 'language-model': 'allow' } },
      ],
    });
    // No such tab.
    made.ask(1, 'create', caller(1, TIDES, 404));
    // A tab of a profile that is not attached.
    made.gate.detach('private');
    made.ask(2, 'create', caller(1, TIDES, 9));
    // The tab shows another site than the one the host names.
    made.ask(3, 'create', caller(1, HARBOUR));
    // The frame is of another site, or gone.
    made.pages.set(7, page('normal', 'tab-7', TIDES, HARBOUR));
    made.ask(4, 'create');
    made.pages.set(7, page('normal', 'tab-7', TIDES, null));
    made.ask(5, 'availability');
    expect(made.answers()).toEqual([
      [1, false],
      [2, false],
      [3, false],
      [4, false],
      [5, false],
    ]);
  });

  it('refuses a site no permission can be given to, and an origin written otherwise than they are kept', () => {
    const made = setup();
    const plain = 'http://tides.example';
    made.pages.set(7, page('normal', 'tab-7', plain));
    made.ask(1, 'availability', caller(1, plain));
    made.pages.set(7, page('normal', 'tab-7'));
    made.ask(2, 'availability', caller(1, `${TIDES}/`));
    made.ask(3, 'availability', caller(1, 'HTTPS://TIDES.EXAMPLE'));
    made.ask(4, 'availability', caller(1, 'null'));
    expect(made.answers()).toEqual([
      [1, false],
      [2, false],
      [3, false],
      [4, false],
    ]);
  });

  it('refuses while the feature is off, the model is not ready, or the host died for the site', () => {
    const made = setup();
    made.normal.set(kept(TIDES, 'allow'));
    made.flags.ready = false;
    made.ask(1, 'create');
    made.flags.ready = true;
    made.struck.add(TIDES);
    made.ask(2, 'create');
    made.struck.clear();
    made.flags.enabled = false;
    made.flags.readyAsked = 0;
    made.ask(3, 'availability');
    expect(made.answers()).toEqual([
      [1, false],
      [2, false],
      [3, false],
    ]);
    // Whether the model is ready is not looked into while the feature is off.
    expect(made.flags.readyAsked).toBe(0);
  });

  it('refuses when looking the page up fails', () => {
    const sent: FromMain[] = [];
    const gate = createAiGate<Profile>({
      enabled: () => true,
      ready: () => true,
      struck: () => false,
      pageOf: () => {
        throw new Error('the tab went away');
      },
      contentsOf: () => [],
      send: (message) => {
        sent.push(message);
        return true;
      },
    });
    gate.ask({ type: 'ask', id: 1, op: 'create', caller: caller() });
    expect(sent).toEqual([{ type: 'answer', id: 1, allowed: false }]);
  });

  it('looks again when the person has answered: a yes holds only for the page as it is then', async () => {
    const made = setup();
    made.pages.set(17, page('normal', 'tab-17'));
    made.pages.set(27, page('normal', 'tab-27'));
    made.ask(1, 'create');
    made.ask(2, 'create', caller(2, TIDES, 17));
    made.ask(3, 'create', caller(3, TIDES, 27));
    expect(made.normal.questions.map((question) => question.tabId)).toEqual([
      'tab-7',
      'tab-17',
      'tab-27',
    ]);
    // The feature is switched off while the first question is open.
    made.flags.enabled = false;
    made.normal.questions[0]?.answer('allow');
    await settle();
    made.flags.enabled = true;
    // The second tab has gone on to another site while its question is open.
    made.pages.set(17, page('normal', 'tab-17', HARBOUR));
    made.normal.questions[1]?.answer('allow');
    await settle();
    // The person blocks the site in its information while the third is open, and then says yes to it.
    made.normal.set(kept(TIDES, 'block'));
    made.normal.questions[2]?.answer('allow');
    await settle();
    expect(made.answers()).toEqual([
      [1, false],
      [2, false],
      [3, false],
    ]);
  });

  it('puts one question to the person for a site in a tab, whichever of its documents ask and however often', async () => {
    const made = setup();
    made.ask(1, 'create');
    made.ask(2, 'create', caller(2));
    made.ask(3, 'create', caller(3));
    made.ask(4, 'create');
    expect(made.normal.questions).toHaveLength(1);
    expect(made.answers()).toEqual([]);
    made.normal.questions[0]?.answer('allow');
    await settle();
    // One answer of the person's answers them all, in the order they came.
    expect(made.answers()).toEqual([
      [1, true],
      [2, true],
      [3, true],
      [4, true],
    ]);
    // And it is kept for each document that asked.
    made.ask(5, 'create', caller(2));
    made.ask(6, 'create', caller(3));
    expect(made.answers().slice(4)).toEqual([
      [5, true],
      [6, true],
    ]);
    expect(made.normal.questions).toHaveLength(1);
    // The next document asks anew.
    made.ask(7, 'create', caller(4));
    expect(made.normal.questions).toHaveLength(2);
  });

  it('gives every document that waits the person’s no, and keeps it for each', async () => {
    const made = setup();
    made.ask(1, 'create');
    made.ask(2, 'create', caller(2));
    made.normal.questions[0]?.answer('block');
    await settle();
    made.ask(3, 'availability');
    made.ask(4, 'availability', caller(2));
    expect(made.answers()).toEqual([
      [1, false],
      [2, false],
      [3, false],
      [4, false],
    ]);
    expect(made.normal.questions).toHaveLength(1);
  });

  it('asks for each tab, and for each profile, by itself', async () => {
    const made = setup();
    made.pages.set(17, page('normal', 'tab-17'));
    // A tab of the private profile that goes by the same name as one of the other profile's.
    made.pages.set(9, page('private', 'tab-7'));
    made.ask(1, 'create');
    made.ask(2, 'create', caller(2, TIDES, 17));
    made.ask(3, 'create', caller(3, TIDES, 9));
    expect(made.normal.questions).toHaveLength(2);
    expect(made.hidden.questions).toHaveLength(1);
    made.hidden.questions[0]?.answer('allow');
    await settle();
    expect(made.answers()).toEqual([[3, true]]);
    made.normal.questions[1]?.answer('block');
    await settle();
    made.normal.questions[0]?.answer('allow');
    await settle();
    expect(made.answers()).toEqual([
      [3, true],
      [2, false],
      [1, true],
    ]);
  });

  it('asks a site by itself when the tab shows another one than it did', async () => {
    const made = setup();
    made.ask(1, 'create');
    made.pages.set(7, page('normal', 'tab-7', HARBOUR));
    made.ask(2, 'create', caller(1, HARBOUR));
    expect(made.normal.questions.map((question) => question.origin)).toEqual([TIDES, HARBOUR]);
    made.normal.questions[1]?.answer('allow');
    await settle();
    expect(made.answers()).toEqual([[2, true]]);
  });

  it('lets a page that asks and takes back, over and over, take no place from anybody', async () => {
    const made = setup();
    made.pages.set(17, page('normal', 'tab-17', HARBOUR));
    for (let id = 1; id <= 3 * MAX_ASKS; id++) {
      made.ask(id, 'create');
      made.gate.cancel(id);
    }
    // One question is with the person, however often the page asked.
    expect(made.normal.questions).toHaveLength(1);
    expect(made.answers()).toEqual([]);
    // Another site is asked about as if nothing had been: its question is put, and its answer comes.
    made.ask(9000, 'create', caller(1, HARBOUR, 17));
    expect(made.normal.questions).toHaveLength(2);
    made.normal.questions[1]?.answer('allow');
    await settle();
    expect(made.answers()).toEqual([[9000, true]]);
    // And the page itself, should it wait this time, is answered once.
    made.ask(9001, 'create');
    made.normal.questions[0]?.answer('allow');
    await settle();
    expect(made.answers()).toEqual([
      [9000, true],
      [9001, true],
    ]);
  });

  it('sends no answer to a question the host took back, and still keeps what the person said', async () => {
    const made = setup();
    made.ask(1, 'create');
    made.gate.cancel(1);
    made.gate.cancel(99);
    made.normal.questions[0]?.answer('allow');
    await settle();
    expect(made.answers()).toEqual([]);
    made.ask(2, 'create');
    expect(made.answers()).toEqual([[2, true]]);
    expect(made.normal.questions).toHaveLength(1);
  });

  it('sends a new host no answer to a question of the one before it', async () => {
    const made = setup();
    made.pages.set(17, page('normal', 'tab-17'));
    made.ask(1, 'create');
    made.gate.reset();
    // The next host counts from one again.
    made.ask(1, 'create', caller(2, TIDES, 17));
    made.normal.questions[0]?.answer('allow');
    await settle();
    expect(made.answers()).toEqual([]);
    made.normal.questions[1]?.answer('block');
    await settle();
    expect(made.answers()).toEqual([[1, false]]);
    // What the person said to the first document still stands.
    made.ask(2, 'create');
    expect(made.answers().at(-1)).toEqual([2, true]);
  });

  it('lets a new host’s question wait in the one the person still has from the host before it', async () => {
    const made = setup();
    made.ask(1, 'create');
    made.ask(2, 'create', caller(2));
    made.gate.reset();
    made.ask(1, 'create', caller(3));
    expect(made.normal.questions).toHaveLength(1);
    made.normal.questions[0]?.answer('allow');
    await settle();
    // One answer, to the host that is there. The documents the old host asked for have theirs kept.
    expect(made.answers()).toEqual([[1, true]]);
    made.ask(2, 'create', caller(2));
    expect(made.answers().at(-1)).toEqual([2, true]);
    expect(made.normal.questions).toHaveLength(1);
  });

  it('takes the later question when the host uses an id for two', async () => {
    const made = setup();
    made.pages.set(17, page('normal', 'tab-17'));
    made.ask(1, 'create');
    made.ask(1, 'create', caller(2, TIDES, 17));
    expect(made.normal.questions).toHaveLength(2);
    made.normal.questions[0]?.answer('allow');
    await settle();
    expect(made.answers()).toEqual([]);
    made.normal.questions[1]?.answer('block');
    await settle();
    expect(made.answers()).toEqual([[1, false]]);
  });

  it('answers an id once when the later question under it is answered at once', async () => {
    const made = setup();
    made.ask(1, 'create');
    made.ask(2, 'create');
    // The same ids again, for what main answers without the person: whether the model is there, and a page
    // that is in no tab.
    made.ask(1, 'availability');
    made.ask(2, 'create', caller(2, TIDES, 99));
    expect(made.answers()).toEqual([
      [1, true],
      [2, false],
    ]);
    // The person's yes comes for a question in which nobody waits any more.
    made.normal.questions[0]?.answer('allow');
    await settle();
    expect(made.answers()).toEqual([
      [1, true],
      [2, false],
    ]);
  });

  it('ends a site’s conversations when its kept yes is taken back, blocked or forgotten', () => {
    const made = setup();
    made.normal.set(kept(TIDES, 'allow'));
    expect(made.sent).toEqual([]);
    made.normal.set(kept(TIDES, 'block'));
    made.normal.set(kept(TIDES, 'allow'));
    made.normal.set({ sites: [] });
    expect(made.sent).toEqual([
      { type: 'revoke', origin: TIDES, webContentsIds: [7, 8] },
      { type: 'revoke', origin: TIDES, webContentsIds: [7, 8] },
    ]);
  });

  it('ends them in the profile whose answer changed, and in no other', () => {
    const made = setup();
    made.hidden.set(kept(TIDES, 'block'));
    expect(made.sent).toEqual([{ type: 'revoke', origin: TIDES, webContentsIds: [9] }]);
  });

  it('says nothing to the host for another permission, or while the profile shows no page', () => {
    const made = setup();
    made.normal.set({ sites: [{ origin: TIDES, grants: { camera: 'block' } }] });
    made.contents.set('normal', []);
    made.normal.set(kept(TIDES, 'block'));
    expect(made.sent).toEqual([]);
  });

  it('names the tabs of a `revoke` in as many messages as they need', () => {
    const made = setup();
    made.contents.set(
      'normal',
      Array.from({ length: MAX_REVOKED + 3 }, (_, at) => at + 1),
    );
    made.normal.set(kept(TIDES, 'block'));
    expect(made.sent.map((message) => message.type)).toEqual(['revoke', 'revoke']);
    const [first, second] = made.sent;
    expect(first?.type === 'revoke' && first.webContentsIds).toHaveLength(MAX_REVOKED);
    expect(second?.type === 'revoke' && second.webContentsIds).toEqual([
      MAX_REVOKED + 1,
      MAX_REVOKED + 2,
      MAX_REVOKED + 3,
    ]);
  });

  it('forgets a yes given once when the kept answer is taken back: the site asks again', async () => {
    const made = setup();
    made.ask(1, 'create');
    made.normal.questions[0]?.answer('allow');
    await settle();
    // Kept as well, as when the person says so in the site's information, and then taken back there.
    made.normal.set(kept(TIDES, 'allow'));
    made.normal.set({ sites: [] });
    made.ask(2, 'create');
    expect(made.answers()).toEqual([[1, true]]);
    expect(made.normal.questions).toHaveLength(2);
  });

  it('refuses a profile’s pages once it is over, and forgets what was answered in it', async () => {
    const made = setup();
    made.ask(1, 'create', caller(1, TIDES, 9));
    made.hidden.questions[0]?.answer('allow');
    await settle();
    made.gate.detach('private');
    made.ask(2, 'create', caller(1, TIDES, 9));
    // Its answers no longer end anything.
    made.hidden.set(kept(TIDES, 'block'));
    expect(made.sent).toEqual([
      { type: 'answer', id: 1, allowed: true },
      { type: 'answer', id: 2, allowed: false },
    ]);
    // A private profile that starts later knows nothing of the one before it.
    made.gate.attach({ key: 'private', permissions: made.hidden });
    made.hidden.set({ sites: [] });
    made.ask(3, 'create', caller(1, TIDES, 9));
    expect(made.hidden.questions).toHaveLength(2);
  });

  it('keeps nothing of an answer that comes after its profile is over', async () => {
    const made = setup();
    made.ask(1, 'create', caller(1, TIDES, 9));
    made.gate.detach('private');
    made.hidden.questions[0]?.answer('allow');
    await settle();
    expect(made.answers()).toEqual([[1, false]]);
    made.gate.attach({ key: 'private', permissions: made.hidden });
    made.ask(2, 'create', caller(1, TIDES, 9));
    expect(made.hidden.questions).toHaveLength(2);
  });

  it('gives no place among the kept answers to one that comes after its profile is over, or to none at all', async () => {
    const made = setup();
    made.pages.set(17, page('normal', 'tab-17'));
    made.ask(1, 'create', caller(9000, TIDES, 9));
    made.ask(2, 'create', caller(9001, TIDES, 17));
    made.gate.cancel(1);
    made.gate.cancel(2);
    made.gate.detach('private');
    // As many answers as are kept, the first of them for the first document.
    for (let frame = 1; frame <= MAX_ONCE; frame++) {
      made.ask(100 + frame, 'create', caller(frame));
    }
    made.normal.questions[1]?.answer('allow');
    await settle();
    expect(made.answers()).toHaveLength(MAX_ONCE);
    // The answer for the profile that is over, and a question that went away: neither pushes one out.
    made.hidden.questions[0]?.answer('allow');
    made.normal.questions[0]?.answer(null);
    await settle();
    made.ask(5000, 'create', caller(1));
    expect(made.answers().at(-1)).toEqual([5000, true]);
    expect(made.normal.questions).toHaveLength(2);
  });

  it('listens to a profile once, however often it is attached', () => {
    const made = setup();
    made.gate.attach({ key: 'normal', permissions: made.normal });
    made.normal.set(kept(TIDES, 'block'));
    expect(made.sent).toEqual([{ type: 'revoke', origin: TIDES, webContentsIds: [7, 8] }]);
  });

  it('lets so many of the host’s questions wait, and answers it no for any more', async () => {
    const made = setup();
    made.pages.set(17, page('normal', 'tab-17', HARBOUR));
    for (let id = 1; id <= MAX_ASKS; id++) {
      made.ask(id, 'create', caller(id));
    }
    expect(made.normal.questions).toHaveLength(1);
    expect(made.answers()).toEqual([]);
    // One more does not wait, in the question that is open or in a new one. What needs no question is still
    // answered as ever.
    made.ask(5000, 'create', caller(5000));
    made.ask(5001, 'create', caller(1, HARBOUR, 17));
    made.ask(5002, 'availability', caller(5002));
    expect(made.normal.questions).toHaveLength(1);
    expect(made.answers()).toEqual([
      [5000, false],
      [5001, false],
      [5002, true],
    ]);
    // A question taken back makes room for one, and for one only.
    made.gate.cancel(1);
    made.ask(5003, 'create', caller(1, HARBOUR, 17));
    made.ask(5004, 'create', caller(5004));
    expect(made.normal.questions).toHaveLength(2);
    expect(made.answers().slice(3)).toEqual([[5004, false]]);
    // So does a host that is gone, for all of them.
    made.gate.reset();
    made.ask(1, 'create', caller(5005));
    expect(made.answers().slice(4)).toEqual([]);
    made.normal.questions[0]?.answer('allow');
    await settle();
    expect(made.answers().slice(4)).toEqual([[1, true]]);
  });

  it('puts so many questions to the person at a time, whoever still waits for them', async () => {
    const made = setup();
    for (let tab = 1; tab <= MAX_ASKS + 3; tab++) {
      made.pages.set(100 + tab, page('normal', `tab-${100 + tab}`));
    }
    for (let tab = 1; tab <= MAX_ASKS; tab++) {
      made.ask(tab, 'create', caller(tab, TIDES, 100 + tab));
      // Taken back at once, or asked by a host that is gone: the question is with the person all the same.
      if (tab % 2 === 0) {
        made.gate.cancel(tab);
      }
    }
    made.gate.reset();
    expect(made.normal.questions).toHaveLength(MAX_ASKS);
    // One more is not put to the person.
    made.ask(5000, 'create', caller(7000, TIDES, 100 + MAX_ASKS + 1));
    expect(made.normal.questions).toHaveLength(MAX_ASKS);
    expect(made.answers()).toEqual([[5000, false]]);
    // A page whose question is with the person already waits in it as ever.
    made.ask(5001, 'create', caller(7001, TIDES, 101));
    expect(made.answers()).toEqual([[5000, false]]);

    // A question that went away, or failed, makes room for one each, and for no more.
    made.normal.questions[1]?.answer(null);
    made.normal.questions[2]?.fail();
    await settle();
    made.ask(5002, 'create', caller(7000, TIDES, 100 + MAX_ASKS + 1));
    made.ask(5003, 'create', caller(7002, TIDES, 100 + MAX_ASKS + 2));
    made.ask(5004, 'create', caller(7003, TIDES, 100 + MAX_ASKS + 3));
    expect(made.normal.questions).toHaveLength(MAX_ASKS + 2);
    expect(made.answers()).toEqual([
      [5000, false],
      [5004, false],
    ]);
  });

  it('keeps the person’s answer for so many documents that asked and stopped waiting, and for all that wait', async () => {
    const made = setup();
    for (let frame = 1; frame <= MAX_ASKING_DOCUMENTS + 1; frame++) {
      made.ask(frame, 'create', caller(frame));
      made.gate.cancel(frame);
    }
    // Two more documents, which still wait.
    made.ask(5000, 'create', caller(5000));
    made.ask(5001, 'create', caller(5001));
    expect(made.normal.questions).toHaveLength(1);
    made.normal.questions[0]?.answer('allow');
    await settle();
    expect(made.answers()).toEqual([
      [5000, true],
      [5001, true],
    ]);
    // The last document that was counted has its answer, and so have the two that waited.
    made.ask(6000, 'create', caller(MAX_ASKING_DOCUMENTS));
    made.ask(6001, 'create', caller(5000));
    made.ask(6002, 'create', caller(5001));
    expect(made.answers().slice(2)).toEqual([
      [6000, true],
      [6001, true],
      [6002, true],
    ]);
    expect(made.normal.questions).toHaveLength(1);
    // The one past the number asks again.
    made.ask(6003, 'create', caller(MAX_ASKING_DOCUMENTS + 1));
    expect(made.normal.questions).toHaveLength(2);
  });

  it('keeps so many answers given once, and lets the oldest go first', async () => {
    const made = setup();
    for (let frame = 1; frame <= MAX_ONCE + 1; frame++) {
      made.ask(frame, 'create', caller(frame));
      // The person says yes to whatever question is open. The answers arrive a few documents at a time.
      made.normal.questions.at(-1)?.answer('allow');
      if (frame % 64 === 0) {
        await settle();
      }
    }
    await settle();
    const before = made.normal.questions.length;
    // The newest and the second are still known; the first has gone, and asks again.
    made.ask(5000, 'create', caller(MAX_ONCE + 1));
    made.ask(5001, 'create', caller(2));
    expect(made.normal.questions).toHaveLength(before);
    made.ask(5002, 'create', caller(1));
    expect(made.normal.questions).toHaveLength(before + 1);
  });
});

describe('the gate’s word on a check', () => {
  /** A tab of the site in the normal profile. */
  const tab = (over: Partial<CheckTab<Profile>> = {}): CheckTab<Profile> => ({
    profile: 'normal',
    tabId: 'tab-7',
    url: `${TIDES}/za/hout-bay`,
    private: false,
    ...over,
  });

  it('names the tab’s site, and asks nobody', () => {
    const made = setup();
    expect(made.gate.mayCheck(tab())).toBe(TIDES);
    expect(made.normal.questions).toEqual([]);
    expect(made.sent).toEqual([]);
  });

  it('refuses a page in no tab, and a tab of a profile that is not attached', () => {
    const made = setup();
    expect(made.gate.mayCheck(undefined)).toBeNull();
    made.gate.detach('normal');
    expect(made.gate.mayCheck(tab())).toBeNull();
  });

  it('refuses with the check or the feature off, a model that does not check, or one not ready', () => {
    for (const flag of ['checking', 'enabled', 'checkModel', 'ready'] as const) {
      const made = setup();
      made.flags[flag] = false;
      expect(made.gate.mayCheck(tab()), flag).toBeNull();
    }
  });

  it('refuses with no word on the check’s switch, or none on the model', () => {
    const base = {
      enabled: () => true,
      ready: () => true,
      struck: () => false,
      pageOf: () => undefined,
      contentsOf: () => [],
      send: () => true,
    };
    for (const said of [{}, { checkModel: () => true }, { checking: () => true }]) {
      const made = createAiGate<Profile>({ ...base, ...said });
      made.attach({ key: 'normal', permissions: fakePermissions() });
      expect(made.mayCheck(tab()), Object.keys(said).join()).toBeNull();
    }
    // With both, it checks.
    const both = createAiGate<Profile>({ ...base, checking: () => true, checkModel: () => true });
    both.attach({ key: 'normal', permissions: fakePermissions() });
    expect(both.mayCheck(tab())).toBe(TIDES);
  });

  it('asks neither whether the model is ready nor whether it checks while the feature is off', () => {
    let modelAsked = 0;
    let readyAsked = 0;
    const made = createAiGate<Profile>({
      enabled: () => false,
      ready: () => {
        readyAsked += 1;
        return true;
      },
      struck: () => false,
      pageOf: () => undefined,
      contentsOf: () => [],
      send: () => true,
      checking: () => true,
      checkModel: () => {
        modelAsked += 1;
        return true;
      },
    });
    made.attach({ key: 'normal', permissions: fakePermissions() });
    expect(made.mayCheck(tab())).toBeNull();
    expect([readyAsked, modelAsked]).toEqual([0, 0]);
  });

  it('refuses a private window, a site the host died for, a file and a site no permission fits', () => {
    const made = setup();
    expect(made.gate.mayCheck(tab({ private: true }))).toBeNull();
    made.struck.add(TIDES);
    expect(made.gate.mayCheck(tab())).toBeNull();
    expect(made.gate.mayCheck(tab({ url: 'file:///Users/someone/tides.html' }))).toBeNull();
    expect(made.gate.mayCheck(tab({ url: 'http://tides.example/' }))).toBeNull();
    expect(made.gate.mayCheck(tab({ url: 'oriel://newtab/' }))).toBeNull();
    expect(made.gate.mayCheck(tab({ url: HARBOUR }))).toBe(HARBOUR);
  });

  it('refuses a site the person blocked and kept that way, in that profile alone', () => {
    const made = setup();
    made.normal.set(kept(TIDES, 'block'));
    expect(made.gate.mayCheck(tab())).toBeNull();
    made.hidden.set(kept(TIDES, 'allow'));
    expect(made.gate.mayCheck(tab({ profile: 'private', private: false }))).toBe(TIDES);
  });

  it('refuses a site kept blocked in a tab under an extension’s control too', () => {
    const made = setup();
    made.normal.set(kept(TIDES, 'block'));
    made.controlled.add('tab-7');
    expect(made.gate.mayCheck(tab())).toBeNull();
    made.normal.set(kept(TIDES, 'allow'));
    expect(made.gate.mayCheck(tab())).toBe(TIDES);
  });

  it('refuses a site the person blocked once in this run, in that profile alone', async () => {
    const made = setup();
    made.ask(1, 'create');
    made.normal.questions[0]?.answer('block');
    await settle();
    expect(made.gate.blockedOnce('normal', TIDES)).toBe(true);
    expect(made.gate.blockedOnce('private', TIDES)).toBe(false);
    expect(made.gate.blockedOnce('normal', HARBOUR)).toBe(false);
    expect(made.gate.mayCheck(tab())).toBeNull();
    expect(made.gate.mayCheck(tab({ profile: 'private' }))).toBe(TIDES);
  });

  it('holds a block given once however many answers come after it', async () => {
    const made = setup();
    made.ask(1, 'create');
    made.normal.questions[0]?.answer('block');
    await settle();
    // Answers given once for as many other documents as are kept: the block's own entry has gone from those.
    made.pages.set(7, page('normal', 'tab-7', HARBOUR));
    for (let frame = 2; frame <= MAX_ONCE + 2; frame++) {
      made.ask(frame, 'create', caller(frame, HARBOUR));
      made.normal.questions.at(-1)?.answer('allow');
      if (frame % 64 === 0) {
        await settle();
      }
    }
    await settle();
    expect(made.gate.blockedOnce('normal', TIDES)).toBe(true);
    expect(made.gate.mayCheck(tab())).toBeNull();
  });

  it('lets a later answer given once for the site take its block back', async () => {
    const made = setup();
    made.ask(1, 'create');
    made.normal.questions[0]?.answer('block');
    await settle();
    made.ask(2, 'create', caller(2));
    made.normal.questions[1]?.answer('allow');
    await settle();
    expect(made.gate.mayCheck(tab())).toBe(TIDES);
  });

  it('forgets a block given once with the kept answer that changes, and with the profile', async () => {
    const changed = setup();
    changed.ask(1, 'create');
    changed.normal.questions[0]?.answer('block');
    await settle();
    changed.normal.set(kept(TIDES, 'block'));
    changed.normal.set({ sites: [] });
    expect(changed.gate.mayCheck(tab())).toBe(TIDES);

    const gone = setup();
    gone.ask(1, 'create');
    gone.normal.questions[0]?.answer('block');
    await settle();
    gone.gate.detach('normal');
    gone.gate.attach({ key: 'normal', permissions: gone.normal });
    expect(gone.gate.mayCheck(tab())).toBe(TIDES);
  });

  it('refuses every check of a profile that blocked more sites once than it keeps, and no other', async () => {
    const made = setup();
    const site = (n: number): string => `https://s${n}.example`;
    for (let n = 0; n <= MAX_ONCE_BLOCKS; n++) {
      made.pages.set(7, page('normal', 'tab-7', site(n)));
      made.ask(n + 1, 'create', caller(n + 1, site(n)));
      made.normal.questions.at(-1)?.answer('block');
      if (n % 64 === 0) {
        await settle();
      }
    }
    await settle();
    expect(made.gate.mayCheck(tab({ url: HARBOUR }))).toBeNull();
    expect(made.gate.mayCheck(tab({ profile: 'private', url: HARBOUR }))).toBe(HARBOUR);
  });

  it('counts no yes given once as a block', async () => {
    const made = setup();
    made.ask(1, 'create');
    made.normal.questions[0]?.answer('allow');
    await settle();
    expect(made.gate.blockedOnce('normal', TIDES)).toBe(false);
    expect(made.gate.mayCheck(tab())).toBe(TIDES);
  });

  it('says when the person blocks a site, kept or once', async () => {
    const made = setup();
    made.normal.set(kept(TIDES, 'allow'));
    made.normal.set({ sites: [] });
    expect(made.blocks).toEqual([]);
    made.normal.set(kept(TIDES, 'block'));
    expect(made.blocks).toEqual([['normal', TIDES]]);
    made.pages.set(7, page('normal', 'tab-7', HARBOUR));
    made.ask(1, 'create', caller(1, HARBOUR));
    made.normal.questions[0]?.answer('block');
    await settle();
    expect(made.blocks).toEqual([
      ['normal', TIDES],
      ['normal', HARBOUR],
    ]);
  });

  it('refuses when looking the tab’s site up fails', () => {
    const broken = createAiGate<Profile>({
      enabled: () => true,
      ready: () => true,
      struck: () => {
        throw new Error('gone');
      },
      pageOf: () => undefined,
      contentsOf: () => [],
      send: () => true,
      checking: () => true,
      checkModel: () => true,
    });
    broken.attach({ key: 'normal', permissions: fakePermissions() });
    expect(broken.mayCheck(tab())).toBeNull();
  });
});
