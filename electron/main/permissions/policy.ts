import type { OriPermissionKind } from '@oriel/contract';
import { permissionOrigin } from './origin';

export type PermissionVerdict = 'allow' | 'ask' | 'deny';

// Harmless without a prompt: they need a user gesture and the user can always leave them (Escape).
const ALLOWED: ReadonlySet<string> = new Set([
  'fullscreen',
  'pointerLock',
  'clipboard-sanitized-write',
]);

// A person decides these, per site, under the name the window UI knows. `media` is the camera, the microphone
// or both: the request says which.
const ASKED: ReadonlyMap<string, OriPermissionKind | 'media'> = new Map([
  ['media', 'media'],
  ['geolocation', 'location'],
  ['notifications', 'notifications'],
  ['clipboard-read', 'clipboard'],
]);

// Electron's names for the two devices of a `media` request.
const MEDIA_KINDS: ReadonlyMap<string, OriPermissionKind> = new Map([
  ['video', 'camera'],
  ['audio', 'microphone'],
]);

/** The order two kinds asked for together are asked in. */
const MEDIA_ORDER = ['camera', 'microphone'] as const satisfies readonly OriPermissionKind[];

/** The origin every local file shares: `permissionOrigin` of any `file:` address. */
export const FILE_ORIGIN = 'file://';

// A page on this computer is as safe from the network as one that came over `https:`.
const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

// What a page in a tab under an extension's control never gets (the plan: "take the whole screen"): an agent's
// press gives the page a user gesture, and the screen or the person's pointer is not the agent's to take. Refused
// before Electron begins to take the window into full screen, not given back afterwards.
const REFUSED_UNDER_CONTROL: ReadonlySet<string> = new Set(['fullscreen', 'pointerLock']);

/** Whether a page under an extension's control is refused this permission, whatever it would get otherwise. */
export function refusedUnderControl(permission: string): boolean {
  return REFUSED_UNDER_CONTROL.has(permission);
}

/**
 * What to do with a permission a page asks for. Everything Oriel has no prompt for is refused, new Chromium
 * permissions included: screen capture, HID, serial, USB, MIDI, idle detection, storage access and the rest.
 */
export function permissionVerdict(permission: string): PermissionVerdict {
  return ALLOWED.has(permission) ? 'allow' : ASKED.has(permission) ? 'ask' : 'deny';
}

/**
 * The kinds a request for an asked permission stands for, in the order they are asked. Empty when there is
 * nothing to ask about, and then the request is refused: a `media` request must name the camera, the microphone
 * or both, and nothing else. Electron once sent screen capture as `media` with no device at all.
 */
export function requestedKinds(
  permission: string,
  mediaTypes: unknown,
): readonly OriPermissionKind[] {
  const kind = ASKED.get(permission);
  if (kind === undefined) {
    return [];
  }
  if (kind !== 'media') {
    return [kind];
  }
  if (!Array.isArray(mediaTypes) || !mediaTypes.length) {
    return [];
  }
  const named = (mediaTypes as readonly unknown[]).map((type) =>
    typeof type === 'string' ? MEDIA_KINDS.get(type) : undefined,
  );
  return named.includes(undefined) ? [] : MEDIA_ORDER.filter((each) => named.includes(each));
}

/** The one kind a permission check is about, or `null` when no remembered answer can cover it. */
export function checkedKind(permission: string, mediaType: unknown): OriPermissionKind | null {
  const kind = ASKED.get(permission);
  if (kind !== 'media') {
    return kind ?? null;
  }
  return (typeof mediaType === 'string' ? MEDIA_KINDS.get(mediaType) : undefined) ?? null;
}

/**
 * Whether a site at this origin may hold a permission at all: one that came over `https:`, a page on this
 * computer (`http:` on `localhost`, `127.0.0.1` or `[::1]`), or a local file. Anything else could have been
 * rewritten on its way here, so an answer given to it would be an answer given to whoever rewrote it.
 */
export function isTrustworthyOrigin(origin: string): boolean {
  if (origin === FILE_ORIGIN) {
    return true;
  }
  if (!URL.canParse(origin)) {
    return false;
  }
  const { protocol, hostname } = new URL(origin);
  return protocol === 'https:' || (protocol === 'http:' && LOCAL_HOSTS.has(hostname));
}

/**
 * Whether an origin as Chromium writes it is the given site. Chromium writes `https://example.com`, sometimes
 * with a slash after it, `file://` or `file:///` for a local file, and `null` for a document that has no origin
 * of its own.
 */
function isOrigin(written: unknown, origin: string): boolean {
  return typeof written === 'string' && permissionOrigin(written) === origin;
}

/**
 * Whether the frames that can have asked are all really in the site. An address is not an origin: a sandboxed
 * document keeps its address and has no origin at all, so only a frame that Chromium itself places in the site
 * may speak for it. No frame at all speaks for nobody.
 */
function speakFor(frameOrigins: readonly unknown[], origin: string): boolean {
  return frameOrigins.length > 0 && frameOrigins.every((each) => isOrigin(each, origin));
}

/** What the request handler knows about one request, as plain data. Everything a page can influence is `unknown`. */
export interface PermissionRequestFacts {
  /** Electron's name for what is asked. */
  readonly permission: string;
  /** For `media`: the devices asked for. */
  readonly mediaTypes?: unknown;
  /** The last address the asking frame loaded. */
  readonly requestingUrl: unknown;
  /** For `media`: the origin Chromium checked the request against. */
  readonly securityOrigin?: unknown;
  /** The address the asking page's tab shows; `undefined` when the page is not one of our tabs. */
  readonly tabUrl: string | undefined;
  /**
   * The origin, as Chromium itself writes it, of every frame that can have asked: the tab's top frame, or the
   * frames below it that are at `requestingUrl`.
   */
  readonly frameOrigins: readonly unknown[];
}

export type RequestPlan =
  | { readonly action: 'allow' }
  | { readonly action: 'refuse' }
  /** The person's answer decides, remembered or new: one answer per kind, for this origin. */
  | {
      readonly action: 'ask';
      readonly origin: string;
      readonly kinds: readonly OriPermissionKind[];
    };

const ALLOW = { action: 'allow' } as const;
const REFUSE = { action: 'refuse' } as const;

/**
 * Decides a permission request as far as it can be decided without the person. A request is refused outright
 * unless it comes from a tab, from a frame of the tab's own origin, and that origin is one a permission can be
 * given to.
 */
export function planRequest(facts: PermissionRequestFacts): RequestPlan {
  const verdict = permissionVerdict(facts.permission);
  if (verdict !== 'ask') {
    return verdict === 'allow' ? ALLOW : REFUSE;
  }
  const kinds = requestedKinds(facts.permission, facts.mediaTypes);
  if (!kinds.length || facts.tabUrl === undefined || typeof facts.requestingUrl !== 'string') {
    return REFUSE;
  }
  const origin = permissionOrigin(facts.requestingUrl);
  if (
    origin === null ||
    !isTrustworthyOrigin(origin) ||
    permissionOrigin(facts.tabUrl) !== origin ||
    !speakFor(facts.frameOrigins, origin)
  ) {
    return REFUSE;
  }
  if (facts.securityOrigin !== undefined && !isOrigin(facts.securityOrigin, origin)) {
    return REFUSE;
  }
  return { action: 'ask', origin, kinds };
}

/** What the check handler knows about one check, as plain data. */
export interface PermissionCheckFacts {
  readonly permission: string;
  /** For `media`: `video` or `audio`. */
  readonly mediaType?: unknown;
  /** The origin Electron says is checking. */
  readonly requestingOrigin: unknown;
  /** The origin of the top frame of the page that checks, when Electron gives it. */
  readonly embeddingOrigin?: unknown;
  /** The origin Chromium checked against, when Electron gives it. */
  readonly securityOrigin?: unknown;
  /**
   * The address the checking page's tab shows. `undefined`: the page is not one of our tabs. `null`: the check
   * came with no page at all (a service worker, a notification about to be shown).
   */
  readonly tabUrl: string | null | undefined;
  /**
   * The origin, as Chromium itself writes it, of every frame that can have checked. Looked at only when the
   * check came from a page.
   */
  readonly frameOrigins: readonly unknown[];
}

export type CheckPlan =
  | { readonly action: 'allow' }
  | { readonly action: 'refuse' }
  /** Allowed only if the person's answer for this origin and kind was `allow`, and was remembered. */
  | { readonly action: 'remembered'; readonly origin: string; readonly kind: OriPermissionKind };

/**
 * Decides a permission check as far as it can be decided without looking at what is remembered. A check is
 * answered at once and can never ask, so anything in doubt is refused.
 */
export function planCheck(facts: PermissionCheckFacts): CheckPlan {
  const verdict = permissionVerdict(facts.permission);
  if (verdict !== 'ask') {
    return verdict === 'allow' ? ALLOW : REFUSE;
  }
  const kind = checkedKind(facts.permission, facts.mediaType);
  if (kind === null || facts.tabUrl === undefined || typeof facts.requestingOrigin !== 'string') {
    return REFUSE;
  }
  const origin = permissionOrigin(facts.requestingOrigin);
  if (origin === null || !isTrustworthyOrigin(origin)) {
    return REFUSE;
  }
  // A check from a page is held to what a request is: the tab's own site, and a frame that is really in it.
  if (
    facts.tabUrl !== null &&
    (permissionOrigin(facts.tabUrl) !== origin || !speakFor(facts.frameOrigins, origin))
  ) {
    return REFUSE;
  }
  for (const other of [facts.embeddingOrigin, facts.securityOrigin]) {
    if (other !== undefined && !isOrigin(other, origin)) {
      return REFUSE;
    }
  }
  return { action: 'remembered', origin, kind };
}
