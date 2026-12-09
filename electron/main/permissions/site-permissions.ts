/**
 * The answers a person asked the browser to keep: which site may use what. Pure: these functions take a state
 * and return the next one. The store that holds the state, and the file it is saved in, are in `permissions.ts`.
 */
import {
  MAX_ORIGIN_LENGTH,
  type OriPermissionKind,
  PERMISSION_KINDS,
  type PermissionSetting,
  type SitePermissions,
  type SitePermissionsState,
} from '@oriel/contract';
import { permissionOrigin } from './origin';
import { FILE_ORIGIN, isTrustworthyOrigin } from './policy';

const SETTINGS: readonly PermissionSetting[] = ['allow', 'block'];

/** Nothing is remembered. */
export const NO_SITE_PERMISSIONS: SitePermissionsState = { sites: [] };

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isSetting(value: unknown): value is PermissionSetting {
  return SETTINGS.some((setting) => setting === value);
}

/**
 * Whether an answer can be kept for this origin. A site that may hold no permission at all has nothing to
 * remember. And no answer is kept for a page opened from a file: to Chromium every local file is one site, so
 * an answer kept for one file would be an answer for every file on this computer, the next download included.
 * Such a page is asked each time.
 */
export function keepsAnswersFor(origin: string): boolean {
  return origin !== FILE_ORIGIN && isTrustworthyOrigin(origin);
}

/**
 * The origin an answer is kept under, or `null` when none can be kept for this text. An address is cut down to
 * its origin (`https://example.com/`, as Chromium writes origins, is `https://example.com`).
 */
function storedOrigin(text: string): string | null {
  if (text.length > MAX_ORIGIN_LENGTH) {
    return null;
  }
  const origin = permissionOrigin(text);
  return origin !== null && keepsAnswersFor(origin) ? origin : null;
}

/** The remembered answer for one site and one permission, if there is one. */
export function settingOf(
  state: SitePermissionsState,
  origin: string,
  permission: OriPermissionKind,
): PermissionSetting | undefined {
  return state.sites.find((each) => each.origin === origin)?.grants[permission];
}

/** A site's answers with one of them set, or taken out when `setting` is `undefined`. Kinds keep one order. */
function grantsWith(
  grants: SitePermissions['grants'],
  permission: OriPermissionKind,
  setting: PermissionSetting | undefined,
): SitePermissions['grants'] {
  const next: { [K in OriPermissionKind]?: PermissionSetting } = {};
  for (const kind of PERMISSION_KINDS) {
    const kept = kind === permission ? setting : grants[kind];
    if (kept !== undefined) {
      next[kind] = kept;
    }
  }
  return next;
}

/** Sites in the order the state promises: by origin, the same on every computer. */
function sorted(sites: readonly SitePermissions[]): readonly SitePermissions[] {
  return [...sites].sort((a, b) => (a.origin < b.origin ? -1 : a.origin > b.origin ? 1 : 0));
}

/**
 * The state with one answer remembered, or forgotten when `setting` is `ask`. A site with no answer left is no
 * longer listed. Returns the very same state when nothing changes: an origin no answer is kept for, an answer
 * that is already there, or nothing to forget.
 */
export function withSetting(
  state: SitePermissionsState,
  origin: string,
  permission: OriPermissionKind,
  setting: PermissionSetting | 'ask',
): SitePermissionsState {
  const site = storedOrigin(origin);
  if (site === null || !PERMISSION_KINDS.includes(permission)) {
    return state;
  }
  const wanted = isSetting(setting) ? setting : undefined;
  if (settingOf(state, site, permission) === wanted) {
    return state;
  }
  const current = state.sites.find((each) => each.origin === site);
  const grants = grantsWith(current?.grants ?? {}, permission, wanted);
  const others = state.sites.filter((each) => each.origin !== site);
  return {
    sites: Object.keys(grants).length ? sorted([...others, { origin: site, grants }]) : others,
  };
}

/**
 * The state without one site's answers, or without anybody's when no origin is given. An origin that names no
 * listed site forgets nothing: it never means "everything".
 */
export function withoutSite(state: SitePermissionsState, origin?: string): SitePermissionsState {
  if (origin === undefined) {
    return state.sites.length ? NO_SITE_PERMISSIONS : state;
  }
  const site = storedOrigin(origin);
  const sites = state.sites.filter((each) => each.origin !== site);
  return sites.length === state.sites.length ? state : { sites };
}

/**
 * What a saved document still says, read as if a stranger had written it. Only what this module could have
 * written itself survives: an origin exactly as it is stored, the known kinds, and `allow` or `block`. A site
 * listed twice keeps its first entry. Anything else is dropped, piece by piece, without a word: so is what an
 * earlier Oriel kept for local files.
 */
export function readSitePermissions(saved: unknown): SitePermissionsState {
  if (!isRecord(saved) || !Array.isArray(saved['sites'])) {
    return NO_SITE_PERMISSIONS;
  }
  const sites = new Map<string, SitePermissions>();
  for (const entry of saved['sites'] as readonly unknown[]) {
    if (!isRecord(entry) || !isRecord(entry['grants'])) {
      continue;
    }
    const origin = entry['origin'];
    if (typeof origin !== 'string' || storedOrigin(origin) !== origin || sites.has(origin)) {
      continue;
    }
    const claimed = entry['grants'];
    const grants: { [K in OriPermissionKind]?: PermissionSetting } = {};
    for (const kind of PERMISSION_KINDS) {
      const setting = Object.hasOwn(claimed, kind) ? claimed[kind] : undefined;
      if (isSetting(setting)) {
        grants[kind] = setting;
      }
    }
    if (Object.keys(grants).length) {
      sites.set(origin, { origin, grants });
    }
  }
  return sites.size ? { sites: sorted([...sites.values()]) } : NO_SITE_PERMISSIONS;
}
