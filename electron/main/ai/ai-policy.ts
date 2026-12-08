/**
 * Who may use the language model, and when the process that runs it is started again. Pure: these functions
 * take what the main process knows as plain data and say what follows.
 *
 * The host asks main before a page is told that the model is there and before a conversation starts. What the
 * host says about the page is not believed: main looks the tab and the frame up itself, and the facts below are
 * what it found. Everything in doubt is refused.
 */
import type { OriPermissionKind, PermissionSetting, SitePermissionsState } from '@oriel/contract';
import type { AskOp } from '../../ai-host/protocol';
import { permissionOrigin } from '../permissions/origin';
import { FILE_ORIGIN, isTrustworthyOrigin } from '../permissions/policy';

/** The permission a site holds to use the model. */
export const AI_PERMISSION = 'language-model' satisfies OriPermissionKind;

export interface AiFacts {
  readonly op: AskOp;
  /** The person has switched the feature on. */
  readonly enabled: boolean;
  /** The model's file is checked and the engine runs. */
  readonly ready: boolean;
  /** The origin the host says is calling. */
  readonly callerOrigin: string;
  /**
   * The origin of the calling frame as Chromium itself holds it. Not a string: no such frame is in the tab (any
   * more).
   */
  readonly frameOrigin: unknown;
  /** The address the tab of the calling page shows. `undefined`: the page is not one of Oriel's tabs. */
  readonly tabUrl: string | undefined;
  /** The answer the person asked to keep for this site, if there is one. */
  readonly remembered: PermissionSetting | undefined;
  /** The answer the person gave this very document, without asking to keep it. */
  readonly answered: PermissionSetting | undefined;
  /** The host died too often while it worked for this site. */
  readonly struck: boolean;
}

export type AiPlan =
  | { readonly action: 'allow' }
  | { readonly action: 'refuse' }
  /** The person decides, for this origin. */
  | { readonly action: 'ask'; readonly origin: string };

const ALLOW = { action: 'allow' } as const;
const REFUSE = { action: 'refuse' } as const;

/**
 * The site a call comes from, or `null` when the call is refused whoever the person may have allowed: the
 * feature is off or the model not ready, the page is not a tab, its site is not one a permission can be given
 * to, or the frame that calls is not of the tab's own site (a frame of another site, or a document without an
 * origin of its own).
 *
 * A file on this computer is refused too. All of them are one site to a permission, so a yes the person asked
 * to keep for one would be a yes for every file that is ever opened, a downloaded one included.
 */
function siteOf(facts: AiFacts): string | null {
  if (!facts.enabled || !facts.ready || facts.struck || facts.tabUrl === undefined) {
    return null;
  }
  const origin = permissionOrigin(facts.callerOrigin);
  if (
    origin === null ||
    origin === FILE_ORIGIN ||
    !isTrustworthyOrigin(origin) ||
    permissionOrigin(facts.tabUrl) !== origin ||
    typeof facts.frameOrigin !== 'string' ||
    permissionOrigin(facts.frameOrigin) !== origin
  ) {
    return null;
  }
  return origin;
}

/**
 * What to answer the host.
 *
 * `availability` never asks the person: a site that has no answer yet is told that the model is there, as a
 * site is told that a camera is there, and the question comes when it starts a conversation. A site the person
 * blocked is told that there is no model.
 */
export function planAi(facts: AiFacts): AiPlan {
  const origin = siteOf(facts);
  if (origin === null) {
    return REFUSE;
  }
  // An answer that was kept goes before one that was given once: it is the later word when the two differ.
  const setting = facts.remembered ?? facts.answered;
  if (setting === 'block') {
    return REFUSE;
  }
  if (setting === 'allow' || facts.op === 'availability') {
    return ALLOW;
  }
  return { action: 'ask', origin };
}

const kept = (state: SitePermissionsState, origin: string): PermissionSetting | undefined =>
  state.sites.find((site) => site.origin === origin)?.grants[AI_PERMISSION];

/**
 * The sites whose conversations are over because the answer the person had kept changed: every site whose
 * answer is another than before and is not a yes now. A yes taken back ends them, and so does a no that is
 * new, since a page may hold conversations on a yes that was given once.
 */
export function revokedSites(
  before: SitePermissionsState,
  after: SitePermissionsState,
): readonly string[] {
  const origins = new Set([...before.sites, ...after.sites].map((site) => site.origin));
  return [...origins].filter((origin) => {
    const now = kept(after, origin);
    return now !== 'allow' && now !== kept(before, origin);
  });
}

/** How many times the host may die for one site before the site is refused for the rest of the run. */
export const MAX_STRIKES = 2;
/** The window the host's deaths are counted in. */
export const RESTART_WINDOW_MS = 10 * 60_000;
/** How long to wait before the host is started again, by how often it has died in the window. */
export const RESTART_DELAYS_MS: readonly number[] = [1_000, 5_000, 30_000];

/**
 * What to do when the host has died. `deaths`: when it died, this time included, oldest first.
 * A number: start it again after so many milliseconds. `null`: it died too often; leave it until the person
 * asks.
 */
export function restartDelay(deaths: readonly number[], now: number): number | null {
  const recent = deaths.filter((at) => now - at < RESTART_WINDOW_MS).length;
  if (recent > RESTART_DELAYS_MS.length) {
    return null;
  }
  return RESTART_DELAYS_MS[Math.max(recent, 1) - 1] ?? null;
}
