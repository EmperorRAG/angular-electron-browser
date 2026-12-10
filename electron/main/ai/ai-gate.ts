/**
 * Answers the AI host's questions: may this page be told that the model is there, and may it start a
 * conversation.
 *
 * The host is not believed about the page. The tab and the frame are looked up again in what main knows itself
 * (`pageOf`), and `planAi` decides from what was found. When the person has to decide, the question is theirs
 * (`permissions.request`). What they answer without asking to keep it holds for that document, so that a page
 * asks once and not before every conversation. A private profile keeps no answer at all, so there the answer
 * given once is all there is.
 *
 * A site in a tab has one question with the person at a time. However often its pages ask while it is open,
 * and whether or not they take the asking back, they wait for that one answer: a page cannot heap up
 * questions, here or with the person.
 *
 * When an answer the person had kept changes, the conversations it allowed are ended (`revoke`).
 *
 * It also says whether a sentence of a tab's translated page may go to the model to be checked (`mayCheck`),
 * which is work of Oriel's own that no page asks for: the tab and its window are looked up by main
 * (`host-parts.ts`), and `planCheck` decides. No question is put to anybody for it. A site the person blocked
 * for the model, whether they kept the answer or gave it once, is refused, and whoever gives the checks is told
 * when a site is blocked (`blocked`), so that the checks that wait for it can be taken back.
 *
 * Pure: the pages, the profiles and the line to the host are handed in. `K` is whatever tells one profile from
 * another (its session), which nothing in here looks into.
 */
import type { OriPermissionKind, PermissionSetting, SitePermissionsState } from '@oriel/contract';
import {
  MAX_ASKS,
  MAX_REVOKED,
  type Caller,
  type FromHost,
  type FromMain,
} from '../../ai-host/protocol';
import { permissionOrigin } from '../permissions/origin';
import { settingOf } from '../permissions/site-permissions';
import { AI_PERMISSION, planAi, planCheck, revokedSites } from './ai-policy';

/** How many answers that were given once are kept. The oldest goes first: its page is asked again. */
export const MAX_ONCE = 1024;
/**
 * How many documents one question to the person knows to have asked it, beside those that still wait for the
 * answer. The answer is kept for each of them. A page can make documents without end (frames), and each may
 * ask and stop waiting; the ones past this number ask again.
 */
export const MAX_ASKING_DOCUMENTS = 64;
/**
 * How many sites a profile keeps as blocked once in this run, for the checks. A profile that would block more
 * has every check refused from then on, until it is over: a block is never let go to make room.
 */
export const MAX_ONCE_BLOCKS = 1024;

export type HostAsk = Extract<FromHost, { readonly type: 'ask' }>;

/** The page a call comes from, as main itself finds it. */
export interface CallingPage<K> {
  /** The profile the page is shown in. */
  readonly profile: K;
  readonly tabId: string;
  /** The address the tab shows. */
  readonly tabUrl: string;
  /**
   * The origin of the calling frame as Chromium itself holds it. Not a string: no such frame is in the tab (any
   * more).
   */
  readonly frameOrigin: unknown;
}

/** The tab a check of a sentence is for, as main itself finds it from the page's web contents. */
export interface CheckTab<K> {
  /** The profile the tab's page is shown in. */
  readonly profile: K;
  readonly tabId: string;
  /** The address the tab shows. */
  readonly url: string;
  /** The tab is in a private window. */
  readonly private: boolean;
}

/** A profile's site permissions, as far as the gate uses them. */
export interface GatePermissions {
  get(): SitePermissionsState;
  subscribe(listener: (state: SitePermissionsState) => void): () => void;
  /**
   * Asks the person whether the site may. The answer is kept when they ask for that. `null`: the question went
   * away unanswered, and nothing was kept.
   */
  request(
    tabId: string,
    origin: string,
    permission: OriPermissionKind,
  ): Promise<PermissionSetting | null>;
}

export interface GateProfile<K> {
  readonly key: K;
  readonly permissions: GatePermissions;
}

export interface GateDeps<K> {
  /** The person has switched the feature on. */
  readonly enabled: () => boolean;
  /** The model's file is checked, the engine runs and the host knows which model to answer with. */
  readonly ready: () => boolean;
  /** The host died too often while it worked for this site. */
  readonly struck: (origin: string) => boolean;
  /** The page behind a call, or `undefined` when it is not a page of one of Oriel's tabs. */
  readonly pageOf: (caller: Caller) => CallingPage<K> | undefined;
  /** The ids of the web contents that show pages of a profile. */
  readonly contentsOf: (profile: K) => readonly number[];
  /** Sends the host a message. `false` when no host listens. */
  readonly send: (message: FromMain) => boolean;
  /** The person has switched the check of translations on. Left out: it is off. */
  readonly checking?: () => boolean;
  /** The model in use is one that checks (`isCheckModel`). Left out: it is not. */
  readonly checkModel?: () => boolean;
  /**
   * The person has blocked a site for the model in a profile, whether they kept the answer or gave it once.
   * Whatever waits to be checked for the site is to be taken back.
   */
  readonly blocked?: (profile: K, origin: string) => void;
  /**
   * An extension holds the tab, or controls the window that shows it (`Automation.controlled`). There a kept allow
   * for the model is not used: the person is asked, as if nothing were kept. A kept block still refuses. Left out:
   * no tab is controlled.
   */
  readonly controlled?: (tabId: string) => boolean;
}

export interface AiGate<K> {
  /** A question of the host's. It is answered once, unless it is taken back or the host goes first. */
  ask(message: HostAsk): void;
  /** The host takes a question back: its page went away, or stopped waiting. */
  cancel(id: number): void;
  /** The pages of this profile may ask from now on, each by what the profile's person allows its site. */
  attach(profile: GateProfile<K>): void;
  /** The profile is over: its pages are refused, and what was answered once in it is forgotten. */
  detach(key: K): void;
  /** The host is gone: what it asked is nobody's question any more. */
  reset(): void;
  /**
   * The site that a check of a sentence of this tab names to the host, or `null` when no check may run for it
   * now (`planCheck`). `undefined`: the page is in none of Oriel's tabs.
   */
  mayCheck(tab: CheckTab<K> | undefined): string | null;
  /** Whether the person blocked the site for the model in this profile without asking to keep the answer. */
  blockedOnce(profile: K, origin: string): boolean;
}

/** An answer the person gave without asking to keep it. */
interface Once<K> {
  readonly profile: K;
  readonly origin: string;
  readonly setting: PermissionSetting;
}

/**
 * The sites the person blocked in a profile without asking to keep the answer. A check asks nobody, so such a
 * block must hold for as long as the answer does, which the documents' answers given once (that make room for
 * newer ones) do not.
 */
interface OnceBlocks {
  readonly origins: Set<string>;
  /** A block could not be kept for want of room: every check of the profile is refused. */
  full: boolean;
}

/** A question that only the person can answer. */
interface Question<K> {
  readonly origin: string;
  readonly tabId: string;
  readonly profile: GateProfile<K>;
  /** What the answer is kept under: the document that asks. */
  readonly document: string;
}

/** One of the host's questions that waits for the person. */
interface Waiting {
  readonly message: HostAsk;
  readonly document: string;
}

/** A question that is with the person: one for a site in a tab, whichever of its documents ask, and however often. */
interface Open {
  /** The documents that have asked it, `MAX_ASKING_DOCUMENTS` at most. */
  readonly documents: Set<string>;
  /** The host's questions that wait for the answer, by the host's id for them. */
  readonly asks: Map<number, Waiting>;
}

export function createAiGate<K>(deps: GateDeps<K>): AiGate<K> {
  const profiles = new Map<K, { readonly profile: GateProfile<K>; readonly stop: () => void }>();
  /** The answers given once, by document, oldest first. */
  const once = new Map<string, Once<K>>();
  /** The sites blocked once, by profile. */
  const onceBlocks = new Map<K, OnceBlocks>();
  /** The questions that are with the person: for each profile, by tab and site. */
  const open = new Map<GateProfile<K>, Map<string, Open>>();
  /** The question each of the host's waiting questions waits in, by the host's id for it. */
  const waiting = new Map<number, Open>();
  /**
   * How many questions are with the person and have no answer yet, whoever still waits for it: one that the
   * host took back, or that a host asked which is gone, is with the person all the same.
   */
  let unanswered = 0;

  /** The site's kept answer for the model, but a kept allow in a tab under an extension's control (A.7). */
  function kept(
    permissions: GatePermissions,
    origin: string,
    tabId: string,
  ): PermissionSetting | undefined {
    const setting = settingOf(permissions.get(), origin, AI_PERMISSION);
    return setting === 'allow' && deps.controlled?.(tabId) === true ? undefined : setting;
  }

  function keep(document: string, answer: Once<K>): void {
    // Set anew, so that the answer given last is the last to go.
    once.delete(document);
    once.set(document, answer);
    for (const oldest of once.keys()) {
      if (once.size <= MAX_ONCE) {
        break;
      }
      once.delete(oldest);
    }
  }

  function forget(matches: (answer: Once<K>) => boolean): void {
    for (const [document, answer] of once) {
      if (matches(answer)) {
        once.delete(document);
      }
    }
  }

  /**
   * What to answer a call now, from what main itself knows of its page: yes, no, or the question the person
   * has to answer first.
   */
  function judge({ op, caller }: HostAsk): boolean | Question<K> {
    const page = deps.pageOf(caller);
    const profile = page && profiles.get(page.profile)?.profile;
    // An origin is told apart by its text from here on (an answer given once, a `revoke`, the site the host died
    // for), so one that Chromium writes otherwise than the permissions do is refused, not guessed at.
    const origin = permissionOrigin(caller.origin);
    if (!page || !profile || origin === null || origin !== caller.origin) {
      return false;
    }
    const document = `${caller.renderProcessId}:${caller.frameToken}:${origin}`;
    const enabled = deps.enabled();
    const plan = planAi({
      op,
      enabled,
      ready: enabled && deps.ready(),
      callerOrigin: origin,
      frameOrigin: page.frameOrigin,
      tabUrl: page.tabUrl,
      remembered: kept(profile.permissions, origin, page.tabId),
      answered: once.get(document)?.setting,
      struck: deps.struck(origin),
    });
    return plan.action === 'ask'
      ? { origin: plan.origin, tabId: page.tabId, profile, document }
      : plan.action === 'allow';
  }

  /** `judge`, with whatever goes wrong while looking the page up taken as a no. */
  function judged(message: HostAsk): boolean | Question<K> {
    try {
      return judge(message);
    } catch {
      return false;
    }
  }

  function blockedOnce(profile: K, origin: string): boolean {
    const blocks = onceBlocks.get(profile);
    return blocks !== undefined && (blocks.full || blocks.origins.has(origin));
  }

  /** The person's latest answer given once for a site: a block is kept, and any other takes one back. */
  function answeredOnce(profile: K, origin: string, setting: PermissionSetting): void {
    const blocks = onceBlocks.get(profile) ?? { origins: new Set<string>(), full: false };
    onceBlocks.set(profile, blocks);
    if (setting !== 'block') {
      blocks.origins.delete(origin);
    } else if (blocks.origins.has(origin) || blocks.origins.size < MAX_ONCE_BLOCKS) {
      blocks.origins.add(origin);
    } else {
      blocks.full = true;
    }
  }

  /** `planCheck` over what main knows of the tab and its site. */
  function mayCheck(tab: CheckTab<K> | undefined): string | null {
    const profile = tab && profiles.get(tab.profile)?.profile;
    // A profile that is not attached has no pages that may reach the model.
    if (!tab || !profile) {
      return null;
    }
    const origin = permissionOrigin(tab.url);
    const enabled = deps.enabled();
    return planCheck({
      checking: deps.checking?.() ?? false,
      enabled,
      checkModel: enabled && (deps.checkModel?.() ?? false),
      ready: enabled && deps.ready(),
      tabUrl: tab.url,
      private: tab.private,
      struck: origin !== null && deps.struck(origin),
      remembered: origin === null ? undefined : kept(profile.permissions, origin, tab.tabId),
      blockedOnce: origin !== null && blockedOnce(tab.profile, origin),
    });
  }

  /** Tells whoever gives the checks that a site was blocked, whatever goes wrong there. */
  function block(profile: K, origin: string): void {
    try {
      deps.blocked?.(profile, origin);
    } catch {
      // Whoever listens has gone with the browser.
    }
  }

  function detach(key: K): void {
    profiles.get(key)?.stop();
    profiles.delete(key);
    forget((answer) => answer.profile === key);
    onceBlocks.delete(key);
  }

  /** The host's question waits no longer. The question to the person it waited in stays with the person. */
  function cancel(id: number): void {
    waiting.get(id)?.asks.delete(id);
    waiting.delete(id);
  }

  /** Puts a question to the person, and answers whoever waits in it once the person has. */
  function put({ origin, tabId, profile }: Question<K>, key: string): Open {
    const question: Open = { documents: new Set(), asks: new Map() };
    const ofProfile = open.get(profile) ?? new Map<string, Open>();
    open.set(profile, ofProfile);
    ofProfile.set(key, question);
    unanswered += 1;
    const answered = (setting: PermissionSetting | null): void => {
      unanswered -= 1;
      ofProfile.delete(key);
      if (ofProfile.size === 0) {
        open.delete(profile);
      }
      // The person's word stands for every document that asked, whether or not it still waits for it.
      if (setting !== null && profiles.get(profile.key)?.profile === profile) {
        const answer: Once<K> = { profile: profile.key, origin, setting };
        for (const document of question.documents) {
          keep(document, answer);
        }
        for (const { document } of question.asks.values()) {
          keep(document, answer);
        }
        answeredOnce(profile.key, origin, setting);
      }
      if (setting === 'block') {
        block(profile.key, origin);
      }
      for (const [id, { message }] of question.asks) {
        waiting.delete(id);
        // The person took their time. The page, the model and the feature are looked at again: only a yes that
        // still holds for the page as it is now is a yes.
        const allowed = setting === 'allow' && judged(message) === true;
        deps.send({ type: 'answer', id, allowed });
      }
    };
    // A question that cannot be put, or fails, is one that went away unanswered.
    let request: Promise<PermissionSetting | null>;
    try {
      request = profile.permissions.request(tabId, origin, AI_PERMISSION);
    } catch {
      request = Promise.resolve(null);
    }
    void request.then(answered, () => answered(null));
    return question;
  }

  return {
    ask(message) {
      // An id the host has used for a question that still waits: the later question is the one it means, and
      // the only one of the two that is answered.
      cancel(message.id);
      const verdict = judged(message);
      if (typeof verdict === 'boolean') {
        deps.send({ type: 'answer', id: message.id, allowed: verdict });
        return;
      }
      const key = JSON.stringify([verdict.tabId, verdict.origin]);
      const asked = open.get(verdict.profile)?.get(key);
      // The host itself lets no more than `MAX_ASKS` of its questions wait and tells a page no beyond that,
      // and a site in a tab has one question with the person. So a host that brings either count here to its
      // limit is not the host Oriel started any more: it is told no, and nothing more of it is kept here or
      // put to the person.
      if (waiting.size >= MAX_ASKS || (!asked && unanswered >= MAX_ASKS)) {
        deps.send({ type: 'answer', id: message.id, allowed: false });
        return;
      }
      const question = asked ?? put(verdict, key);
      question.asks.set(message.id, { message, document: verdict.document });
      waiting.set(message.id, question);
      if (question.documents.size < MAX_ASKING_DOCUMENTS) {
        question.documents.add(verdict.document);
      }
    },

    cancel,

    attach(profile) {
      detach(profile.key);
      let before = profile.permissions.get();
      const stop = profile.permissions.subscribe((next) => {
        const origins = revokedSites(before, next);
        before = next;
        if (origins.length === 0) {
          return;
        }
        // A yes that was given once is over with the kept answer: the site asks again.
        forget((answer) => answer.profile === profile.key && origins.includes(answer.origin));
        for (const origin of origins) {
          onceBlocks.get(profile.key)?.origins.delete(origin);
        }
        for (const origin of origins) {
          if (settingOf(next, origin, AI_PERMISSION) === 'block') {
            block(profile.key, origin);
          }
        }
        const ids = deps.contentsOf(profile.key);
        for (const origin of origins) {
          for (let at = 0; at < ids.length; at += MAX_REVOKED) {
            deps.send({ type: 'revoke', origin, webContentsIds: ids.slice(at, at + MAX_REVOKED) });
          }
        }
      });
      profiles.set(profile.key, { profile, stop });
    },

    detach,

    mayCheck(tab) {
      try {
        return mayCheck(tab);
      } catch {
        // Whatever goes wrong while the tab's site is looked up is a no.
        return null;
      }
    },

    blockedOnce,

    reset() {
      // The ids of one host's questions mean nothing to the next. The questions that are with the person stay
      // there, and whatever a page of the next host asks of the same site in the same tab waits in them.
      for (const [id, question] of waiting) {
        question.asks.delete(id);
      }
      waiting.clear();
    },
  };
}
