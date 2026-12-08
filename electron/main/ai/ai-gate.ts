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
 * When an answer the person had kept changes, the conversations it allowed are ended (`revoke`).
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
import { AI_PERMISSION, planAi, revokedSites } from './ai-policy';

/** How many answers that were given once are kept. The oldest goes first: its page is asked again. */
export const MAX_ONCE = 1024;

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
}

/** An answer the person gave without asking to keep it. */
interface Once<K> {
  readonly profile: K;
  readonly origin: string;
  readonly setting: PermissionSetting;
}

/** A question that only the person can answer. */
interface Question<K> {
  readonly origin: string;
  readonly tabId: string;
  readonly profile: GateProfile<K>;
  /** What the answer is kept under: the document that asks. */
  readonly document: string;
}

export function createAiGate<K>(deps: GateDeps<K>): AiGate<K> {
  const profiles = new Map<K, { readonly profile: GateProfile<K>; readonly stop: () => void }>();
  /** The answers given once, by document, oldest first. */
  const once = new Map<string, Once<K>>();
  /** The host's questions that wait for the person, by the host's id for them. */
  const waiting = new Set<number>();
  /**
   * How many questions are with the person and have no answer yet, whoever still waits for it: one that the
   * host took back, or that a host asked which is gone, is with the person all the same.
   */
  let unanswered = 0;
  /** Counts the hosts there have been: the ids of one host's questions mean nothing to the next. */
  let host = 0;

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
      remembered: settingOf(profile.permissions.get(), origin, AI_PERMISSION),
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

  function detach(key: K): void {
    profiles.get(key)?.stop();
    profiles.delete(key);
    forget((answer) => answer.profile === key);
  }

  return {
    ask(message) {
      const asked = host;
      const verdict = judged(message);
      if (typeof verdict === 'boolean') {
        deps.send({ type: 'answer', id: message.id, allowed: verdict });
        return;
      }
      const { origin, tabId, profile, document } = verdict;
      // The host lets no more than this wait. One that does is not the host Oriel started any more, and what
      // it asks is not put to the person: every question that is takes memory here for as long as the person
      // likes, and taking it back gives none of that memory back.
      if (unanswered >= MAX_ASKS) {
        deps.send({ type: 'answer', id: message.id, allowed: false });
        return;
      }
      unanswered += 1;
      waiting.add(message.id);
      const answered = (setting: PermissionSetting | null): void => {
        unanswered -= 1;
        // The person's word stands for this document, whether or not anybody still waits for it.
        if (setting !== null && profiles.get(profile.key)?.profile === profile) {
          keep(document, { profile: profile.key, origin, setting });
        }
        // Taken back by the page, or asked by a host that is gone: nobody waits for this answer.
        if (asked !== host || !waiting.delete(message.id)) {
          return;
        }
        // The person took their time. The page, the model and the feature are looked at again: only a yes that
        // still holds for the page as it is now is a yes.
        const allowed = setting === 'allow' && judged(message) === true;
        deps.send({ type: 'answer', id: message.id, allowed });
      };
      // A question that cannot be put, or fails, is one that went away unanswered.
      let request: Promise<PermissionSetting | null>;
      try {
        request = profile.permissions.request(tabId, origin, AI_PERMISSION);
      } catch {
        request = Promise.resolve(null);
      }
      void request.then(answered, () => answered(null));
    },

    cancel(id) {
      waiting.delete(id);
    },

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

    reset() {
      host += 1;
      waiting.clear();
    },
  };
}
