/**
 * Which requests for a name and a password are put to the person. Free of Electron.
 *
 * A prompt is drawn by the browser, over the page, and what is typed into it goes to the server that asked. So
 * a page must not be able to raise one in another server's name: an image or a frame from elsewhere that asks
 * for a password, on a page the person trusts, is an old way to steal one.
 */

/** A request that was answered with a challenge. */
export interface Challenge {
  /** The address that was asked for. */
  readonly url: string;
  /** The request loads a document into a frame, and is not for a part of a page. */
  readonly navigation: boolean;
  /** A proxy asks, not the server at the address. */
  readonly proxy: boolean;
}

/** The tab the request belongs to. */
export interface Asker {
  /** The address the tab shows. */
  readonly url: string;
  /** The address the whole tab is on its way to, while it is. */
  readonly goingTo?: string | null;
}

const WEB = ['http:', 'https:', 'ws:', 'wss:'];

/** The server an address is on: its name, with its port when that is not the usual one. `null` when it has none. */
function serverOf(url: unknown): string | null {
  if (typeof url !== 'string' || !URL.canParse(url)) {
    return null;
  }
  const { protocol, host } = new URL(url);
  return WEB.includes(protocol) && host ? host : null;
}

function withoutFragment(url: string): string {
  const hash = url.indexOf('#');
  return hash < 0 ? url : url.slice(0, hash);
}

/**
 * Whether a challenge may ask the person.
 *
 * - A proxy may: it stands before every request, and the person's own settings put it there.
 * - The page a tab is on its way to may: the person, or the page they were on, sent the whole tab there, and
 *   the address bar says where.
 * - Anything else may only when it is on the server of the page the tab shows. A part of a page that comes
 *   from another server, and a frame that goes to one, are refused without a question.
 */
export function mayAskToSignIn(challenge: Challenge, tab: Asker): boolean {
  if (challenge.proxy === true) {
    return true;
  }
  const server = serverOf(challenge.url);
  if (server === null) {
    return false;
  }
  const own =
    challenge.navigation === true &&
    typeof tab.goingTo === 'string' &&
    withoutFragment(tab.goingTo) === withoutFragment(challenge.url);
  return own || server === serverOf(tab.url);
}
