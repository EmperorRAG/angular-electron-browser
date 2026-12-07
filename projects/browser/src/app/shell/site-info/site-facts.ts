import type {
  OriPermissionKind,
  PermissionChange,
  SitePermissions,
  TabState,
} from '@oriel/contract';

/** The connection line: an icon and words, and one sentence of what they mean. */
export interface ConnectionFacts {
  readonly icon: string;
  readonly label: string;
  readonly meaning: string;
  /** Something is wrong. The line says so in words and with its icon; the error colour only adds to that. */
  readonly warning: boolean;
}

/** What the site-information popup says about the page a tab shows. */
export interface SiteFacts {
  /** Changes when the popup would be about something else: another tab, another site, another connection. */
  readonly key: string;
  /** The heading: the site's name for people. */
  readonly name: string;
  readonly connection: ConnectionFacts;
  /**
   * Where the site's permissions and data are kept: `https://example.com`, or `file://` for every local file.
   * `null` for a page with no site of its own, which gets the heading and the connection line and nothing more.
   */
  readonly origin: string | null;
  /** The site as a sentence names it: "tides.example", "local files". */
  readonly subject: string;
  /** Said when the site has no remembered answers. */
  readonly noPermissions: string;
  /** Said under the permissions when they reach further than the heading suggests. */
  readonly permissionsNote: string | null;
  /** What clearing the site's cookies and data does, for the question asked before it is done. */
  readonly clearing: string;
}

/** What Oriel does when a site asks for something: ask the person, or answer for them. */
export type PermissionChoiceValue = PermissionChange['setting'];
export type PermissionChoices = Readonly<Record<OriPermissionKind, PermissionChoiceValue>>;

export const PERMISSIONS: Readonly<Record<OriPermissionKind, { label: string; icon: string }>> = {
  camera: { label: 'Camera', icon: 'ori:videocam' },
  microphone: { label: 'Microphone', icon: 'ori:mic' },
  location: { label: 'Location', icon: 'ori:location_on' },
  notifications: { label: 'Notifications', icon: 'ori:notifications' },
  clipboard: { label: 'Clipboard', icon: 'ori:content_paste' },
};

export const CHOICES: readonly { readonly value: PermissionChoiceValue; readonly label: string }[] =
  [
    { value: 'ask', label: 'Ask' },
    { value: 'allow', label: 'Allow' },
    { value: 'block', label: 'Block' },
  ];

const WEB_PROTOCOLS: ReadonlySet<string> = new Set(['http:', 'https:']);
const FILE_ORIGIN = 'file://';

const ORIEL_PAGE: ConnectionFacts = {
  icon: 'ori:settings',
  label: 'Oriel page',
  meaning: 'This page is part of Oriel. It was not loaded from the web.',
  warning: false,
};
const LOCAL_FILE: ConnectionFacts = {
  icon: 'ori:info',
  label: 'Local file',
  meaning: 'Oriel opened this file from your computer, not from a website.',
  warning: false,
};
const SECURE: ConnectionFacts = {
  icon: 'ori:lock',
  label: 'Connection is secure',
  meaning: 'What you send to this site is private.',
  warning: false,
};
const NOT_SECURE: ConnectionFacts = {
  icon: 'ori:warning',
  label: 'Connection is not secure',
  meaning:
    'Others may be able to see what you send to this site. Do not enter passwords or card numbers here.',
  warning: true,
};
const NOT_LOADED: ConnectionFacts = {
  icon: 'ori:info',
  label: 'Not connected',
  meaning: 'The page did not load, so there is no connection to this site.',
  warning: false,
};

function parse(url: string): URL | null {
  return URL.canParse(url) ? new URL(url) : null;
}

/** The page an address belongs to. A `blob:` address belongs to the page that made it. */
function pageOf(url: string): URL | null {
  const address = parse(url);
  return address?.protocol === 'blob:' ? parse(address.pathname) : address;
}

/**
 * The origin a site's permissions and data are kept under, as the main process stores them (`permissionOrigin`
 * there, whose rule this is): scheme, host and port for a web page, `file://` for every local file, the origin of
 * its page for a `blob:` address, and `null` for everything else.
 */
export function siteOrigin(url: string): string | null {
  const page = pageOf(url);
  if (page && WEB_PROTOCOLS.has(page.protocol)) {
    return `${page.protocol}//${page.host}`;
  }
  return page?.protocol === 'file:' ? FILE_ORIGIN : null;
}

/**
 * The site's name, as a permission prompt gives it (`originLabel` in the main process): the host as it is
 * stored, with a port that is not the usual one. `www.` stays, because it is another origin, and an
 * internationalised host stays in its ASCII form, which cannot be mistaken for another site's name. The popup is
 * where the answers given in those prompts are changed, so it names the site the same way. Only a web page has one.
 */
function hostOf(url: string): string {
  const page = pageOf(url);
  return page && WEB_PROTOCOLS.has(page.protocol) ? page.host : '';
}

/** `shown` tells one tab's page from another's: it is the start of the key. */
function facts(
  shown: string,
  name: string,
  connection: ConnectionFacts,
  origin: string | null,
): SiteFacts {
  const local = origin === FILE_ORIGIN;
  return {
    key: `${shown} ${origin ?? name}`,
    name,
    connection,
    origin,
    subject: local ? 'local files' : name,
    noPermissions: local
      ? 'Local files have no saved permissions'
      : 'This site has no saved permissions',
    permissionsNote: local ? 'These answers apply to every file on this computer.' : null,
    clearing: local
      ? 'This deletes what local files have saved on this computer.'
      : `This signs you out of ${name} and deletes what it has saved on this computer.`,
  };
}

/**
 * What to say about the page `tab` shows. The connection line follows what the page area shows before it
 * follows the address: a page that did not load has no connection, whatever its address starts with.
 */
export function siteFacts(tab: TabState | undefined): SiteFacts {
  if (!tab) {
    return facts('', 'Oriel', ORIEL_PAGE, null);
  }
  const shown = `${tab.id} ${tab.content.kind} ${tab.security}`;
  const host = hostOf(tab.url);
  switch (tab.content.kind) {
    case 'internal':
      return facts(shown, 'Oriel', ORIEL_PAGE, null);
    case 'error':
      return facts(shown, host || 'This page', NOT_LOADED, null);
    case 'certificate': {
      const name = tab.content.host || host || 'This page';
      const meaning = `Oriel could not confirm that this is really ${name}, so it did not load the page.`;
      return facts(shown, name, { ...NOT_SECURE, meaning }, null);
    }
    case 'web':
    case 'crashed':
      break;
  }
  switch (tab.security) {
    case 'internal':
      return facts(shown, 'Oriel', ORIEL_PAGE, null);
    case 'local':
      return facts(shown, 'This file', LOCAL_FILE, siteOrigin(tab.url));
    case 'secure':
      return facts(shown, host || 'This page', SECURE, siteOrigin(tab.url));
    case 'insecure':
      return facts(shown, host || 'This page', NOT_SECURE, siteOrigin(tab.url));
  }
}

/** The choice each permission's control shows: the remembered answer, or "Ask" when there is none. */
export function choicesOf(grants: SitePermissions['grants']): PermissionChoices {
  return {
    camera: grants.camera ?? 'ask',
    microphone: grants.microphone ?? 'ask',
    location: grants.location ?? 'ask',
    notifications: grants.notifications ?? 'ask',
    clipboard: grants.clipboard ?? 'ask',
  };
}
